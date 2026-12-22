// One context per local workspace folder: its git, snapshot store, commit reader, recorder,
// and a cached HEAD that is read again only when git's own files change.
import { isAbsolute, relative, resolve, sep } from "node:path";
import * as vscode from "vscode";
import { gitKnows, type Repository, type Workspace } from "../core/eligibility";
import { GitHealth } from "../core/git/health";
import { gitDirs, headFromFiles, readHead, type GitDirs } from "../core/git/head";
import { CommitReader, headVersion, insideGitRepository } from "../core/git/reader";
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
/** While git cannot find its own folders, it is asked again this often (AC-13.4). */
const GIT_RETRY_MS = 5_000;

export class Folder implements vscode.Disposable {
  readonly root: string;
  readonly git: Git;
  /** Whether the folder is inside a git repository, whether or not git works there. */
  readonly repository: boolean;
  /** AC-13.4: whether git works here; while it fails, Lingr shows session ghosts only. */
  readonly health: GitHealth;
  readonly store: SnapshotStore;
  readonly reader: CommitReader;
  readonly recorder: Recorder;
  /** Git's folders, once read; HEAD is read from their files when it can be (AC-1.2). */
  dirs: GitDirs | undefined;
  #head: Promise<string | undefined> | undefined;
  readonly #headTexts = new Map<string, Promise<string | undefined>>();
  readonly #disposables: vscode.Disposable[] = [];

  constructor(options: {
    root: string;
    health: GitHealth;
    repository: boolean;
    store: SnapshotStore;
    recorder: (folder: Folder) => Recorder;
  }) {
    this.root = options.root;
    this.health = options.health;
    this.git = options.health.git;
    this.repository = options.repository;
    this.store = options.store;
    this.reader = new CommitReader(this.git);
    this.recorder = options.recorder(this);
  }

  /** Git features are on: inside a repository where git works (AC-13.1, AC-13.4). */
  get inRepository(): boolean {
    return this.repository && this.health.ok;
  }

  /** The commit HEAD points at, cached until git's state changes; undefined before a commit. */
  head(): Promise<string | undefined> {
    if (!this.inRepository) return Promise.resolve(undefined);
    this.#head ??= readHead(this.git, this.dirs).catch(() => undefined);
    return this.#head;
  }

  /**
   * HEAD as git's files say now, without waiting for git's watcher to report a checkout
   * (AC-3.1). Asks `head()` when the files cannot say, as with packed refs.
   */
  async currentHead(): Promise<string | undefined> {
    if (!this.inRepository) return undefined;
    const fromFiles =
      this.dirs === undefined ? undefined : await headFromFiles(this.dirs).catch(() => undefined);
    return fromFiles ?? this.head();
  }

  /**
   * The file's text at HEAD, or at the commit `at`, read once per commit (P-4); undefined
   * when that commit lacks it.
   */
  async headText(path: string, at?: string): Promise<string | undefined> {
    const head = at ?? (await this.head());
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

  /** Git's state changed, or git stopped or started working: HEAD is read again on next use. */
  gitChanged(): void {
    this.#head = undefined;
    this.#headTexts.clear();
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

  /** Waits `ms`; resolves false instead if the folder is disposed first. */
  wait(ms: number): Promise<boolean> {
    return new Promise((done) => {
      const stop = new vscode.Disposable(() => {
        clearTimeout(timer);
        done(false);
      });
      const timer = setTimeout(() => {
        done(true);
        const index = this.#disposables.indexOf(stop);
        if (index >= 0) this.#disposables.splice(index, 1);
      }, ms);
      this.track(stop);
    });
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
  /** AC-13.4: git stopped working in a folder (`error` is what failed), or works again. */
  gitFailed: (folder: Folder, error: unknown) => void;
  gitRecovered: (folder: Folder) => void;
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
    const { enabled, recorded, gitChanged, gitFailed, gitRecovered, exclude, report } =
      this.#options;
    const root = workspaceFolder.uri.fsPath;
    const repository = await insideGitRepository(root);
    // The folder, once made: git's health is watched from its first command on.
    const made: { folder?: Folder } = {};
    const health = new GitHealth({
      git: gitRunner({ gitPath: () => resolveGitPath(gitExtensionPath()), cwd: root }),
      failed: (error) => {
        if (made.folder === undefined) return;
        made.folder.gitChanged();
        gitFailed(made.folder, error);
      },
      recovered: () => {
        if (made.folder === undefined) return;
        made.folder.gitChanged();
        gitRecovered(made.folder);
      },
    });
    const workspace: Workspace = {
      root,
      // While git fails, files are snapshotted for session ghosts (AC-13.4), still following
      // the repository's ignore files (S-2).
      get repository(): Repository {
        if (!repository) return { kind: "none" };
        return health.ok ? { kind: "git", git: health.git } : { kind: "git-failed" };
      },
      get exclude() {
        return exclude(workspaceFolder.uri);
      },
    };
    const store = storeFor(root);
    // AC-12.3: keep .lingr/ within its limits, once per session, off the startup path.
    void store.prune({ now: Date.now() }).catch(report);
    const folder = new Folder({
      root,
      health,
      repository,
      store,
      recorder: (self) =>
        new Recorder({
          store,
          workspace,
          baseline: (path, head) => self.headText(path, head),
          head: () => self.currentHead(),
          unsaved: unsavedText,
          active: enabled,
          recorded,
          report,
        }),
    });
    made.folder = folder;
    if (repository) {
      await watchGit(
        folder,
        () => {
          // A change in git's files may be git working again (AC-13.4).
          if (!health.ok) void health.check();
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

/**
 * Watches git's own state files, wherever the repository keeps them. While git cannot say
 * where they are, as when it fails from the start, it is asked again every few seconds, so
 * git working again is noticed (AC-13.4).
 */
async function watchGit(folder: Folder, changed: () => void, report: (e: unknown) => void) {
  try {
    folder.dirs = await gitDirs(folder.git, folder.root);
  } catch (error) {
    report(error);
    void retryGitDirs(folder, changed);
    return;
  }
  watchGitDirs(folder, folder.dirs, changed);
}

async function retryGitDirs(folder: Folder, changed: () => void): Promise<void> {
  while (await folder.wait(GIT_RETRY_MS)) {
    try {
      folder.dirs = await gitDirs(folder.git, folder.root);
    } catch {
      continue;
    }
    watchGitDirs(folder, folder.dirs, changed);
    changed();
    return;
  }
}

function watchGitDirs(folder: Folder, gitDirectories: GitDirs, changed: () => void): void {
  // Only once git's folders are known can a change in them be seen: HEAD may have moved.
  folder.gitChanged();
  const dirs = [...new Set([gitDirectories.gitDir, gitDirectories.commonDir])];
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
