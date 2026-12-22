import * as assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import * as vscode from "vscode";
import { fixture } from "../helpers/fixture";
import type { LingrApi } from "../../src/vscode/extension";
import {
  activateLingr,
  closeAll,
  history,
  inFolder,
  inWorkspace,
  open,
  openFile,
  setTextAndSave,
  sleep,
  until,
  untilLenses,
  untilSnapshot,
  untilWatcherLive,
} from "./workspace";

const TURN_OFF = "Click to turn Lingr off.";

suite("FR-13 Edge cases", () => {
  let lingr: LingrApi;
  suiteSetup(async () => {
    lingr = await activateLingr();
    await untilWatcherLive();
  });
  teardown(closeAll);

  test("AC-13.3: a file another tool makes over 10,000 lines is skipped in its open editor", async () => {
    const editor = await open("edge/grow.py");
    await setTextAndSave(editor, "g1\nnew\ng2\n");
    await until(() => Promise.resolve(lingr.shown(editor.document.uri)?.incoming.join() === "1"));

    await writeFile(inWorkspace("edge/grow.py"), "g\n".repeat(10_001));

    await until(() => Promise.resolve(lingr.shown(editor.document.uri)?.note?.kind === "too-long"));
    assert.deepEqual(lingr.shown(editor.document.uri)?.incoming, []);
    assert.equal(lingr.statusBar().text, "$(history) Lingr · Skipped");
  });

  test("AC-13.4: git that fails from the start is noticed once it works again", async () => {
    const repo = await fixture().commit("late.py", "l1\nl2\n").build();
    const headFile = join(repo.dir, ".git", "HEAD");
    const head = await readFile(headFile, "utf8");
    await writeFile(headFile, "not a ref\n");
    const count = vscode.workspace.workspaceFolders?.length ?? 0;
    try {
      assert.ok(
        vscode.workspace.updateWorkspaceFolders(count, 0, { uri: vscode.Uri.file(repo.dir) }),
      );
      const editor = await openFile(join(repo.dir, "late.py"));
      await setTextAndSave(editor, "l1\nl2\nl3\n");
      await until(
        () => Promise.resolve(lingr.shown(editor.document.uri)?.note?.kind === "git-failed"),
        20_000,
      );

      await writeFile(headFile, head);

      await until(
        () => Promise.resolve(lingr.shown(editor.document.uri)?.incoming.join() === "2"),
        30_000,
      );
    } finally {
      await closeAll();
      const index = vscode.workspace.workspaceFolders?.findIndex((f) => f.uri.fsPath === repo.dir);
      if (index !== undefined && index >= 0) vscode.workspace.updateWorkspaceFolders(index, 1);
      await sleep(500);
      await repo.cleanup();
    }
  });

  test("AC-13.5: an unchanged file that starts with a byte-order mark shows no changes", async () => {
    const editor = await open("edge/bom.py");
    await until(() => Promise.resolve(lingr.shown(editor.document.uri) !== undefined));

    assert.deepEqual(lingr.shown(editor.document.uri)?.incoming, []);
    assert.deepEqual(lingr.shown(editor.document.uri)?.marks, []);
  });

  test("AC-13.1: outside a git repository, git features are off, session ghosts work and the status bar says No git repo", async () => {
    const editor = await openFile(inFolder("plain", "plain.py"));
    const uri = editor.document.uri;
    await until(() => Promise.resolve(lingr.shown(uri)?.note?.kind === "no-git"));
    assert.deepEqual(lingr.statusBar().text, "$(history) Lingr · No git repo");
    assert.equal(
      lingr.statusBar().tooltip,
      `This folder is not a git repository, so Lingr shows session ghosts only. ${TURN_OFF}`,
    );

    // Outside git there is no HEAD to compare with: the first save starts the history.
    await setTextAndSave(editor, "p1\np2\np3\np4\n");
    await until(async () => (await history("plain.py", "plain")).length === 1);
    await setTextAndSave(editor, "p1\np3\np4\n");

    await untilLenses(uri, [{ line: 1, title: "⟲ 1 line removed · You · just now" }]);
    assert.deepEqual(lingr.shown(uri)?.incoming, []);
    assert.deepEqual(lingr.decorated(uri) ?? [], []);
    assert.deepEqual(
      lingr.shown(uri)?.marks.map((mark) => mark.state),
      ["ghost"],
    );
  });

  test("AC-13.2: Lingr does nothing for a binary file", async () => {
    // A binary file written to disk is never snapshotted. The text file written after it shows
    // that the watcher has seen both.
    await writeFile(
      inWorkspace("edge/image.png"),
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]),
    );
    await writeFile(inWorkspace("edge/after.txt"), "after\n");
    await untilSnapshot("edge/after.txt", "after\n", "external");
    await sleep(500);
    assert.deepEqual(await history("edge/image.png"), []);
  });

  test("AC-13.2: a UTF-16 file the editor shows as text is skipped as binary", async () => {
    await writeFile(
      inWorkspace("edge/utf16.txt"),
      Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("hello\nworld\n", "utf16le")]),
    );
    const editor = await open("edge/utf16.txt");
    const uri = editor.document.uri;

    await until(() => Promise.resolve(lingr.shown(uri)?.note?.kind === "binary"));
    assert.equal(lingr.statusBar().text, "$(history) Lingr · Skipped");
    assert.deepEqual(lingr.shown(uri)?.incoming, []);
    assert.deepEqual(lingr.shown(uri)?.marks, []);
  });

  test("AC-13.3: a file over 10,000 lines is skipped and the status bar explains why", async () => {
    const editor = await open("edge/long.py");
    const uri = editor.document.uri;
    await until(() => Promise.resolve(lingr.shown(uri)?.note?.kind === "too-long"));
    assert.equal(lingr.statusBar().text, "$(history) Lingr · Skipped");
    assert.equal(
      lingr.statusBar().tooltip,
      `Lingr skips this file: it has 10,001 lines, over the limit of 10,000. ${TURN_OFF}`,
    );

    // Still over the limit after the edit: one line added at the top.
    await setTextAndSave(editor, `added = 1\n${editor.document.getText()}`);
    await sleep(500);

    assert.deepEqual(lingr.shown(uri)?.incoming, []);
    assert.deepEqual(lingr.shown(uri)?.marks, []);
    assert.deepEqual(lingr.decorated(uri) ?? [], []);
    assert.deepEqual(await history("edge/long.py"), []);

    // Back on an ordinary file, the status bar shows Lingr's state alone.
    await open("edge/short.py");
    await until(() => Promise.resolve(lingr.statusBar().text === "$(history) Lingr"));
  });

  test("AC-13.4: when git is missing or fails, Lingr shows one error, falls back to session ghosts and never crashes", async () => {
    const headFile = inFolder("broken", ".git/HEAD");
    const head = await readFile(headFile, "utf8");
    const editor = await openFile(inFolder("broken", "broken.py"));
    const uri = editor.document.uri;
    await setTextAndSave(editor, "b1\nb2\nb3\n");
    await until(() => Promise.resolve(lingr.shown(uri)?.incoming.join() === "2"));
    const errorsBefore = lingr.errors().length;

    try {
      // A HEAD git cannot read makes every git command fail in that repository. It is
      // written until Lingr's watcher on git's files has seen it.
      await until(async () => {
        await writeFile(headFile, "not a ref\n");
        await sleep(300);
        return lingr.shown(uri)?.note?.kind === "git-failed";
      }, 30_000);
      assert.equal(lingr.statusBar().text, "$(warning) Lingr · Git failed");
      assert.deepEqual(lingr.shown(uri)?.incoming, []);

      // Session ghosts still work, and more git failures show no more errors.
      await setTextAndSave(editor, "b1\nb3\n");
      await untilLenses(uri, [{ line: 1, title: "⟲ 1 line removed · You · just now" }]);
      await setTextAndSave(editor, "b1\nb3\nb4\n");
      await sleep(500);
      const added = lingr.errors().slice(errorsBefore);
      assert.equal(added.length, errorsBefore === 0 ? 1 : 0);
      if (errorsBefore === 0) {
        assert.match(
          added[0] ?? "",
          /^Lingr: git failed \(fatal: .*\), so Lingr shows session ghosts only until git works again\.$/,
        );
      }
      // The extension host is still running Lingr's commands.
      assert.ok((await vscode.commands.getCommands(true)).includes("lingr.toggle"));
    } finally {
      // Once git works again, git features come back.
      await until(async () => {
        await writeFile(headFile, head);
        await sleep(300);
        return lingr.shown(uri)?.note === undefined;
      }, 30_000);
    }
    await until(() => Promise.resolve(lingr.shown(uri)?.incoming.join() === "1,2"));
  });
});
