// The workspace the integration tests run in: a git repository where each file below is
// committed once (so HEAD holds it), plus helpers to edit files and read Lingr's snapshots.
import * as assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import * as vscode from "vscode";
import { SnapshotStore, type StoredSnapshot } from "../../src/core/snapshots/store";
import type { LingrApi } from "../../src/vscode/extension";

export { WORKSPACE_FILES } from "./workspace-files";

export const EXTENSION_ID = "gsanole.lingr";

export function workspaceRoot(): string {
  const folder = vscode.workspace.workspaceFolders?.[0];
  assert.ok(folder, "the integration tests run with a workspace folder open");
  return folder.uri.fsPath;
}

export const inWorkspace = (path: string): string => join(workspaceRoot(), ...path.split("/"));

/** The root of the workspace folder named `name`: repo, plain (no git) or broken (AC-13.4). */
export function folderRoot(name: "repo" | "plain" | "broken"): string {
  const folder = vscode.workspace.workspaceFolders?.find((f) => f.name === name);
  assert.ok(folder, `the integration workspace has a folder named ${name}`);
  return folder.uri.fsPath;
}

export const inFolder = (name: "repo" | "plain" | "broken", path: string): string =>
  join(folderRoot(name), ...path.split("/"));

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
export function history(
  path: string,
  folder: "repo" | "plain" | "broken" = "repo",
): Promise<StoredSnapshot[]> {
  return new SnapshotStore(folderRoot(folder)).history(path);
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
  return openFile(inWorkspace(path));
}

/** Opens a file by its absolute path. */
export async function openFile(file: string): Promise<vscode.TextEditor> {
  const document = await vscode.workspace.openTextDocument(file);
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

export async function activateLingr(): Promise<LingrApi> {
  const extension = vscode.extensions.getExtension<LingrApi>(EXTENSION_ID);
  assert.ok(extension, "Lingr is installed in the test instance");
  return extension.activate();
}

const run = promisify(execFile);

/** Commits `paths` as they are on disk, as Dana, with git itself. */
export async function commit(paths: readonly string[], message: string): Promise<void> {
  const git = (...args: string[]) =>
    run("git", ["-c", "user.name=Dana", "-c", "user.email=dana@example.com", ...args], {
      cwd: workspaceRoot(),
    });
  await git("add", "--", ...paths);
  await git("commit", "-q", "-m", message, "--", ...paths);
}

/** The CodeLenses VS Code gets for a document, as line and title. */
export async function lenses(uri: vscode.Uri): Promise<{ line: number; title: string }[]> {
  const found = await vscode.commands.executeCommand<vscode.CodeLens[]>(
    "vscode.executeCodeLensProvider",
    uri,
  );
  return found
    .filter((lens) => lens.command?.command === "lingr.showRemoved")
    .map((lens) => ({ line: lens.range.start.line, title: lens.command?.title ?? "" }));
}

/** Waits until the document's lenses are exactly `expected`; on timeout, says what was seen. */
export async function untilLenses(
  uri: vscode.Uri,
  expected: { line: number; title: string }[],
  timeoutMs = 10_000,
): Promise<void> {
  let seen: unknown;
  try {
    await until(async () => {
      seen = await lenses(uri);
      return JSON.stringify(seen) === JSON.stringify(expected);
    }, timeoutMs);
  } catch {
    throw new Error(
      `lenses never became ${JSON.stringify(expected)}; last: ${JSON.stringify(seen)}`,
    );
  }
}

/** Waits until the incoming lines painted on the document's editor are exactly `expected`. */
export async function untilIncoming(
  lingr: LingrApi,
  uri: vscode.Uri,
  expected: readonly number[],
): Promise<void> {
  try {
    await until(() =>
      Promise.resolve(JSON.stringify(lingr.decorated(uri)) === JSON.stringify(expected)),
    );
  } catch {
    throw new Error(
      `incoming lines never became ${JSON.stringify(expected)}; last: ${JSON.stringify(lingr.decorated(uri))}`,
    );
  }
}

/** Sets a user setting; `undefined` removes it. */
export async function setSetting(section: string, key: string, value: unknown): Promise<void> {
  await vscode.workspace
    .getConfiguration(section)
    .update(key, value, vscode.ConfigurationTarget.Global);
}

/** Removes every user setting the tests may have set. */
export async function resetSettings(): Promise<void> {
  for (const key of [
    "enabled",
    "sessionLookbackMinutes",
    "commitLookback",
    "theme",
    "dayStart",
    "nightStart",
    "colors.incoming",
    "colors.beingRemoved",
    "colors.ghost",
  ]) {
    await setSetting("lingr", key, undefined);
  }
  await setSetting("workbench", "colorTheme", undefined);
}

/** Opens `path`, then its Lingr view beside it; returns both editors once the view is shown. */
export async function openView(
  path: string,
): Promise<{ source: vscode.TextEditor; view: vscode.TextEditor }> {
  const source = await open(path);
  await vscode.commands.executeCommand("lingr.openView");
  let view: vscode.TextEditor | undefined;
  await until(() => {
    view = vscode.window.visibleTextEditors.find(
      (editor) =>
        editor.document.uri.scheme === "lingr" &&
        editor.document.uri.query === source.document.uri.toString(),
    );
    return Promise.resolve(view !== undefined);
  });
  assert.ok(view);
  return { source, view };
}

/** The view's text lines, once `ready` holds for them. */
export async function untilViewText(
  view: vscode.TextEditor,
  ready: (lines: string[]) => boolean,
): Promise<string[]> {
  let lines: string[] = [];
  try {
    await until(() => {
      lines = view.document.getText().split("\n");
      return Promise.resolve(ready(lines));
    });
  } catch {
    throw new Error(`the Lingr view never matched; last: ${JSON.stringify(lines)}`);
  }
  return lines;
}
