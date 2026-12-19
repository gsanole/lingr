// What open editors show: incoming lines (FR-1), being-removed lines and ghosts as CodeLens
// markers (FR-2, FR-8). A file is worked out again when it is opened, saved, changed on disk,
// or committed, and when settings change; never while the user types (P-1).
import * as vscode from "vscode";
import { splitLines } from "../core/diff/diff";
import { fileGhosts } from "../core/ghosts/file";
import { skipReason } from "../core/limits";
import type { Settings } from "../core/settings";
import type { FileNote } from "../core/status";
import { fileMarks, type Mark, type WorkingChanges, workingChanges } from "../core/surface/marks";
import type { RemovedLines } from "./codelens";
import type { Decorations } from "./decorations";
import type { Folder, Folders } from "./folders";

export type RefreshReason = "open" | "save" | "disk" | "git" | "settings" | "toggle" | "clear";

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
  now?: () => number;
}

const NOTHING: WorkingChanges = { incoming: [], removing: [] };

export class Surface implements vscode.Disposable {
  readonly #options: SurfaceOptions;
  readonly #shown = new Map<string, Shown>();
  /** Per document: a refresh queued but not started yet, and the last one queued. */
  readonly #pending = new Map<string, Promise<void>>();
  readonly #tail = new Map<string, Promise<void>>();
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

  /** Refreshes every document shown in an editor, or those `which` selects. */
  async refreshVisible(
    reason: RefreshReason,
    which: (document: vscode.TextDocument) => boolean = () => true,
  ): Promise<void> {
    const documents = new Set(vscode.window.visibleTextEditors.map((editor) => editor.document));
    await Promise.all([...documents].filter(which).map((d) => this.refresh(d, reason)));
  }

  /** The editors on screen changed: paint what is known, and work out what is not. */
  editorsChanged(): void {
    this.#options.decorations.prune();
    for (const editor of vscode.window.visibleTextEditors) {
      const shown = this.shown(editor.document.uri);
      if (shown !== undefined) this.#paint(editor, shown);
      if (shown?.version !== editor.document.version) void this.refresh(editor.document, "open");
    }
  }

  forget(document: vscode.TextDocument): void {
    this.#shown.delete(document.uri.toString());
  }

  /** AC-11.3: removes every decoration and marker. */
  clear(): void {
    this.#shown.clear();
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
    const skip = skipReason(current);
    if (skip !== undefined) {
      this.#show(document, reason, started, {
        version,
        lines: splitLines(current),
        incoming: [],
        marks: [],
        note: skip,
      });
      return;
    }
    const [working, ghosts] = await Promise.all([
      this.#working(folder, path, current),
      fileGhosts({
        store: folder.store,
        commits: folder.inRepository
          ? { git: folder.git, reader: folder.reader, head: () => folder.head() }
          : undefined,
        path,
        current,
        now: (this.#options.now ?? Date.now)(),
        sessionLookbackMinutes: settings.sessionLookbackMinutes,
        commitLookback: settings.commitLookback,
      }),
    ]);
    // Lingr was turned off, or the document closed, while this ran.
    if (this.#gone(document)) return;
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

  /** The file against HEAD; a file HEAD lacks is all incoming if git knows it (AC-1.3). */
  async #working(folder: Folder, path: string, current: string): Promise<WorkingChanges> {
    if (!folder.inRepository) return NOTHING;
    const head = await folder.headText(path);
    if (head !== undefined) return workingChanges(head, current);
    return (await folder.knows(path)) ? workingChanges(undefined, current) : NOTHING;
  }

  /** Lingr is off, or the document closed, so nothing should be shown for it. */
  #gone(document: vscode.TextDocument): boolean {
    return !this.#options.settings().enabled || document.isClosed;
  }

  #paint(editor: vscode.TextEditor, shown: Shown): void {
    this.#options.decorations.apply(editor, shown.incoming);
  }

  dispose(): void {
    this.#refreshed.dispose();
    this.#shown.clear();
  }
}
