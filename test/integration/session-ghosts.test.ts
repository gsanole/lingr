import * as assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileGhosts } from "../../src/core/ghosts/file";
import { CommitReader } from "../../src/core/git/reader";
import { gitRunner } from "../../src/core/git/runner";
import type { Ghost } from "../../src/core/model";
import { SnapshotStore } from "../../src/core/snapshots/store";
import {
  activateLingr,
  closeAll,
  open,
  setTextAndSave,
  untilSnapshot,
  workspaceRoot,
} from "./workspace";

const run = promisify(execFile);
const MINUTE = 60_000;

/** The file's ghosts as Lingr builds them, with the default look-backs (60 minutes, 2 commits). */
async function ghostsOf(path: string, current: string, now = Date.now()): Promise<Ghost[]> {
  const root = workspaceRoot();
  const git = gitRunner({ gitPath: "git", cwd: root });
  return fileGhosts({
    store: new SnapshotStore(root),
    commits: { git, reader: new CommitReader(git) },
    path,
    current,
    now,
    sessionLookbackMinutes: 60,
    commitLookback: 2,
  });
}

suite("FR-3 Session ghosts, end to end", () => {
  suiteSetup(activateLingr);
  teardown(closeAll);

  test("AC-3.1: a line removed between two saves is a session ghost", async () => {
    const editor = await open("session/removed.py");
    await setTextAndSave(editor, "a\nc\n");
    await untilSnapshot("session/removed.py", "a\nc\n", "you");

    const ghosts = await ghostsOf("session/removed.py", editor.document.getText());

    assert.deepEqual(
      ghosts.map(({ text, anchor, attribution }) => ({ text, anchor, attribution })),
      [{ text: "b", anchor: 0, attribution: { kind: "session", source: "you" } }],
    );
  });

  test("AC-3.2: a session ghost whose removing snapshot is older than the look-back is not shown", async () => {
    const editor = await open("session/old.py");
    await setTextAndSave(editor, "p\nr\n");
    await untilSnapshot("session/old.py", "p\nr\n", "you");

    const current = editor.document.getText();
    assert.equal((await ghostsOf("session/old.py", current)).length, 1);
    assert.deepEqual(await ghostsOf("session/old.py", current, Date.now() + 61 * MINUTE), []);
  });

  test("AC-3.3: a line removed and then restored at the same place leaves no ghost", async () => {
    const editor = await open("session/restored.py");
    await setTextAndSave(editor, "a\nc\n");
    await untilSnapshot("session/restored.py", "a\nc\n", "you");
    await setTextAndSave(editor, "a\nb\nc\n");
    await untilSnapshot("session/restored.py", "a\nb\nc\n", "you");

    assert.deepEqual(await ghostsOf("session/restored.py", editor.document.getText()), []);
  });

  test("AC-3.4: a removal both saved and committed shows only the commit ghost", async () => {
    const editor = await open("session/committed.py");
    await setTextAndSave(editor, "x\nz\n");
    await untilSnapshot("session/committed.py", "x\nz\n", "you");
    const identity = ["-c", "user.name=Dana", "-c", "user.email=dana@example.com"];
    await run("git", [...identity, "commit", "-q", "-m", "Drop y", "--", "session/committed.py"], {
      cwd: workspaceRoot(),
    });

    const ghosts = await ghostsOf("session/committed.py", editor.document.getText());

    assert.deepEqual(
      ghosts.map(({ text, attribution }) => ({ text, kind: attribution.kind })),
      [{ text: "y", kind: "commit" }],
    );
  });
});
