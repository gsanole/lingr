// Runs inside VS Code while the screen is recorded (see record.ts): opens the demo file and
// the Lingr view, then plays an agent writing the file twice. Signals go through files.
import { access, writeFile } from "node:fs/promises";
import { join } from "node:path";
import * as vscode from "vscode";
import { AGENT_STEPS, SIGNAL } from "./demo-files";

const sleep = (ms: number): Promise<void> =>
  new Promise((done) => {
    setTimeout(done, ms);
  });

async function waitFor(path: string): Promise<void> {
  for (;;) {
    if (
      await access(path).then(
        () => true,
        () => false,
      )
    )
      return;
    await sleep(100);
  }
}

/** Runs a command, ignoring one this VS Code version does not have. */
async function tryCommand(command: string, ...args: unknown[]): Promise<void> {
  await Promise.resolve(vscode.commands.executeCommand(command, ...args)).catch(() => undefined);
}

export async function run(): Promise<void> {
  const signals = process.env.LINGR_DEMO_SIGNALS ?? "";
  const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? "";
  const file = join(root, "payments.py");
  await vscode.extensions.getExtension("gsanole.lingr")?.activate();

  for (const command of [
    "workbench.action.closeSidebar",
    "workbench.action.closePanel",
    "workbench.action.closeAuxiliaryBar",
    "notifications.clearAll",
  ]) {
    await tryCommand(command);
  }
  const editor = await vscode.window.showTextDocument(vscode.Uri.file(file));
  await vscode.commands.executeCommand("lingr.openView");
  await vscode.window.showTextDocument(editor.document, vscode.ViewColumn.One);
  await sleep(2000);
  // VS Code warns about running as root on Linux CI machines; keep its toasts off the recording.
  await tryCommand("notifications.clearAll");
  await tryCommand("notifications.toggleDoNotDisturbMode");
  await sleep(500);

  await writeFile(join(signals, SIGNAL.ready), "");
  await waitFor(join(signals, SIGNAL.go));
  // The first frames show the commit ghost; then each write holds for a few seconds.
  await sleep(2500);
  for (const text of AGENT_STEPS) {
    await writeFile(file, text);
    await sleep(3500);
  }
  await sleep(1500);
  await writeFile(join(signals, SIGNAL.done), "");
  await sleep(300);
}
