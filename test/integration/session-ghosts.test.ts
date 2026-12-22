import * as assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileGhosts } from "../../src/core/ghosts/file";
import { CommitReader } from "../../src/core/git/reader";
import { gitRunner } from "../../src/core/git/runner";
import type { Ghost } from "../../src/core/model";
import { SnapshotStore } from "../../src/core/snapshots/store";
import { rename, rm, writeFile } from "node:fs/promises";
import {
  activateLingr,
  closeAll,
  commit,
  folderRoot,
  inFolder,
  inWorkspace,
  lenses,
  open,
  openFile,
  resetSettings,
  setSetting,
  setTextAndSave,
  sleep,
  untilLenses,
  untilSnapshot,
  until,
  untilWatcherLive,
  workspaceRoot,
} from "./workspace";
import type { LingrApi } from "../../src/vscode/extension";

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
  let lingr: LingrApi;
  suiteSetup(async () => {
    lingr = await activateLingr();
  });
  teardown(closeAll);

  test("AC-4.4: a file renamed and not yet committed keeps its commit ghosts and removed lines", async () => {
    const git = (...args: string[]) => run("git", args, { cwd: workspaceRoot() });
    await writeFile(inWorkspace("rename/p.py"), "r1\nr3\nr4\nr5\n");
    await writeFile(inWorkspace("rename/s.py"), "s1\ns3\ns4\n");
    await commit(["rename/p.py", "rename/s.py"], "Drop r2 and s2");
    try {
      // With git mv, and with a plain move as an agent or the editor makes it.
      await git("mv", "rename/p.py", "rename/q.py");
      await writeFile(inWorkspace("rename/q.py"), "r1\nr3\nr5\n");
      await rename(inWorkspace("rename/s.py"), inWorkspace("rename/t.py"));
      await writeFile(inWorkspace("rename/t.py"), "s1\ns4\n");

      for (const [path, ghost, removed] of [
        ["rename/q.py", "r2", "r4"],
        ["rename/t.py", "s2", "s3"],
      ] as const) {
        const uri = (await open(path)).document.uri;
        const marks = () => lingr.shown(uri)?.marks.map((mark) => `${mark.state} ${mark.text}`);
        // Lingr may see the commit a moment after the file opens: wait for what it settles on.
        await until(() =>
          Promise.resolve(marks()?.sort().join() === `ghost ${ghost},removing ${removed}`),
        ).catch(() => assert.fail(`${path}: ${JSON.stringify(marks())}`));
        assert.deepEqual(lingr.shown(uri)?.incoming, [], path);
      }
    } finally {
      await closeAll();
      await git("reset", "-q", "--", "rename");
      await rm(inWorkspace("rename/q.py"), { force: true });
      await rm(inWorkspace("rename/t.py"), { force: true });
      await git("checkout", "-q", "--", "rename");
    }
  });

  test("AC-3.2: a session ghost goes away by itself once it is older than the look-back", async () => {
    // The line was removed 58 s ago and the look-back is 1 minute: the ghost has 2 s left.
    const now = Date.now();
    const store = new SnapshotStore(folderRoot("plain"));
    await store.write("expire.py", "e1\ne2\ne3\n", { time: now - 120_000, source: "you" });
    await store.write("expire.py", "e1\ne3\n", { time: now - 58_000, source: "you" });
    await setSetting("lingr", "sessionLookbackMinutes", 1);
    try {
      const editor = await openFile(inFolder("plain", "expire.py"));
      await untilLenses(editor.document.uri, [
        { line: 1, title: "⟲ 1 line removed · You · 1 min ago" },
      ]);

      await untilLenses(editor.document.uri, [], 8_000);
    } finally {
      await resetSettings();
    }
  });

  test("AC-3.1: lines that only belong to another branch are not ghosts after a branch switch", async () => {
    await untilWatcherLive();
    const git = (...args: string[]) => run("git", args, { cwd: workspaceRoot() });
    const original = (await git("rev-parse", "--abbrev-ref", "HEAD")).stdout.trim();
    const editor = await open("switch/a.py");
    try {
      await git("checkout", "-q", "-b", "lingr-switch");
      await writeFile(inWorkspace("switch/a.py"), "s1\ns2\nfeature\n");
      await commit(["switch/a.py"], "Feature line");
      await sleep(1_000);

      // Back and forth: git rewrites the file each time.
      await git("checkout", "-q", original);
      await sleep(1_500);
      assert.deepEqual(await lenses(editor.document.uri), []);
      await git("checkout", "-q", "lingr-switch");
      await sleep(1_500);
      assert.deepEqual(await lenses(editor.document.uri), []);
    } finally {
      await git("checkout", "-q", original);
      await git("branch", "-q", "-D", "lingr-switch");
    }
    await untilLenses(editor.document.uri, []);
  });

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
