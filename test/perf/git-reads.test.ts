import { afterEach, describe, expect, test } from "vitest";
import { readHead } from "../../src/core/git/head";
import { CommitReader } from "../../src/core/git/reader";
import { gitRunner, type Git } from "../../src/core/git/runner";
import { fixture, type FixtureBuilder, type FixtureRepo } from "../helpers/fixture";

// T-4 counting tests. A commit is "read" when git show fetches its content; git log only
// lists hashes and paths, and is counted separately.

const repos: FixtureRepo[] = [];
afterEach(async () => {
  await Promise.all(repos.splice(0).map((r) => r.cleanup()));
});

async function build(builder: FixtureBuilder): Promise<FixtureRepo> {
  const repo = await builder.build();
  repos.push(repo);
  return repo;
}

/** A git runner that records every call, and how often each commit's content is read. */
function counting(git: Git) {
  const calls: string[][] = [];
  const reads = new Map<string, number>();
  const wrapped: Git = async (args) => {
    calls.push([...args]);
    if (args[0] === "show") {
      const hash = args[args.indexOf("--") - 1] ?? "";
      reads.set(hash, (reads.get(hash) ?? 0) + 1);
    }
    return git(args);
  };
  return { git: wrapped, calls, reads };
}

/** A repository where `file` is touched by `count` commits, each removing one line. */
async function history(count: number): Promise<FixtureRepo> {
  let builder = fixture();
  const all = Array.from({ length: count + 2 }, (_, i) => `line ${String(i)}`);
  for (let i = 0; i < count; i++) {
    builder = builder
      .commit("file.txt", all.slice(i).join("\n") + "\n")
      .commit("other.txt", `${String(i)}\n`);
  }
  return build(builder);
}

describe("P-4, P-5 Git reads", () => {
  test("P-4: each commit's history is read once and cached, never re-read on save", async () => {
    const repo = await history(5);
    const real = gitRunner({ gitPath: "git", cwd: repo.dir });
    const head = await readHead(real);
    const { git, calls, reads } = counting(real);
    const reader = new CommitReader(git);

    await reader.recentChanges("file.txt", head, 2);
    expect([...reads.values()]).toEqual([1, 1]);

    // A save with HEAD unchanged: everything comes from the cache, git is not run at all.
    const before = calls.length;
    await reader.recentChanges("file.txt", head, 2);
    await reader.recentChanges("file.txt", head, 1);
    expect(calls.length).toBe(before);

    // A larger look-back reads only the commit not read yet.
    await reader.recentChanges("file.txt", head, 3);
    expect([...reads.values()]).toEqual([1, 1, 1]);

    // Back to a smaller look-back: still no git calls.
    const after = calls.length;
    await reader.recentChanges("file.txt", head, 2);
    expect(calls.length).toBe(after);
  });

  test("P-4: a new commit is read once; older commits are not read again", async () => {
    const repo = await build(
      fixture().commit("a.txt", "a\nL\nb\n").commit("a.txt", "a\nb\n").write("a.txt", "a\n"),
    );
    const real = gitRunner({ gitPath: "git", cwd: repo.dir });
    const { git, reads } = counting(real);
    const reader = new CommitReader(git);
    await reader.recentChanges("a.txt", await readHead(real), 2);
    // Commit the working-tree change with an explicit identity: the fixture repository has
    // no user configured.
    await real([
      "-c",
      "user.name=Lingr Test",
      "-c",
      "user.email=lingr-test@example.com",
      "commit",
      "--quiet",
      "--no-verify",
      "-am",
      "Drop b",
    ]);
    await reader.recentChanges("a.txt", await readHead(real), 2);
    expect([...reads.values()]).toEqual([1, 1, 1]);
  });

  test("P-4: a failed read is not cached, so the next request reads the commit again", async () => {
    const repo = await history(2);
    const real = gitRunner({ gitPath: "git", cwd: repo.dir });
    const head = await readHead(real);
    let failNext = true;
    const { git, reads } = counting(async (args) => {
      if (args[0] === "show" && failNext) {
        failNext = false;
        throw new Error("git failed");
      }
      return real(args);
    });
    const reader = new CommitReader(git);
    await expect(reader.recentChanges("file.txt", head, 1)).rejects.toThrow("git failed");
    expect(await reader.recentChanges("file.txt", head, 1)).toHaveLength(1);
    expect([...reads.values()]).toEqual([2]);
  });

  test("P-5: only the commits needed for the current look-back are read", async () => {
    const repo = await history(6);
    const real = gitRunner({ gitPath: "git", cwd: repo.dir });
    const head = await readHead(real);
    for (const lookback of [0, 1, 2, 4]) {
      const { git, calls, reads } = counting(real);
      const changes = await new CommitReader(git).recentChanges("file.txt", head, lookback);
      expect(changes).toHaveLength(lookback);
      expect(reads.size).toBe(lookback);
      // The listing asks git for exactly the look-back's number of commits.
      const logs = calls.filter((c) => c[0] === "log");
      expect(logs).toHaveLength(lookback === 0 ? 0 : 1);
      for (const log of logs) expect(log).toContain(`-n${String(lookback)}`);
    }
  });
});
