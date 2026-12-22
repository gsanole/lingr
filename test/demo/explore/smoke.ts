// Smoke scenario for explore.ts: Lingr activates and reports an open file's incoming lines.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import * as vscode from "vscode";
import type { LingrApi } from "../../../src/vscode/extension";

export async function run(): Promise<unknown> {
  const lingr = await vscode.extensions.getExtension<LingrApi>("gsanole.lingr")?.activate();
  const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? "";
  const file = join(root, "a.py");
  await writeFile(file, "one\nnew\ntwo\n");
  const editor = await vscode.window.showTextDocument(vscode.Uri.file(file));
  await new Promise((done) => setTimeout(done, 1500));
  return { status: lingr?.statusBar().text, incoming: lingr?.decorated(editor.document.uri) };
}
