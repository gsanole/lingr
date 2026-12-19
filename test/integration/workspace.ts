// The workspace the integration tests run in: a git repository where each file below is
// committed once (so HEAD holds it), plus helpers to edit files and read Lingr's snapshots.
import * as assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import * as vscode from "vscode";
import { SnapshotStore, type StoredSnapshot } from "../../src/core/snapshots/store";

export { WORKSPACE_FILES } from "./workspace-files";

export const EXTENSION_ID = "gsanole.lingr";

export function workspaceRoot(): string {
  const folder = vscode.workspace.workspaceFolders?.[0];
  assert.ok(folder, "the integration tests run with a workspace folder open");
  return folder.uri.fsPath;
}

export const inWorkspace = (path: string): string => join(workspaceRoot(), ...path.split("/"));

/** Waits until `condition` holds, checking every 50 ms. */
export async function until(condition: () => Promise<boolean>, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error("timed out waiting for the condition");
    await sleep(50);
  }
}

export const sleep = (ms: number): Promise<void> =>
  new Promise((done) => {
    setTimeout(done, ms);
  });

/** The snapshots Lingr has stored for a workspace-relative path. */
export function history(path: string): Promise<StoredSnapshot[]> {
  return new SnapshotStore(workspaceRoot()).history(path);
}

/** Waits until the last snapshot of `path` has this text and source. */
export async function untilSnapshot(path: string, text: string, source: string): Promise<void> {
  try {
    await until(async () => {
      const last = (await history(path)).at(-1);
      return last?.text === text && last.source === source;
    });
  } catch {
    const seen = (await history(path)).map((snapshot) => [snapshot.source, snapshot.text]);
    throw new Error(
      `no ${source} snapshot of ${path} with ${JSON.stringify(text)}; history: ${JSON.stringify(seen)}`,
    );
  }
}

let watcherChecks = 0;

/**
 * Waits until VS Code's file watcher delivers events to Lingr: the first moments after start,
 * before the watcher runs, are not what the agent replay tests measure.
 */
export async function untilWatcherLive(): Promise<void> {
  watcherChecks += 1;
  const path = `watcher/live-${String(watcherChecks)}.txt`;
  await mkdir(inWorkspace("watcher"), { recursive: true });
  await until(async () => {
    await writeFile(inWorkspace(path), `live ${String(Date.now())}\n`);
    await sleep(1_000);
    return (await history(path)).some((snapshot) => snapshot.source === "external");
  }, 30_000);
}

export async function open(path: string): Promise<vscode.TextEditor> {
  const document = await vscode.workspace.openTextDocument(inWorkspace(path));
  return vscode.window.showTextDocument(document);
}

/** Replaces the editor's whole text, as typing would, without saving. */
export async function setText(editor: vscode.TextEditor, text: string): Promise<void> {
  const document = editor.document;
  const all = new vscode.Range(
    document.positionAt(0),
    document.positionAt(document.getText().length),
  );
  assert.ok(
    await editor.edit((edit) => {
      edit.replace(all, text);
    }),
  );
}

/** Saves the editor's text through VS Code, as Ctrl+S does. */
export async function setTextAndSave(editor: vscode.TextEditor, text: string): Promise<void> {
  await setText(editor, text);
  assert.ok(await editor.document.save());
}

/** Drops unsaved edits and closes every editor, so no dialog can block the next test. */
export async function closeAll(): Promise<void> {
  for (const document of vscode.workspace.textDocuments) {
    if (!document.isDirty) continue;
    await vscode.window.showTextDocument(document);
    await vscode.commands.executeCommand("workbench.action.files.revert");
  }
  await vscode.commands.executeCommand("workbench.action.closeAllEditors");
}

export async function activateLingr(): Promise<void> {
  await vscode.extensions.getExtension(EXTENSION_ID)?.activate();
}
