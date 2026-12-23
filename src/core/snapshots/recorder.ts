// D-5: who changed a file. An editor save is snapshotted as "you" and remembers the hash of
// what it wrote. A disk change is batched per file until the file is quiet for 300 ms, then
// snapshotted as "external", unless it is the write of the editor's last save (same hash).
// A disk change seen while a save is being written waits for that save to be recorded, so
// the hash is known before the disk is read. A file seen for the first time starts from its
// git HEAD version.
import { createHash } from "node:crypto";
import { stat } from "node:fs/promises";
import { relative, resolve, sep } from "node:path";
import { contentProblem, readEligible, type Workspace } from "../eligibility";
import { STORE_DIR, type SnapshotSource, type SnapshotStore } from "./store";

/** External writes to one file are batched until it is quiet this long (D-5). */
export const BATCH_MS = 300;

/** How long a save that VS Code started may hold back disk changes to its file. */
export const SAVE_WAIT_MS = 5_000;

export interface RecorderOptions {
  store: Pick<SnapshotStore, "write">;
  workspace: Workspace;
  /** The file's version at the commit `head`, or at HEAD when absent, if it has one (D-5). */
  baseline: (path: string, head?: string) => Promise<string | undefined>;
  /**
   * The commit HEAD points at now, as git's own files say, not as last seen; undefined outside
   * git or before the first commit.
   */
  head?: () => Promise<string | undefined>;
  now?: () => number;
  /** Runs `action` after `ms` milliseconds; returns a function that cancels it. */
  schedule?: (action: () => void, ms: number) => () => void;
  /** The editor's text for a file with unsaved edits; undefined when it has none (AC-7.4). */
  unsaved?: (file: string) => string | undefined;
  /** Whether Lingr is on; while off, nothing is recorded (AC-11.3). Default: always on. */
  active?: () => boolean;
  /**
   * Told each time a disk change was snapshotted, or was too large, long or binary to be,
   * with the file's absolute path.
   */
  recorded?: (file: string) => void;
  /**
   * When the file was last written, in the clock of `now`; undefined if unknown. A batch that
   * is due while the file was written less than 300 ms ago waits on: the watcher reports
   * writes late when the extension host is busy, so its events alone do not prove quiet.
   */
  modified?: (file: string) => Promise<number | undefined>;
  /** Receives errors, which never stop later events from being recorded. */
  report?: (error: unknown) => void;
}

const sha256 = (data: Uint8Array): string => createHash("sha256").update(data).digest("hex");

const lastWritten = (file: string): Promise<number | undefined> =>
  stat(file).then(
    (info) => info.mtimeMs,
    () => undefined,
  );

const realTimer = (action: () => void, ms: number): (() => void) => {
  const timer = setTimeout(action, ms);
  return () => {
    clearTimeout(timer);
  };
};

/** Why a file's content, not its path, keeps it from being snapshotted. */
const CONTENT_PROBLEMS: ReadonlySet<string> = new Set(["too-large", "binary", "too-long"]);

/** Folders whose changes are never recorded: Lingr's own store and git's. */
const UNWATCHED = new Set([STORE_DIR, ".git"]);

export class Recorder {
  readonly #options: RecorderOptions;
  /** Hash of each file's last editor save whose disk write has not been seen yet. */
  readonly #saved = new Map<string, string>();
  /**
   * Each save being written, by absolute path: when it began, when it stops holding back disk
   * changes, and the hash of the text it writes when known.
   */
  readonly #saving = new Map<string, { start: number; until: number; hash?: string }>();
  /** Pending batch of each file, by absolute path. */
  readonly #batches = new Map<string, () => void>();
  /** Files whose batch waits for the quiet their last write's modified time asks for. */
  readonly #quieting = new Set<string>();
  /** Work runs one step at a time, in the order events arrived. */
  #queue: Promise<void> = Promise.resolve();
  /** Hash of each file's unsaved editor text last snapshotted, by workspace path (AC-7.4). */
  readonly #unsaved = new Map<string, string>();
  /** The commit HEAD pointed at when each file was last snapshotted, by workspace path. */
  readonly #heads = new Map<string, string | undefined>();
  /** HEAD when the first event arrived, for files not snapshotted since. */
  #startHead: Promise<string | undefined> | undefined;

  constructor(options: RecorderOptions) {
    this.#options = options;
  }

  /**
   * The editor is about to write `file`, with `text` when known: its disk change waits for
   * `saved` (D-5). A disk change that cannot be this save, written before it began with other
   * text, does not wait, so a save VS Code refuses holds nothing back (AC-7.3).
   */
  saving(file: string, text?: string): void {
    if (!this.#active()) return;
    this.#startHead ??= this.#head();
    const start = this.#now();
    this.#saving.set(this.#absolute(file), {
      start,
      until: start + SAVE_WAIT_MS,
      ...(text === undefined ? {} : { hash: sha256(Buffer.from(text, "utf8")) }),
    });
  }

  /**
   * The editor saved `file` (absolute or workspace-relative). Resolves once the save is
   * recorded, or found not eligible; errors go to `report`.
   */
  saved(file: string): Promise<void> {
    this.#startHead ??= this.#head();
    return this.#enqueue(async () => {
      this.#saving.delete(this.#absolute(file));
      if (!this.#active()) return;
      const eligible = await readEligible(this.#options.workspace, file);
      if (!eligible.ok) return;
      this.#saved.set(eligible.path, sha256(eligible.content));
      this.#unsaved.delete(eligible.path);
      await this.#write(eligible.path, eligible.content, "you");
    });
  }

  /** `file` changed on disk. Recorded once it has been quiet for 300 ms. */
  changed(file: string): void {
    if (!this.#active()) return;
    this.#startHead ??= this.#head();
    const absolute = this.#absolute(file);
    const first = relative(resolve(this.#options.workspace.root), absolute).split(sep)[0] ?? "";
    if (UNWATCHED.has(first.toLowerCase())) return;
    // A batch waiting for quiet already knows of this write from its modified time: the late
    // report of that write must not start the wait again (T-7).
    if (this.#quieting.has(absolute) && this.#batches.has(absolute)) return;
    this.#batch(absolute, BATCH_MS);
  }

  /** Resolves once every event received so far, apart from pending batches, is recorded. */
  idle(): Promise<void> {
    return this.#queue;
  }

  async #external(file: string): Promise<void> {
    if (!this.#active()) return;
    const written = await (this.#options.modified ?? lastWritten)(file);
    if (this.#savingNow(file) && !this.#beforeSave(file, written)) {
      // The editor's save of this file is not recorded yet: look again once it may be.
      this.changed(file);
      return;
    }
    if (!this.#savingNow(file)) this.#saving.delete(file);
    const quiet = written === undefined ? BATCH_MS : this.#now() - written;
    if (quiet >= 0 && quiet < BATCH_MS) {
      // A write the watcher has not reported yet: wait until the file is quiet for 300 ms.
      if (!this.#batches.has(file)) {
        this.#batch(file, BATCH_MS - quiet);
        this.#quieting.add(file);
      }
      return;
    }
    this.#quieting.delete(file);
    const eligible = await readEligible(this.#options.workspace, file);
    if (
      this.#savingNow(file) &&
      !(
        eligible.ok &&
        this.#beforeSave(
          file,
          await (this.#options.modified ?? lastWritten)(file),
          eligible.content,
        )
      )
    ) {
      // The editor began a save while the file was read, so what was read may be that save.
      this.changed(file);
      return;
    }
    if (!eligible.ok) {
      // AC-13.2, AC-13.3: not snapshotted, but an open editor of it still shows the change.
      if (CONTENT_PROBLEMS.has(eligible.reason)) this.#options.recorded?.(file);
      return;
    }
    const hash = sha256(eligible.content);
    const saved = this.#saved.get(eligible.path);
    this.#saved.delete(eligible.path);
    if (saved === hash) return;
    const unsaved = this.#options.unsaved?.(file);
    if (unsaved !== undefined) {
      // Unsaved text already snapshotted is not the user's again: an agent writing the file
      // twice would otherwise seem to have its first write undone by the user.
      const bytes = Buffer.from(unsaved, "utf8");
      const unsavedHash = sha256(bytes);
      if (contentProblem(bytes) === undefined && this.#unsaved.get(eligible.path) !== unsavedHash) {
        await this.#write(eligible.path, bytes, "you");
        this.#unsaved.set(eligible.path, unsavedHash);
      }
    } else {
      this.#unsaved.delete(eligible.path);
    }
    const checkedOut = await this.#checkedOut(eligible.path, eligible.content);
    await this.#write(eligible.path, eligible.content, checkedOut ? "baseline" : "external");
    this.#options.recorded?.(file);
  }

  /**
   * AC-3.1: whether git wrote `content` by checking out another commit, as in a branch switch:
   * HEAD moved since the file was last snapshotted, and the file now holds HEAD's version.
   */
  async #checkedOut(path: string, content: Uint8Array): Promise<boolean> {
    const head = await this.#head();
    const before = this.#heads.has(path) ? this.#heads.get(path) : await this.#startHead;
    // Without git, or before the first commit, nothing is checked out.
    if (head === undefined || before === undefined || head === before) return false;
    // HEAD's text as of the HEAD just read: one remembered from before the checkout is not it.
    const text = await this.#options.baseline(path, head);
    return text !== undefined && Buffer.from(text, "utf8").equals(content);
  }

  #head(): Promise<string | undefined> {
    return Promise.resolve(this.#options.head?.()).catch(() => undefined);
  }

  /** (Re)starts the batch of `file`, an absolute path, to be recorded after `ms`. */
  #batch(file: string, ms: number): void {
    this.#batches.get(file)?.();
    const schedule = this.#options.schedule ?? realTimer;
    const cancel = schedule(() => {
      this.#batches.delete(file);
      void this.#enqueue(() => this.#external(file));
    }, ms);
    this.#batches.set(file, cancel);
  }

  /** Whether an editor save of `file` has begun and still holds back its disk changes. */
  #savingNow(file: string): boolean {
    const saving = this.#saving.get(file);
    return saving !== undefined && saving.until > this.#now();
  }

  /**
   * Whether the file on disk, last written at `written`, is from before the save in progress
   * began and, once read, is not the text that save writes: then it is not that save, which
   * need not be waited for.
   */
  #beforeSave(file: string, written: number | undefined, content?: Uint8Array): boolean {
    const saving = this.#saving.get(file);
    if (saving?.hash === undefined || written === undefined || written >= saving.start) {
      return false;
    }
    return content === undefined || sha256(content) !== saving.hash;
  }

  #active(): boolean {
    return this.#options.active?.() ?? true;
  }

  #now(): number {
    return (this.#options.now ?? Date.now)();
  }

  #absolute(file: string): string {
    return resolve(this.#options.workspace.root, file);
  }

  async #write(path: string, content: Uint8Array, source: SnapshotSource): Promise<void> {
    const time = this.#now();
    const head = await this.#head();
    await this.#options.store.write(path, content, {
      time,
      source,
      baseline: () => this.#options.baseline(path, head),
    });
    this.#heads.set(path, head);
  }

  #enqueue(step: () => Promise<void>): Promise<void> {
    this.#queue = this.#queue.then(step).catch((error: unknown) => {
      (this.#options.report ?? console.error)(error);
    });
    return this.#queue;
  }
}
