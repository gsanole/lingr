// Save events and the file watcher feed the D-5 recorder of each local workspace folder.
// Nothing here listens to typing: edits reach Lingr only when saved or written to disk (P-1).
import * as vscode from "vscode";
import type { Folders } from "./folders";

export interface EventOptions {
  folders: Folders;
  /** Whether Lingr is on: when off, no snapshots are taken (AC-11.3). */
  enabled: () => boolean;
  /** A save was recorded (or found not eligible): the editor can update. */
  saved: (document: vscode.TextDocument) => void;
  report: (error: unknown) => void;
}

export function watchWorkspace(
  context: vscode.ExtensionContext,
  { folders, enabled, saved, report }: EventOptions,
): void {
  const watcher = vscode.workspace.createFileSystemWatcher("**/*");
  const changed = (uri: vscode.Uri): void => {
    if (!enabled()) return;
    void folders.for(uri)?.then((folder) => {
      folder.recorder.changed(uri.fsPath);
    }, report);
  };
  context.subscriptions.push(
    watcher,
    watcher.onDidChange(changed),
    watcher.onDidCreate(changed),
    // D-5: a save's disk write can reach the watcher before VS Code reports the save.
    vscode.workspace.onWillSaveTextDocument(({ document }) => {
      if (!enabled()) return;
      // The text this save writes, so a disk write from before it is not mistaken for it.
      const text = document.getText();
      void folders.for(document.uri)?.then((folder) => {
        folder.recorder.saving(document.uri.fsPath, text);
      }, report);
    }),
    vscode.workspace.onDidSaveTextDocument((document) => {
      if (!enabled()) return;
      const folder = folders.for(document.uri);
      if (folder === undefined) return;
      void folder
        .then((f) => f.recorder.saved(document.uri.fsPath))
        .then(() => {
          saved(document);
        }, report);
    }),
  );
}
