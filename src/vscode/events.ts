// Save events and the file watcher feed the D-5 recorder of each local workspace folder.
// Nothing here listens to typing: edits reach Lingr only when saved or written to disk (P-1).
import * as vscode from "vscode";
import type { Workspace } from "../core/eligibility";
import { headVersion, insideGitRepository } from "../core/git/reader";
import { gitRunner, resolveGitPath } from "../core/git/runner";
import { Recorder } from "../core/snapshots/recorder";
import { SnapshotStore } from "../core/snapshots/store";

/** The part of VS Code's git extension API that Lingr reads (D-1). */
interface GitExtension {
  getAPI(version: 1): { git: { path: string } };
}

const stores = new Map<string, SnapshotStore>();

/** One store per workspace folder, so all of its writes, prunes and clears run in order. */
export function storeFor(root: string): SnapshotStore {
  let store = stores.get(root);
  if (store === undefined) {
    store = new SnapshotStore(root);
    stores.set(root, store);
  }
  return store;
}

export function watchWorkspace(context: vscode.ExtensionContext): void {
  const recorders = new Map<string, Promise<Recorder>>();
  const recorderFor = (uri: vscode.Uri): Promise<Recorder> | undefined => {
    if (uri.scheme !== "file") return undefined;
    const folder = vscode.workspace.getWorkspaceFolder(uri);
    if (folder?.uri.scheme !== "file") return undefined;
    const root = folder.uri.fsPath;
    let recorder = recorders.get(root);
    if (recorder === undefined) {
      recorder = createRecorder(folder);
      recorders.set(root, recorder);
    }
    return recorder;
  };
  const watcher = vscode.workspace.createFileSystemWatcher("**/*");
  const changed = (uri: vscode.Uri): void => {
    void recorderFor(uri)?.then((recorder) => {
      recorder.changed(uri.fsPath);
    }, report);
  };
  context.subscriptions.push(
    watcher,
    watcher.onDidChange(changed),
    watcher.onDidCreate(changed),
    vscode.workspace.onDidSaveTextDocument((document) => {
      void recorderFor(document.uri)?.then((recorder) => {
        recorder.saved(document.uri.fsPath);
      }, report);
    }),
  );
}

async function createRecorder(folder: vscode.WorkspaceFolder): Promise<Recorder> {
  const root = folder.uri.fsPath;
  const git = gitRunner({ gitPath: () => resolveGitPath(gitExtensionPath()), cwd: root });
  const inRepository = await insideGitRepository(root);
  const workspace: Workspace = {
    root,
    repository: inRepository ? { kind: "git", git } : { kind: "none" },
    get exclude() {
      return vscode.workspace.getConfiguration("lingr", folder.uri).get<string[]>("exclude", []);
    },
  };
  const store = storeFor(root);
  // AC-12.3: keep .lingr/ within its limits, once per session, off the startup path.
  void store.prune({ now: Date.now() }).catch(report);
  return new Recorder({
    store,
    workspace,
    baseline: (path) => (inRepository ? headVersion(git, path) : Promise.resolve(undefined)),
    unsaved: unsavedText,
    report,
  });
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

/** Errors never crash the extension host: they are logged. */
function report(error: unknown): void {
  console.error("Lingr:", error);
}
