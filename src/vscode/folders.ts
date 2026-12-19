// One context per local workspace folder: its git, snapshot store, commit reader, recorder,
// and a cached HEAD that is read again only when git's own files change.
import { isAbsolute, relative, resolve, sep } from "node:path";
import * as vscode from "vscode";
import { gitKnows, type Workspace } from "../core/eligibility";
import { CommitReader, headVersion, insideGitRepository, readHead } from "../core/git/reader";
import { type Git, gitRunner, resolveGitPath } from "../core/git/runner";
import { Recorder } from "../core/snapshots/recorder";
import { SnapshotStore } from "../core/snapshots/store";

/** The part of VS Code's git extension API that Lingr reads (D-1). */
interface GitExtension {
  getAPI(version: 1): { git: { path: string } };
}

/** Git's files whose changes can move HEAD or change what is committed. */
const GIT_STATE = "{HEAD,index,packed-refs,refs/**}";
/** Git changes are batched: a commit writes several of git's files at once. */
const GIT_SETTLE_MS = 50;

export class Folder implements vscode.Disposable {
  readonly root: string;
  readonly git: Git;
  readonly inRepository: boolean;
  readonly store: SnapshotStore;
  readonly reader: CommitReader;
  readonly recorder: Recorder;
  #head: Promise<string | undefined> | undefined;
  readonly #headTexts = new Map<string, Promise<string | undefined>>();
  readonly #disposables: vscode.Disposable[] = [];

  constructor(options: {
    root: string;
    git: Git;
    inRepository: boolean;
    store: SnapshotStore;
    recorder: (folder: Folder) => Recorder;
  }) {
    this.root = options.root;
    this.git = options.git;
    this.inRepository = options.inRepository;
    this.store = options.store;
    this.reader = new CommitReader(options.git);
    this.recorder = options.recorder(this);
  }

  /** The commit HEAD points at, cached until git's state changes; undefined before a commit. */
  head(): Promise<string | undefined> {
    if (!this.inRepository) return Promise.resolve(undefined);
    this.#head ??= readHead(this.git).catch(() => undefined);
    return this.#head;
  }

  /** The file's text at HEAD, read once per commit (P-4); undefined when HEAD lacks it. */
  async headText(path: string): Promise<string | undefined> {
    const head = await this.head();
    if (head === undefined) return undefined;
    const key = `${head}\0${path}`;
    let text = this.#headTexts.get(key);
    if (text === undefined) {
      text = headVersion(this.git, path, head);
      this.#headTexts.set(key, text);
    }
    return text;
  }

  /** Whether git tracks the file or leaves it untracked without ignoring it (AC-1.3). */
  knows(path: string): Promise<boolean> {
    return this.inRepository ? gitKnows(this.git, path) : Promise.resolve(false);
  }

  /** Git's state changed: HEAD is read again on next use. */
  gitChanged(): void {
    this.#head = undefined;
  }

  /** `file` relative to the folder with `/` separators, or undefined when outside it. */
  pathOf(file: string): string | undefined {
    const path = relative(this.root, resolve(file));
    if (path === "" || path === ".." || path.startsWith(`..${sep}`) || isAbsolute(path)) {
      return undefined;
    }
    return path.split(sep).join("/");
  }

  track(disposable: vscode.Disposable): void {
    this.#disposables.push(disposable);
  }

  dispose(): void {
    for (const disposable of this.#disposables.splice(0)) disposable.dispose();
  }
}

export interface FoldersOptions {
  /** Whether Lingr is on: while off, nothing is recorded (AC-11.3). */
  enabled: () => boolean;
  /** A disk change was snapshotted (absolute path). */
  recorded: (file: string) => void;
  /** Git's state changed in a folder: a commit, checkout or staging. */
  gitChanged: (folder: Folder) => void;
  /** The current `lingr.exclude` for a folder (S-4). */
  exclude: (folder: vscode.Uri) => string[];
  report: (error: unknown) => void;
}

const stores = new Map<string, SnapshotStore>();

/** One store per folder root, so all of its writes, prunes and clears run in order. */
export function storeFor(root: string): SnapshotStore {
  let store = stores.get(root);
  if (store === undefined) {
    store = new SnapshotStore(root);
    stores.set(root, store);
  }
  return store;
}

export class Folders implements vscode.Disposable {
  readonly #options: FoldersOptions;
  readonly #folders = new Map<string, Promise<Folder>>();

  constructor(options: FoldersOptions) {
    this.#options = options;
  }

  /** The context of the local workspace folder holding `uri`, created on first use. */
  for(uri: vscode.Uri): Promise<Folder> | undefined {
    if (uri.scheme !== "file") return undefined;
    const workspaceFolder = vscode.workspace.getWorkspaceFolder(uri);
    if (workspaceFolder?.uri.scheme !== "file") return undefined;
    const root = workspaceFolder.uri.fsPath;
    let folder = this.#folders.get(root);
    if (folder === undefined) {
      folder = this.#create(workspaceFolder);
      this.#folders.set(root, folder);
    }
    return folder;
  }

  /** Every folder context created so far. */
  all(): Promise<Folder[]> {
    return Promise.all(this.#folders.values());
  }

  async #create(workspaceFolder: vscode.WorkspaceFolder): Promise<Folder> {
    const { enabled, recorded, gitChanged, exclude, report } = this.#options;
    const root = workspaceFolder.uri.fsPath;
    const git = gitRunner({ gitPath: () => resolveGitPath(gitExtensionPath()), cwd: root });
    const inRepository = await insideGitRepository(root);
    const workspace: Workspace = {
      root,
      repository: inRepository ? { kind: "git", git } : { kind: "none" },
      get exclude() {
        return exclude(workspaceFolder.uri);
      },
    };
    const store = storeFor(root);
    // AC-12.3: keep .lingr/ within its limits, once per session, off the startup path.
    void store.prune({ now: Date.now() }).catch(report);
    const folder = new Folder({
      root,
      git,
      inRepository,
      store,
      recorder: (self) =>
        new Recorder({
          store,
          workspace,
          baseline: (path) => (inRepository ? self.headText(path) : Promise.resolve(undefined)),
          unsaved: unsavedText,
          active: enabled,
          recorded,
          report,
        }),
    });
    if (inRepository) {
      await watchGit(
        folder,
        () => {
          gitChanged(folder);
        },
        report,
      );
    }
    return folder;
  }

  dispose(): void {
    for (const folder of this.#folders.values()) {
      void folder.then(
        (f) => {
          f.dispose();
        },
        () => undefined,
      );
    }
    this.#folders.clear();
  }
}

/** Watches git's own state files, wherever the repository keeps them. */
async function watchGit(folder: Folder, changed: () => void, report: (e: unknown) => void) {
  let dirs: string[];
  try {
    const out = await folder.git(["rev-parse", "--absolute-git-dir", "--git-common-dir"]);
    dirs = [
      ...new Set(
        out
          .split(/\r?\n/)
          .filter(Boolean)
          .map((dir) => resolve(folder.root, dir)),
      ),
    ];
  } catch (error) {
    report(error);
    return;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const settle = (): void => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      folder.gitChanged();
      changed();
    }, GIT_SETTLE_MS);
  };
  for (const dir of dirs) {
    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(vscode.Uri.file(dir), GIT_STATE),
    );
    folder.track(watcher);
    folder.track(watcher.onDidChange(settle));
    folder.track(watcher.onDidCreate(settle));
    folder.track(watcher.onDidDelete(settle));
  }
  folder.track(
    new vscode.Disposable(() => {
      clearTimeout(timer);
    }),
  );
}

/** The editor's text for `file` when it has unsaved edits (AC-7.4). */
function unsavedText(file: string): string | undefined {
  const document = vscode.workspace.textDocuments.find(
    (candidate) => candidate.uri.scheme === "file" && candidate.uri.fsPath === file,
  );
  return document?.isDirty === true ? document.getText() : undefined;
}

/** D-1: the git that VS Code's git extension uses, once that extension is running. */
function gitExtensionPath(): string | undefined {
  const extension = vscode.extensions.getExtension<GitExtension>("vscode.git");
  if (extension?.isActive !== true) return undefined;
  try {
    return extension.exports.getAPI(1).git.path;
  } catch {
    return undefined;
  }
}
