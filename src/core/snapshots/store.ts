// Content-addressed snapshot store (D-4): gzipped full copies in .lingr/objects/<sha256>.gz
// and one index per source file in .lingr/index/<path hash>.jsonl, one line per snapshot.
// Paths given to the store are workspace-relative and already checked by eligibility.ts.
import { createHash, randomBytes } from "node:crypto";
import {
  appendFile,
  lstat,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { gunzip as gunzipCallback, gzip as gzipCallback } from "node:zlib";
import type { Source } from "../model";

const gzip = promisify(gzipCallback);
const gunzip = promisify(gunzipCallback);

export const STORE_DIR = ".lingr";
/** AC-12.3: snapshots older than 7 days are deleted. */
export const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** AC-12.3: `.lingr/` is kept within 100 MB. */
export const MAX_BYTES = 100_000_000;
/** During a session, the age limit is applied again this often (AC-12.3). */
const PRUNE_EVERY_MS = 60 * 60 * 1000;

const OBJECT_NAME = /^[0-9a-f]{64}\.gz$/;

/**
 * Who wrote a snapshot. "baseline" marks a file's git HEAD version: stored before its first
 * snapshot (D-5), or when git checked out another commit (AC-3.1). It starts the file's
 * history again and never removes a line itself.
 */
export type SnapshotSource = Source | "baseline";

/** One line of a file's index. */
export interface IndexEntry {
  /** When the snapshot was taken, in milliseconds since the epoch. */
  time: number;
  /** SHA-256 of the snapshot's bytes, which names its object. */
  hash: string;
  source: SnapshotSource;
}

/** A snapshot read back from the store. */
export interface StoredSnapshot {
  text: string;
  time: number;
  source: SnapshotSource;
}

export interface WriteOptions {
  time: number;
  source: SnapshotSource;
  /** The file's git HEAD version, stored first when the file has no snapshot yet. */
  baseline?: () => Promise<string | undefined>;
}

export interface PruneOptions {
  /** The current time, in milliseconds since the epoch. */
  now: number;
  maxAgeMs?: number;
  maxBytes?: number;
}

const sha256 = (data: string | Uint8Array): string =>
  createHash("sha256").update(data).digest("hex");

const exists = async (path: string): Promise<boolean> =>
  stat(path).then(
    () => true,
    () => false,
  );

/** Index entries, oldest first; a line cut short by a crash is skipped. */
function parseIndex(text: string): IndexEntry[] {
  return text.split("\n").flatMap((line) => {
    try {
      return [JSON.parse(line) as IndexEntry];
    } catch {
      return [];
    }
  });
}

const lineBytes = (entry: IndexEntry): number => Buffer.byteLength(JSON.stringify(entry)) + 1;

/**
 * Whether `path` is missing or a real directory. A link could point outside the workspace,
 * where Lingr would write and delete files that are not its own: a cloned repository can
 * commit such links inside `.lingr/` before it is gitignored.
 */
const notLinked = async (path: string, directory: boolean): Promise<boolean> => {
  const info = await lstat(path).catch(() => undefined);
  if (info === undefined) return true;
  return !info.isSymbolicLink() && (directory ? info.isDirectory() : info.isFile());
};

/** Thrown instead of using a store whose folders or files are links. */
export class LinkedStoreError extends Error {
  constructor(path: string) {
    super(`Lingr does not use ${path} because it is a link or not a folder.`);
    this.name = "LinkedStoreError";
  }
}

const listDir = (dir: string): Promise<string[]> => readdir(dir).catch(() => []);

const sizeOf = async (dir: string, name: string): Promise<number> =>
  (await stat(join(dir, name))).size;

/** Writes beside the target and renames, so a crash never leaves a truncated file. */
async function replaceFile(target: string, data: string | Uint8Array): Promise<void> {
  const temporary = `${target}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await writeFile(temporary, data);
    await rename(temporary, target);
  } finally {
    await rm(temporary, { force: true });
  }
}

export class SnapshotStore {
  readonly #dir: string;
  /** Operations run one at a time, so concurrent saves cannot interleave their writes. */
  #queue: Promise<unknown> = Promise.resolve();
  readonly #maxBytes: number;
  /** The size of `.lingr/` as the last prune left it plus what was written since. */
  #size: number | undefined;
  /** When the last prune ran, in the clock of the snapshots' times. */
  #pruned: number | undefined;

  /**
   * @param root the workspace folder that holds `.lingr/`.
   * @param options.maxBytes the size limit kept during the session (AC-12.3).
   */
  constructor(root: string, options: { maxBytes?: number } = {}) {
    this.#dir = join(root, STORE_DIR);
    this.#maxBytes = options.maxBytes ?? MAX_BYTES;
  }

  /**
   * Stores a snapshot of `path` (workspace-relative, `/`-separated), unless the file's last
   * snapshot has the same content (AC-12.5).
   */
  write(path: string, content: string | Uint8Array, options: WriteOptions): Promise<void> {
    return this.#serial(async () => {
      await this.#checkFolders();
      if (!(await notLinked(this.#indexPath(path), false))) {
        throw new LinkedStoreError(this.#indexPath(path));
      }
      const bytes = typeof content === "string" ? Buffer.from(content, "utf8") : content;
      let text = await this.#readIndex(path);
      if (parseIndex(text).length === 0 && options.baseline) {
        const baseline = await options.baseline();
        if (baseline !== undefined) {
          await this.#append(path, text, Buffer.from(baseline, "utf8"), {
            time: options.time,
            source: "baseline",
          });
          text = await this.#readIndex(path);
        }
      }
      await this.#append(path, text, bytes, { time: options.time, source: options.source });
      // AC-12.3: the limits hold all session long, not only from the next start. The prune is
      // queued after this write, which does not wait for it.
      const due =
        this.#pruned === undefined ||
        options.time - this.#pruned >= PRUNE_EVERY_MS ||
        (this.#size ?? 0) > this.#maxBytes;
      if (due) void this.prune({ now: options.time }).catch(() => undefined);
    });
  }

  /** Appends a snapshot to the index whose current text is `text`, unless it repeats the last one. */
  async #append(
    path: string,
    text: string,
    bytes: Uint8Array,
    { time, source }: Omit<IndexEntry, "hash">,
  ): Promise<void> {
    const hash = sha256(bytes);
    if (parseIndex(text).at(-1)?.hash === hash) return;
    const objectBytes = await this.#writeObject(hash, bytes);
    const entry: IndexEntry = { time, hash, source };
    if (this.#size !== undefined) this.#size += objectBytes + lineBytes(entry);
    // Start on a new line if a crash cut the last one short, so this entry stays readable.
    const separator = text === "" || text.endsWith("\n") ? "" : "\n";
    await mkdir(join(this.#dir, "index"), { recursive: true });
    await appendFile(this.#indexPath(path), `${separator}${JSON.stringify(entry)}\n`);
  }

  /**
   * The file's snapshots, oldest first. Snapshots whose object is gone are left out. With
   * `since`, older snapshots are left out too, except the last one before it, which the first
   * snapshot after it changed (P-2: only what can still show a ghost is read).
   */
  history(path: string, options: { since?: number } = {}): Promise<StoredSnapshot[]> {
    return this.#serial(async () => {
      const snapshots: StoredSnapshot[] = [];
      if (!(await this.#safe()) || !(await notLinked(this.#indexPath(path), false))) {
        return snapshots;
      }
      let entries = parseIndex(await this.#readIndex(path));
      const { since } = options;
      if (since !== undefined) {
        const after = entries.findIndex((entry) => entry.time >= since);
        entries = entries.slice(Math.max(0, (after === -1 ? entries.length : after) - 1));
      }
      for (const { time, hash, source } of entries) {
        const object = await readFile(join(this.#dir, "objects", `${hash}.gz`)).catch(
          () => undefined,
        );
        if (object === undefined) continue;
        snapshots.push({ text: (await gunzip(object)).toString("utf8"), time, source });
      }
      return snapshots;
    });
  }

  /**
   * AC-12.3: deletes snapshots older than the age limit, then the oldest snapshots until
   * `.lingr/` fits the size limit, then every object no remaining snapshot uses.
   */
  prune(options: PruneOptions): Promise<void> {
    return this.#serial(async () => {
      await this.#checkFolders();
      const { now, maxAgeMs = MAX_AGE_MS, maxBytes = this.#maxBytes } = options;
      const indexDir = join(this.#dir, "index");
      const objectDir = join(this.#dir, "objects");
      const objectSizes = new Map<string, number>();
      for (const name of await listDir(objectDir)) {
        if (OBJECT_NAME.test(name))
          objectSizes.set(name.slice(0, 64), await sizeOf(objectDir, name));
        else await rm(join(objectDir, name), { force: true });
      }
      const files: { name: string; entries: IndexEntry[] }[] = [];
      for (const name of await listDir(indexDir)) {
        if (!name.endsWith(".jsonl")) await rm(join(indexDir, name), { force: true });
        else
          files.push({ name, entries: parseIndex(await readFile(join(indexDir, name), "utf8")) });
      }

      // Every snapshot young enough and with its object present, oldest first.
      const kept = files
        .flatMap((file) => file.entries)
        .filter((entry) => entry.time >= now - maxAgeMs && objectSizes.has(entry.hash))
        .sort((a, b) => a.time - b.time);
      const uses = new Map<string, number>();
      for (const entry of kept) uses.set(entry.hash, (uses.get(entry.hash) ?? 0) + 1);
      let size = 0;
      for (const hash of uses.keys()) size += objectSizes.get(hash) ?? 0;
      for (const entry of kept) size += lineBytes(entry);
      let dropped = 0;
      for (const entry of kept) {
        if (size <= maxBytes) break;
        dropped++;
        size -= lineBytes(entry);
        const left = (uses.get(entry.hash) ?? 0) - 1;
        uses.set(entry.hash, left);
        if (left === 0) size -= objectSizes.get(entry.hash) ?? 0;
      }
      const keep = new Set(kept.slice(dropped));
      this.#size = size;
      this.#pruned = now;

      for (const { name, entries } of files) {
        const remaining = entries.filter((entry) => keep.has(entry));
        const target = join(indexDir, name);
        if (remaining.length === 0) await rm(target, { force: true });
        else if (remaining.length !== entries.length) {
          await replaceFile(
            target,
            remaining.map((entry) => `${JSON.stringify(entry)}\n`).join(""),
          );
        }
      }
      for (const hash of objectSizes.keys()) {
        if ((uses.get(hash) ?? 0) === 0) await rm(join(objectDir, `${hash}.gz`), { force: true });
      }
    });
  }

  /** AC-12.4: deletes every snapshot. */
  clear(): Promise<void> {
    return this.#serial(async () => {
      await this.#checkFolders();
      await rm(join(this.#dir, "index"), { recursive: true, force: true });
      await rm(join(this.#dir, "objects"), { recursive: true, force: true });
      this.#size = 0;
    });
  }

  /** `.lingr/` and its two folders, each missing or a real folder. */
  async #safe(): Promise<boolean> {
    for (const dir of [this.#dir, join(this.#dir, "index"), join(this.#dir, "objects")]) {
      if (!(await notLinked(dir, true))) return false;
    }
    return true;
  }

  async #checkFolders(): Promise<void> {
    if (!(await this.#safe())) throw new LinkedStoreError(this.#dir);
  }

  #readIndex(path: string): Promise<string> {
    return readFile(this.#indexPath(path), "utf8").catch(() => "");
  }

  #indexPath(path: string): string {
    return join(this.#dir, "index", `${sha256(path)}.jsonl`);
  }

  /** Stores the object unless it is there already; returns the bytes it added. */
  async #writeObject(hash: string, bytes: Uint8Array): Promise<number> {
    const objects = join(this.#dir, "objects");
    const target = join(objects, `${hash}.gz`);
    if (await exists(target)) return 0;
    await mkdir(objects, { recursive: true });
    const zipped = await gzip(bytes);
    await replaceFile(target, zipped);
    return zipped.length;
  }

  #serial<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.#queue.then(operation);
    this.#queue = result.catch(() => undefined);
    return result;
  }
}
