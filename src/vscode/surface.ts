// What open editors show: incoming lines (FR-1), being-removed lines and ghosts as CodeLens
// markers (FR-2, FR-8). A file is worked out again when it is opened, saved, changed on disk,
// or committed, and when settings change; never while the user types (P-1).
import { open } from "node:fs/promises";
import * as vscode from "vscode";
import { splitLines } from "../core/diff/diff";
import { fileGhosts } from "../core/ghosts/file";
import { renamedFrom } from "../core/git/renames";
import { sessionGhostsEnd } from "../core/ghosts/session";
import { BINARY_SCAN, skipReason } from "../core/limits";
import type { Settings } from "../core/settings";
import type { FileNote } from "../core/status";
import { fileMarks, type Mark, type WorkingChanges, workingChanges } from "../core/surface/marks";
import type { RemovedLines } from "./codelens";
import type { Decorations } from "./decorations";
import type { Folder, Folders } from "./folders";

export type RefreshReason =
  "open" | "save" | "revert" | "disk" | "git" | "settings" | "toggle" | "clear" | "expired";

export interface RefreshEvent {
  uri: string;
  reason: RefreshReason;
  /** How long working out and painting the file took, in milliseconds. */
  ms: number;
}

export interface Shown {
  /** The document version this was worked out for. */
  version: number;
  /** The document's lines then: the marks' anchors refer to them. */
  lines: readonly string[];
  incoming: readonly number[];
  marks: readonly Mark[];
  /** Why the file shows less than usual: skipped (AC-13.2, AC-13.3) or no git (FR-13). */
  note?: FileNote;
}

export interface SurfaceOptions {
  folders: Folders;
  decorations: Decorations;
  lenses: RemovedLines;
  settings: () => Settings;
  report: (error: unknown) => void;
  /** Files whose Lingr view is on screen: they count as shown too (FR-9). */
  viewSources?: () => readonly vscode.Uri[];
  now?: () => number;
}

/** The first bytes of the file on disk, which say whether it is binary; undefined if unreadable. */
async function fileStart(file: string): Promise<Uint8Array | undefined> {
  const handle = await open(file, "r").catch(() => undefined);
  if (handle === undefined) return undefined;
  try {
    const buffer = new Uint8Array(BINARY_SCAN);
    const { bytesRead } = await handle.read(buffer, 0, BINARY_SCAN, 0);
    return buffer.subarray(0, bytesRead);
  } catch {
    return undefined;
  } finally {
    await handle.close();
  }
}

/** A ghost's refresh runs this long after it passes the look-back. */
const EXPIRY_MARGIN_MS = 100;

const NOTHING: WorkingChanges = { incoming: [], removing: [] };

export class Surface implements vscode.Disposable {
  readonly #options: SurfaceOptions;
  readonly #shown = new Map<string, Shown>();
  /** Per document: a refresh queued but not started yet, and the last one queued. */
  readonly #pending = new Map<string, Promise<void>>();
  readonly #tail = new Map<string, Promise<void>>();
  /** Per document: the refresh due when its first session ghost passes the look-back. */
  readonly #expiry = new Map<string, ReturnType<typeof setTimeout>>();
  readonly #refreshed = new vscode.EventEmitter<RefreshEvent>();
  readonly onDidRefresh = this.#refreshed.event;

  constructor(options: SurfaceOptions) {
    this.#options = options;
  }

  shown(uri: vscode.Uri): Shown | undefined {
    return this.#shown.get(uri.toString());
  }

  marks(uri: vscode.Uri): readonly Mark[] | undefined {
    return this.shown(uri)?.marks;
  }

  /**
   * Works the document out again. A request made while one is waiting to start joins it;
   * one made while another runs waits for it, so results never arrive out of order.
   */
  refresh(document: vscode.TextDocument, reason: RefreshReason): Promise<void> {
    const key = document.uri.toString();
    const pending = this.#pending.get(key);
    if (pending !== undefined) return pending;
    const tail = this.#tail.get(key) ?? Promise.resolve();
    const next = tail
      .then(() => {
        this.#pending.delete(key);
        return this.#work(document, reason);
      })
      .catch(this.#options.report);
    this.#pending.set(key, next);
    this.#tail.set(key, next);
    return next;
  }

  /**
   * Refreshes every document on screen, or those `which` selects. What is known of the others
   * is dropped, so they are worked out again when they come back on screen.
   */
  async refreshVisible(
    reason: RefreshReason,
    which: (document: vscode.TextDocument) => boolean = () => true,
  ): Promise<void> {
    const documents = (await this.#onScreen()).filter(which);
    const keys = new Set(documents.map((document) => document.uri.toString()));
    for (const document of vscode.workspace.textDocuments) {
      const key = document.uri.toString();
      if (!keys.has(key) && which(document)) this.#shown.delete(key);
    }
    await Promise.all(documents.map((document) => this.refresh(document, reason)));
  }

  /** The editors on screen changed: paint what is known, and work out what is not. */
  editorsChanged(): void {
    this.#options.decorations.prune();
    for (const editor of vscode.window.visibleTextEditors) {
      const shown = this.shown(editor.document.uri);
      if (shown !== undefined) this.#paint(editor, shown);
    }
    void this.#onScreen().then((documents) => {
      for (const document of documents) {
        if (this.shown(document.uri)?.version !== document.version) {
          void this.refresh(document, "open");
        }
      }
    }, this.#options.report);
  }

  /** Files shown in an editor, or through their Lingr view. */
  async #onScreen(): Promise<vscode.TextDocument[]> {
    const documents = new Map<string, vscode.TextDocument>();
    for (const { document } of vscode.window.visibleTextEditors) {
      if (document.uri.scheme === "file") documents.set(document.uri.toString(), document);
    }
    for (const source of this.#options.viewSources?.() ?? []) {
      if (documents.has(source.toString())) continue;
      // The source's own tab may be closed: its document is opened again, without an editor.
      const document = await Promise.resolve(vscode.workspace.openTextDocument(source)).catch(
        () => undefined,
      );
      if (document !== undefined) documents.set(source.toString(), document);
    }
    return [...documents.values()];
  }

  forget(document: vscode.TextDocument): void {
    this.#shown.delete(document.uri.toString());
    this.#expire(document, undefined);
  }

  /** AC-11.3: removes every decoration and marker. */
  clear(): void {
    this.#shown.clear();
    for (const timer of this.#expiry.values()) clearTimeout(timer);
    this.#expiry.clear();
    for (const editor of vscode.window.visibleTextEditors) {
      this.#options.decorations.apply(editor, []);
    }
    this.#options.lenses.changed();
  }

  async #work(document: vscode.TextDocument, reason: RefreshReason): Promise<void> {
    const started = performance.now();
    const settings = this.#options.settings();
    if (this.#gone(document)) return;
    const folder = await this.#options.folders.for(document.uri);
    const path = folder?.pathOf(document.uri.fsPath);
    if (folder === undefined || path === undefined) return;
    const version = document.version;
    const current = document.getText();
    const skip = skipReason(current, await fileStart(document.uri.fsPath));
    if (skip !== undefined) {
      this.#expire(document, undefined);
      this.#show(document, reason, started, {
        version,
        lines: splitLines(current),
        incoming: [],
        marks: [],
        note: skip,
      });
      return;
    }
    const now = (this.#options.now ?? Date.now)();
    const ghostsOf = (headPath?: string) =>
      fileGhosts({
        store: folder.store,
        commits: folder.inRepository
          ? { git: folder.git, reader: folder.reader, head: () => folder.head() }
          : undefined,
        path,
        ...(headPath === undefined ? {} : { headPath }),
        current,
        now,
        sessionLookbackMinutes: settings.sessionLookbackMinutes,
        commitLookback: settings.commitLookback,
      });
    const [{ working, headPath }, ghostsHere] = await Promise.all([
      this.#working(folder, path, current),
      ghostsOf(),
    ]);
    // A file renamed since HEAD: its commit ghosts are under its old path (AC-4.4).
    const ghosts = headPath === path ? ghostsHere : await ghostsOf(headPath);
    // Lingr was turned off, or the document closed, while this ran.
    if (this.#gone(document)) return;
    const end = sessionGhostsEnd(ghosts, settings.sessionLookbackMinutes);
    this.#expire(document, end === undefined ? undefined : end - now);
    const note: FileNote | undefined = folder.inRepository
      ? undefined
      : { kind: folder.repository ? "git-failed" : "no-git" };
    this.#show(document, reason, started, {
      version,
      lines: splitLines(current),
      incoming: working.incoming,
      marks: fileMarks(ghosts, working, current),
      ...(note === undefined ? {} : { note }),
    });
  }

  #show(document: vscode.TextDocument, reason: RefreshReason, started: number, shown: Shown) {
    this.#shown.set(document.uri.toString(), shown);
    for (const editor of vscode.window.visibleTextEditors) {
      if (editor.document === document) this.#paint(editor, shown);
    }
    this.#options.lenses.changed();
    this.#refreshed.fire({
      uri: document.uri.toString(),
      reason,
      ms: performance.now() - started,
    });
  }

  /**
   * The file against HEAD, and where HEAD has it. A file renamed since is compared with its
   * old path (AC-4.4); any other file HEAD lacks is all incoming if git knows it (AC-1.3).
   */
  async #working(
    folder: Folder,
    path: string,
    current: string,
  ): Promise<{ working: WorkingChanges; headPath: string }> {
    if (!folder.inRepository) return { working: NOTHING, headPath: path };
    const head = await folder.headText(path);
    if (head !== undefined) return { working: workingChanges(head, current), headPath: path };
    const from = await renamedFrom(folder.git, path, current, (old) => folder.headText(old));
    const before = from === undefined ? undefined : await folder.headText(from);
    if (from !== undefined && before !== undefined) {
      return { working: workingChanges(before, current), headPath: from };
    }
    const known = await folder.knows(path);
    return { working: known ? workingChanges(undefined, current) : NOTHING, headPath: path };
  }

  /**
   * AC-3.2: works the document out again in `ms`, when its first session ghost passes the
   * look-back, so the ghost goes without waiting for an edit; undefined cancels it.
   */
  #expire(document: vscode.TextDocument, ms: number | undefined): void {
    const key = document.uri.toString();
    clearTimeout(this.#expiry.get(key));
    this.#expiry.delete(key);
    if (ms === undefined) return;
    // Past the end, so the ghost is out of the look-back when the refresh reads the clock.
    const timer = setTimeout(
      () => {
        this.#expiry.delete(key);
        if (!this.#gone(document)) void this.refresh(document, "expired");
      },
      Math.max(0, ms) + EXPIRY_MARGIN_MS,
    );
    this.#expiry.set(key, timer);
  }

  /** Lingr is off, or the document closed, so nothing should be shown for it. */
  #gone(document: vscode.TextDocument): boolean {
    return !this.#options.settings().enabled || document.isClosed;
  }

  #paint(editor: vscode.TextEditor, shown: Shown): void {
    this.#options.decorations.apply(editor, shown.incoming);
  }

  dispose(): void {
    for (const timer of this.#expiry.values()) clearTimeout(timer);
    this.#expiry.clear();
    this.#refreshed.dispose();
    this.#shown.clear();
  }
}
