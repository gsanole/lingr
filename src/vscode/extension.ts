// Activate / deactivate, wiring only.
import * as vscode from "vscode";
import { ensureStoreIgnored } from "../core/snapshots/gitignore";
import { storeFor, watchWorkspace } from "./events";

const CLEAR_COMMAND = "lingr.clearSessionSnapshots";
const DELETE = "Delete";

export function activate(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand(CLEAR_COMMAND, () => guarded(clearSnapshots)),
  );
  watchWorkspace(context);
  // Runs after activation returns, so it never delays startup (P-7).
  void guarded(() =>
    ignoreStores(localFolders(), (message) => {
      void vscode.window.showInformationMessage(message);
    }),
  );
}

export function deactivate(): void {
  // Everything is released through context.subscriptions.
}

/**
 * AC-12.2, S-6: lists `.lingr/` in each folder's .gitignore, and tells the user once, the
 * first time Lingr adds it.
 */
export async function ignoreStores(
  folders: readonly string[],
  tell: (message: string) => void,
): Promise<void> {
  const changed = await Promise.all(folders.map((folder) => ensureStoreIgnored(folder)));
  if (changed.some(Boolean)) {
    tell("Lingr added .lingr/ to .gitignore so its local snapshots are never committed.");
  }
}

/** AC-12.4: deletes every snapshot in the workspace once the user confirms. */
async function clearSnapshots(): Promise<void> {
  const answer = await vscode.window.showWarningMessage(
    "Delete all Lingr session snapshots in this workspace? Session ghosts stay hidden until the next save.",
    { modal: true },
    DELETE,
  );
  if (answer !== DELETE) return;
  await Promise.all(localFolders().map((folder) => storeFor(folder).clear()));
}

/** Workspace folders on this machine's disk; Lingr keeps no snapshots for remote ones. */
function localFolders(): string[] {
  return (vscode.workspace.workspaceFolders ?? [])
    .filter((folder) => folder.uri.scheme === "file")
    .map((folder) => folder.uri.fsPath);
}

/** Errors never crash the extension host: they are reported, not thrown. */
async function guarded(action: () => Promise<void>): Promise<void> {
  try {
    await action();
  } catch (error) {
    console.error("Lingr:", error);
  }
}
