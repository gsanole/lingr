import * as assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import * as vscode from "vscode";
import { headerText } from "../../src/core/view/document";
import type { LingrApi } from "../../src/vscode/extension";
import {
  activateLingr,
  closeAll,
  commit,
  EXTENSION_ID,
  inWorkspace,
  open,
  openView,
  resetSettings,
  setSetting,
  setTextAndSave,
  sleep,
  until,
  untilLenses,
  untilSnapshot,
  untilViewText,
} from "./workspace";

interface Schema {
  type: string;
  default: unknown;
  minimum?: number;
  maximum?: number;
}

function schema(key: string): Schema {
  const json = vscode.extensions.getExtension(EXTENSION_ID)?.packageJSON as {
    contributes: { configuration: { properties: Record<string, Schema> } };
  };
  const found = json.contributes.configuration.properties[`lingr.${key}`];
  assert.ok(found, `lingr.${key} is contributed`);
  return found;
}

const config = () => vscode.workspace.getConfiguration("lingr");

suite("FR-6 Look-back settings", () => {
  let lingr: LingrApi;
  suiteSetup(async () => {
    lingr = await activateLingr();
  });
  teardown(async () => {
    await closeAll();
    await resetSettings();
  });

  test("AC-6.1: lingr.sessionLookbackMinutes is an integer, default 60, range 0 to 1440, and 0 hides session ghosts", async () => {
    assert.deepEqual(
      { ...schema("sessionLookbackMinutes"), markdownDescription: undefined },
      { type: "integer", default: 60, minimum: 0, maximum: 1440, markdownDescription: undefined },
    );
    assert.equal(config().get("sessionLookbackMinutes"), 60);
    const editor = await open("settings/session.py");
    // A line added and removed between two saves is a session ghost, not a HEAD change.
    await setTextAndSave(editor, "k1\nk2\nadded\n");
    await untilSnapshot("settings/session.py", "k1\nk2\nadded\n", "you");
    await setTextAndSave(editor, "k1\nk2\n");
    // The removed line came after k2 (line 1), so its marker sits above line 2.
    await untilLenses(editor.document.uri, [
      { line: 2, title: "⟲ 1 line removed · You · just now" },
    ]);

    await setSetting("lingr", "sessionLookbackMinutes", 0);

    await untilLenses(editor.document.uri, []);
  });

  test("AC-6.2: lingr.commitLookback is an integer, default 2, range 0 to 10, clamped with one warning", async () => {
    assert.deepEqual(
      { ...schema("commitLookback"), markdownDescription: undefined },
      { type: "integer", default: 2, minimum: 0, maximum: 10, markdownDescription: undefined },
    );
    assert.equal(config().get("commitLookback"), 2);
    const before = lingr.warnings().length;

    await setSetting("lingr", "commitLookback", 11);
    await until(() => Promise.resolve(lingr.warnings().length > before));
    await setSetting("lingr", "sessionLookbackMinutes", 30);
    await setSetting("lingr", "commitLookback", 11);
    await sleep(500);

    const added = lingr.warnings().slice(before);
    assert.deepEqual(added, ["Lingr: lingr.commitLookback must be between 0 and 10; using 10."]);
  });

  test("AC-6.3: changing either look-back updates open editors without a reload", async () => {
    // Only commit ghosts here: the write below is also an External session removal.
    await setSetting("lingr", "sessionLookbackMinutes", 0);
    await writeFile(inWorkspace("settings/commit.py"), "m1\nm3\n");
    await commit(["settings/commit.py"], "Drop m2");
    const editor = await open("settings/commit.py");
    await untilLenses(editor.document.uri, [
      { line: 1, title: "⟲ 1 line removed · Dana, commit -1 · just now" },
    ]);

    await setSetting("lingr", "commitLookback", 0);
    await untilLenses(editor.document.uri, []);

    await setSetting("lingr", "commitLookback", 1);
    await untilLenses(editor.document.uri, [
      { line: 1, title: "⟲ 1 line removed · Dana, commit -1 · just now" },
    ]);
  });

  test("AC-6.3: a look-back change reaches files in background tabs", async () => {
    await setSetting("lingr", "sessionLookbackMinutes", 0);
    await writeFile(inWorkspace("settings/background.py"), "n1\nn3\n");
    await commit(["settings/background.py"], "Drop n2");
    const editor = await open("settings/background.py");
    await untilLenses(editor.document.uri, [
      { line: 1, title: "⟲ 1 line removed · Dana, commit -1 · just now" },
    ]);
    await open("settings/commit.py");

    await setSetting("lingr", "commitLookback", 0);
    await sleep(500);
    await open("settings/background.py");

    await untilLenses(editor.document.uri, []);
  });

  test("AC-6.3: changing either look-back updates the Lingr view without a reload", async () => {
    await setSetting("lingr", "sessionLookbackMinutes", 0);
    await writeFile(inWorkspace("view/lookback.py"), "l1\nl3\n");
    await commit(["view/lookback.py"], "Drop l2");
    const { view } = await openView("view/lookback.py");
    const body = (lines: string[]): string => lines.slice(1).join("\n");
    await untilViewText(view, (lines) => body(lines) === "l1\nl2\nl3");

    await setSetting("lingr", "commitLookback", 0);
    await untilViewText(
      view,
      (lines) =>
        body(lines) === "l1\nl3" &&
        lines[0] === headerText({ sessionLookbackMinutes: 0, commitLookback: 0 }),
    );

    await setSetting("lingr", "sessionLookbackMinutes", 15);
    await untilViewText(
      view,
      (lines) => lines[0] === headerText({ sessionLookbackMinutes: 15, commitLookback: 0 }),
    );
  });

  test("AC-6.4: Lingr: Set Look-back opens a quick pick for both values", async () => {
    const commands = await vscode.commands.getCommands(true);
    assert.ok(commands.includes("lingr.setLookback"));

    // First pick: the session look-back (the first item); second: the value after 60.
    const done = vscode.commands.executeCommand("lingr.setLookback");
    await sleep(500);
    await vscode.commands.executeCommand("workbench.action.acceptSelectedQuickOpenItem");
    await sleep(500);
    await vscode.commands.executeCommand("workbench.action.quickOpenSelectNext");
    await vscode.commands.executeCommand("workbench.action.acceptSelectedQuickOpenItem");
    await done;
    assert.equal(config().get("sessionLookbackMinutes"), 120);

    // The commit look-back is the second item; choose the value before 2.
    const again = vscode.commands.executeCommand("lingr.setLookback");
    await sleep(500);
    await vscode.commands.executeCommand("workbench.action.quickOpenSelectNext");
    await vscode.commands.executeCommand("workbench.action.acceptSelectedQuickOpenItem");
    await sleep(500);
    await vscode.commands.executeCommand("workbench.action.quickOpenSelectPrevious");
    await vscode.commands.executeCommand("workbench.action.acceptSelectedQuickOpenItem");
    await again;
    assert.equal(config().get("commitLookback"), 1);
  });
});
