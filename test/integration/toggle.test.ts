import * as assert from "node:assert/strict";
import * as vscode from "vscode";
import type { LingrApi } from "../../src/vscode/extension";
import {
  activateLingr,
  closeAll,
  history,
  lenses,
  open,
  resetSettings,
  setTextAndSave,
  sleep,
  until,
  untilIncoming,
  untilLenses,
} from "./workspace";

const enabled = () => vscode.workspace.getConfiguration("lingr").get<boolean>("enabled");

suite("FR-11 Toggle", () => {
  let lingr: LingrApi;
  suiteSetup(async () => {
    lingr = await activateLingr();
  });
  teardown(async () => {
    await closeAll();
    await resetSettings();
  });

  test("AC-11.1: lingr.enabled defaults to true and Lingr: Toggle flips it", async () => {
    assert.equal(vscode.workspace.getConfiguration("lingr").inspect("enabled")?.defaultValue, true);
    assert.equal(enabled(), true);

    await vscode.commands.executeCommand("lingr.toggle");
    assert.equal(enabled(), false);
    await vscode.commands.executeCommand("lingr.toggle");
    assert.equal(enabled(), true);
  });

  test("AC-11.2: a status bar item shows Lingr's state and toggles it on click", async () => {
    assert.deepEqual(lingr.statusBar(), {
      text: "$(history) Lingr",
      tooltip: "Lingr is on. Click to turn it off.",
      command: "lingr.toggle",
    });

    await vscode.commands.executeCommand(lingr.statusBar().command ?? "");
    await until(() => Promise.resolve(lingr.statusBar().text === "$(circle-slash) Lingr off"));
    assert.equal(enabled(), false);

    await vscode.commands.executeCommand(lingr.statusBar().command ?? "");
    await until(() => Promise.resolve(lingr.statusBar().text === "$(history) Lingr"));
    assert.equal(enabled(), true);
  });

  test("AC-11.3: when disabled, all decorations and CodeLens are removed and no snapshots are taken", async () => {
    const editor = await open("toggle/toggle.py");
    await setTextAndSave(editor, "t1\nnew\n");
    const uri = editor.document.uri;
    await untilIncoming(lingr, uri, [1]);
    await untilLenses(uri, [{ line: 1, title: "⟲ 1 line removed · You · just now" }]);

    await vscode.commands.executeCommand("lingr.toggle");
    await untilIncoming(lingr, uri, []);
    await untilLenses(uri, []);
    const before = await history("toggle/toggle.py");
    await setTextAndSave(editor, "t1\nnew\nmore\n");
    await sleep(1_000);
    assert.deepEqual(await history("toggle/toggle.py"), before);
    assert.deepEqual(await lenses(uri), []);
    assert.deepEqual(lingr.decorated(uri), []);

    await vscode.commands.executeCommand("lingr.toggle");
    await untilIncoming(lingr, uri, [1, 2]);
  });
});
