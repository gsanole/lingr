import * as assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import * as vscode from "vscode";
import { PEEK_SCHEME } from "../../src/vscode/codelens";
import type { LingrApi } from "../../src/vscode/extension";
import {
  activateLingr,
  closeAll,
  commit,
  history,
  inWorkspace,
  open,
  setTextAndSave,
  sleep,
  until,
  untilLenses,
  untilWatcherLive,
} from "./workspace";

async function lensCommands(uri: vscode.Uri): Promise<vscode.Command[]> {
  const found = await vscode.commands.executeCommand<vscode.CodeLens[]>(
    "vscode.executeCodeLensProvider",
    uri,
  );
  return found.flatMap((lens) => (lens.command === undefined ? [] : [lens.command]));
}

suite("FR-8 CodeLens markers", () => {
  let lingr: LingrApi;
  suiteSetup(async () => {
    lingr = await activateLingr();
    await untilWatcherLive();
  });
  teardown(closeAll);

  test("AC-8.1: ghost or being-removed lines at an anchor get one CodeLens above the next line", async () => {
    const editor = await open("lens/external.py");

    // An agent removes a line while the file is open, without touching the editor.
    await writeFile(inWorkspace("lens/external.py"), "keep\nend\n");

    await untilLenses(editor.document.uri, [
      { line: 1, title: "⟲ 1 line removed · External · just now" },
    ]);
  });

  test("AC-8.2: ghosts of mixed ages at one anchor are summarized by count and the most recent source and time", async () => {
    await writeFile(inWorkspace("lens/mixed.py"), "one\nthree\nfour\n");
    await commit(["lens/mixed.py"], "Drop two");
    const editor = await open("lens/mixed.py");
    await untilLenses(editor.document.uri, [
      { line: 1, title: "⟲ 1 line removed · Dana, commit -1 · just now" },
    ]);

    await setTextAndSave(editor, "one\nfour\n");

    try {
      await untilLenses(editor.document.uri, [
        { line: 1, title: "⟲ 2 lines removed · You · just now" },
      ]);
    } catch (error) {
      // Which snapshot carried the label, and when, if the lens is wrong.
      const snapshots = (await history("lens/mixed.py")).map(
        ({ source, text, time }) => `${source} ${String(time)} ${JSON.stringify(text)}`,
      );
      throw new Error(`${String(error)}; snapshots: ${snapshots.join(" | ")}`, {
        cause: error,
      });
    }
    assert.deepEqual(
      lingr.shown(editor.document.uri)?.marks.map(({ state, text }) => [state, text]),
      [
        ["removing", "three"],
        ["ghost", "two"],
      ],
    );
  });

  test("AC-8.3: clicking the CodeLens opens a peek with the removed lines and their attribution", async () => {
    const editor = await open("lens/peek.py");
    await setTextAndSave(editor, "p1\np3\n");
    await untilLenses(editor.document.uri, [
      { line: 1, title: "⟲ 1 line removed · You · just now" },
    ]);
    const [command] = await lensCommands(editor.document.uri);
    assert.ok(command);

    await vscode.commands.executeCommand(
      command.command,
      ...((command.arguments ?? []) as unknown[]),
    );

    let peek: vscode.TextDocument | undefined;
    await until(() => {
      peek = vscode.workspace.textDocuments.find((d) => d.uri.scheme === PEEK_SCHEME);
      return Promise.resolve(peek !== undefined);
    });
    const lines = peek?.getText().split("\n") ?? [];
    assert.equal(lines[0], "1 line removed above line 2 of peek.py");
    assert.equal(lines[2], "p2");
    assert.match(
      lines[3] ?? "",
      /^ {2}Being removed, not committed yet · You or in-editor tool · just now \(/,
    );
  });

  test("AC-8.4: CodeLens never edits the document or shifts real line numbers", async () => {
    const editor = await open("lens/still.py");
    await setTextAndSave(editor, "s1\ns3\n");
    const { version, lineCount } = editor.document;

    await untilLenses(editor.document.uri, [
      { line: 1, title: "⟲ 1 line removed · You · just now" },
    ]);
    const [command] = await lensCommands(editor.document.uri);
    assert.ok(command);
    await vscode.commands.executeCommand(
      command.command,
      ...((command.arguments ?? []) as unknown[]),
    );
    await sleep(500);

    assert.equal(editor.document.getText(), "s1\ns3\n");
    assert.equal(editor.document.version, version);
    assert.equal(editor.document.lineCount, lineCount);
    assert.equal(editor.document.isDirty, false);
  });
});
