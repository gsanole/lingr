import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { fileGhosts } from "../../../src/core/ghosts/file";
import { CommitReader } from "../../../src/core/git/reader";
import { gitRunner } from "../../../src/core/git/runner";
import { SnapshotStore } from "../../../src/core/snapshots/store";
import { fixture, type FixtureRepo } from "../../helpers/fixture";

const MINUTE = 60_000;
const NOW = Date.UTC(2026, 11, 19, 12);

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

async function repo(builder = fixture()): Promise<FixtureRepo> {
  const built = await builder.build();
  cleanups.push(built.cleanup);
  return built;
}

const options = { now: NOW, sessionLookbackMinutes: 60, commitLookback: 2 };

describe("FR-3, FR-4 Ghosts of one file", () => {
  test("AC-3.1: a line removed between saves within the look-back is a session ghost", async () => {
    const { dir } = await repo(fixture().commit("a.py", "keep\nold\nend\n"));
    const store = new SnapshotStore(dir);
    const head = () => Promise.resolve("keep\nold\nend\n");
    await store.write("a.py", "keep\nend\n", {
      time: NOW - MINUTE,
      source: "external",
      baseline: head,
    });
    const git = gitRunner({ gitPath: "git", cwd: dir });

    const ghosts = await fileGhosts({
      ...options,
      store,
      commits: { git, reader: new CommitReader(git) },
      path: "a.py",
      current: "keep\nend\n",
    });

    expect(ghosts).toEqual([
      {
        text: "old",
        anchor: 0,
        removedAt: NOW - MINUTE,
        attribution: { kind: "session", source: "external" },
      },
    ]);
  });

  test("AC-3.2: ghosts are placed the same when snapshots older than the look-back are not read", async () => {
    const root = await mkdtemp(join(tmpdir(), "lingr-ghosts-"));
    cleanups.push(() => rm(root, { recursive: true, force: true }));
    const store = new SnapshotStore(root);
    const saves: [string, number][] = [
      ["top\nA\nB\nmid\nC\nend\n", 200],
      ["top\nB\nmid\nC\nend\nnew\n", 120],
      ["top\nmid\nC\nend\nnew\n", 90],
      ["top\nmid\nend\nnew\n", 30],
    ];
    for (const [text, minutesAgo] of saves) {
      await store.write("a.py", text, { time: NOW - minutesAgo * MINUTE, source: "you" });
    }
    const current = "top\nmid\nadded\nend\nnew\n";

    const ghosts = await fileGhosts({ ...options, store, path: "a.py", current });
    const everything = await fileGhosts({
      ...options,
      store: { history: (path) => store.history(path) },
      path: "a.py",
      current,
    });

    expect(ghosts).toEqual(everything);
    expect(ghosts.map((g) => [g.text, g.anchor])).toEqual([["C", 1]]);
  });

  test("AC-3.1: a branch switch just before the look-back still starts the history again", async () => {
    const root = await mkdtemp(join(tmpdir(), "lingr-ghosts-"));
    cleanups.push(() => rm(root, { recursive: true, force: true }));
    const store = new SnapshotStore(root);
    await store.write("a.py", "a\nother\nb\n", { time: NOW - 120 * MINUTE, source: "you" });
    await store.write("a.py", "a\nb\nc\n", { time: NOW - 70 * MINUTE, source: "baseline" });
    await store.write("a.py", "a\nc\n", { time: NOW - 10 * MINUTE, source: "you" });

    const ghosts = await fileGhosts({ ...options, store, path: "a.py", current: "a\nc\n" });

    expect(ghosts.map((g) => [g.text, g.anchor, g.removedAt])).toEqual([
      ["b", 0, NOW - 10 * MINUTE],
    ]);
  });

  test("AC-7.2: a session ghost keeps the source of the save that removed it", async () => {
    const root = await mkdtemp(join(tmpdir(), "lingr-ghosts-"));
    cleanups.push(() => rm(root, { recursive: true, force: true }));
    const store = new SnapshotStore(root);
    await store.write("a.py", "a\nb\nc\nd\n", { time: NOW - 3 * MINUTE, source: "external" });
    await store.write("a.py", "a\nc\nd\n", { time: NOW - 2 * MINUTE, source: "you" });
    await store.write("a.py", "a\nd\n", { time: NOW - MINUTE, source: "external" });

    const ghosts = await fileGhosts({ ...options, store, path: "a.py", current: "a\nd\n" });

    expect(ghosts.map(({ text, attribution }) => [text, attribution])).toEqual([
      ["c", { kind: "session", source: "external" }],
      ["b", { kind: "session", source: "you" }],
    ]);
  });

  test("AC-3.2: a session removal older than the look-back is not shown", async () => {
    const root = await mkdtemp(join(tmpdir(), "lingr-ghosts-"));
    cleanups.push(() => rm(root, { recursive: true, force: true }));
    const store = new SnapshotStore(root);
    await store.write("a.py", "a\nb\n", { time: NOW - 61 * MINUTE, source: "you" });
    await store.write("a.py", "a\n", { time: NOW - 61 * MINUTE, source: "you" });

    expect(await fileGhosts({ ...options, store, path: "a.py", current: "a\n" })).toEqual([]);
  });

  test("AC-3.4: a removal both saved and committed shows only the commit ghost", async () => {
    const { dir } = await repo(
      fixture()
        .commit("a.py", "x\ny\nz\n", { author: "Dana" })
        .commit("a.py", "x\nz\n", { author: "Dana", message: "Drop y" }),
    );
    const store = new SnapshotStore(dir);
    await store.write("a.py", "x\ny\nz\n", { time: NOW - 2 * MINUTE, source: "you" });
    await store.write("a.py", "x\nz\n", { time: NOW - MINUTE, source: "you" });
    const git = gitRunner({ gitPath: "git", cwd: dir });

    const ghosts = await fileGhosts({
      ...options,
      store,
      commits: { git, reader: new CommitReader(git) },
      path: "a.py",
      current: "x\nz\n",
    });

    expect(ghosts).toHaveLength(1);
    expect(ghosts[0]).toMatchObject({
      text: "y",
      anchor: 0,
      attribution: { kind: "commit", age: 1 },
    });
  });

  test("AC-3.1: lines that vanish when git checks out another commit are not session ghosts", async () => {
    // A branch switch is stored as a new baseline: the file's history starts again there.
    const dir = await mkdtemp(join(tmpdir(), "lingr-switch-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));
    const store = new SnapshotStore(dir);
    const write = (text: string, source: "you" | "external" | "baseline", minutesAgo: number) =>
      store.write("a.py", text, { time: NOW - minutesAgo * MINUTE, source });
    await write("one\ntwo\nmain\n", "baseline", 9);
    await write("one\nmain\n", "you", 8);
    await write("one\nfeature\n", "baseline", 7);
    await write("one\n", "external", 6);

    const ghosts = await fileGhosts({ ...options, store, path: "a.py", current: "one\n" });

    // "two" was removed before the switch, "main" by the switch: neither shows.
    expect(ghosts.map((ghost) => [ghost.text, ghost.attribution])).toEqual([
      ["feature", { kind: "session", source: "external" }],
    ]);
  });

  test("AC-3.1: after a branch switch, lines removed on the new branch are session ghosts", async () => {
    const dir = await mkdtemp(join(tmpdir(), "lingr-switch-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));
    const store = new SnapshotStore(dir);
    await store.write("a.py", "one\nmain\n", { time: NOW - 9 * MINUTE, source: "baseline" });
    await store.write("a.py", "one\nf1\nf2\n", { time: NOW - 5 * MINUTE, source: "baseline" });
    await store.write("a.py", "one\nf2\n", { time: NOW - 2 * MINUTE, source: "you" });

    const ghosts = await fileGhosts({ ...options, store, path: "a.py", current: "one\nf2\n" });

    expect(ghosts.map((ghost) => [ghost.text, ghost.anchor, ghost.attribution])).toEqual([
      ["f1", 0, { kind: "session", source: "you" }],
    ]);
  });

  test("P-2: only snapshots that can still show a ghost are read", async () => {
    const asked: unknown[] = [];
    const store = {
      history: (path: string, options?: { since?: number }) => {
        asked.push([path, options]);
        return Promise.resolve([]);
      },
    };

    await fileGhosts({ ...options, store, path: "a.py", current: "x\n" });

    expect(asked).toEqual([["a.py", { since: NOW - 60 * MINUTE }]]);
  });

  test("AC-3.1: outside a git repository, or before the first commit, only session ghosts show", async () => {
    const { dir } = await repo(fixture().write("a.py", "a\n"));
    const store = new SnapshotStore(dir);
    await store.write("a.py", "a\nb\n", { time: NOW - 2 * MINUTE, source: "you" });
    await store.write("a.py", "a\n", { time: NOW - MINUTE, source: "you" });
    const git = gitRunner({ gitPath: "git", cwd: dir });
    const request = { ...options, store, path: "a.py", current: "a\n" };

    for (const commits of [undefined, { git, reader: new CommitReader(git) }]) {
      const ghosts = await fileGhosts({ ...request, commits });
      expect(ghosts.map((ghost) => ghost.text)).toEqual(["b"]);
    }
  });
});

describe("P-4 Ghosts of one file: git reads", () => {
  test("P-4: with HEAD known from a cache, a save with nothing new to read runs no git", async () => {
    const { dir } = await repo(
      fixture().commit("a.py", "x\ny\nz\n").commit("a.py", "x\nz\n", { message: "Drop y" }),
    );
    const store = new SnapshotStore(dir);
    const real = gitRunner({ gitPath: "git", cwd: dir });
    const calls: string[][] = [];
    const git = (args: readonly string[]) => {
      calls.push([...args]);
      return real(args);
    };
    const head = (await real(["rev-parse", "HEAD"])).trim();
    const commits = { git, reader: new CommitReader(git), head: () => Promise.resolve(head) };
    const request = { ...options, store, commits, path: "a.py", current: "x\nz\n" };

    const first = await fileGhosts(request);
    const readsForFirst = calls.length;
    const second = await fileGhosts(request);

    expect(first.map((ghost) => ghost.text)).toEqual(["y"]);
    expect(second).toEqual(first);
    expect(calls.some((args) => args[0] === "rev-parse")).toBe(false);
    expect(calls).toHaveLength(readsForFirst);
  });

  test("AC-1.2: git is asked for commit ghosts while the session history is still being read", async () => {
    const { dir } = await repo(
      fixture().commit("a.py", "x\ny\nz\n").commit("a.py", "x\nz\n", { message: "Drop y" }),
    );
    const real = gitRunner({ gitPath: "git", cwd: dir });
    // The history is only read once git has been asked for the file's commits: reading them
    // one after the other would never finish.
    let asked: () => void = () => undefined;
    const gitAsked = new Promise<void>((resolve) => {
      asked = resolve;
    });
    const git = (args: readonly string[]) => {
      if (args[0] === "log") asked();
      return real(args);
    };
    const store = {
      history: async () => {
        await gitAsked;
        return [];
      },
    };
    const commits = { git, reader: new CommitReader(git) };

    const ghosts = await fileGhosts({
      ...options,
      store,
      commits,
      path: "a.py",
      current: "x\nz\n",
    });

    expect(ghosts.map((ghost) => ghost.text)).toEqual(["y"]);
  });

  test("P-4: a cache that knows there is no HEAD yet means no commit ghosts", async () => {
    const { dir } = await repo(fixture().write("a.py", "a\n"));
    const git = gitRunner({ gitPath: "git", cwd: dir });
    const commits = { git, reader: new CommitReader(git), head: () => Promise.resolve(undefined) };

    const ghosts = await fileGhosts({
      ...options,
      store: new SnapshotStore(dir),
      commits,
      path: "a.py",
      current: "a\n",
    });

    expect(ghosts).toEqual([]);
  });
});
