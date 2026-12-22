import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, test } from "vitest";
import {
  CommitReader,
  headVersion,
  insideGitRepository,
  readCommitGhosts,
  type CommitChange,
} from "../../../src/core/git/reader";
import { readHead } from "../../../src/core/git/head";
import { gitRunner } from "../../../src/core/git/runner";
import type { Ghost } from "../../../src/core/model";
import { fixture, type FixtureBuilder, type FixtureRepo } from "../../helpers/fixture";

const repos: FixtureRepo[] = [];
afterEach(async () => {
  await Promise.all(repos.splice(0).map((r) => r.cleanup()));
});

const lines = (...l: string[]) => l.map((x) => `${x}\n`).join("");

async function build(builder: FixtureBuilder): Promise<FixtureRepo> {
  const repo = await builder.build();
  repos.push(repo);
  return repo;
}

/** Commit ghosts for `path` in the repository's working tree. */
async function ghostsIn(repo: FixtureRepo, path: string, lookback: number): Promise<Ghost[]> {
  const git = gitRunner({ gitPath: "git", cwd: repo.dir });
  const current = await readFile(join(repo.dir, path), "utf8");
  return readCommitGhosts(new CommitReader(git), {
    path,
    head: await readHead(git),
    current,
    lookback,
  });
}

const label = (g: Ghost) =>
  g.attribution.kind === "commit"
    ? `${g.text}@${String(g.anchor)}-${String(g.attribution.age)}`
    : "not a commit ghost";

describe("FR-4 Commit ghosts", () => {
  test("AC-4.1: with a look-back of 2, a line removed in the latest commit touching the file is a ghost labeled -1", async () => {
    const repo = await build(
      fixture()
        .commit("payments.py", lines("a", "L", "b"))
        .commit("other.txt", "x\n")
        .commit("payments.py", lines("a", "b"), { author: "Dana", message: "Drop L\n\nBody" })
        .commit("other.txt", "y\n"),
    );
    const ghosts = await ghostsIn(repo, "payments.py", 2);
    expect(ghosts.map(label)).toEqual(["L@0-1"]);
    const attribution = ghosts[0]?.attribution;
    expect(attribution?.kind === "commit" && attribution.commit).toMatchObject({
      author: "Dana",
      date: Date.UTC(2026, 0, 1, 2),
      message: "Drop L\n\nBody",
    });
    expect(ghosts[0]?.removedAt).toBe(Date.UTC(2026, 0, 1, 2));
  });

  test("AC-4.1: ghosts are placed in the working-tree text, including uncommitted edits", async () => {
    const repo = await build(
      fixture()
        .commit("a.txt", lines("a", "L", "b"))
        .commit("a.txt", lines("a", "b"))
        .write("a.txt", lines("new", "a", "b")),
    );
    expect((await ghostsIn(repo, "a.txt", 2)).map(label)).toEqual(["L@1-1"]);
  });

  test("AC-4.2: a line removed 3 commits back is hidden at look-back 2 and shown as -3 at look-back 3", async () => {
    const repo = await build(
      fixture()
        .commit("a.txt", lines("a", "L", "b", "M", "c", "N"))
        .commit("a.txt", lines("a", "b", "M", "c", "N"))
        .commit("other.txt", "x\n")
        .commit("a.txt", lines("a", "b", "c", "N"))
        .commit("a.txt", lines("a", "b", "c")),
    );
    expect((await ghostsIn(repo, "a.txt", 2)).map(label)).toEqual(["M@1-2", "N@2-1"]);
    expect((await ghostsIn(repo, "a.txt", 3)).map(label)).toEqual(["L@0-3", "M@1-2", "N@2-1"]);
    // More look-back than history: the first commit only created the file.
    expect((await ghostsIn(repo, "a.txt", 10)).map(label)).toEqual(["L@0-3", "M@1-2", "N@2-1"]);
  });

  test("AC-4.3: a look-back of 0 shows no commit ghosts", async () => {
    const repo = await build(
      fixture()
        .commit("a.txt", lines("a", "L", "b"))
        .commit("a.txt", lines("a", "b")),
    );
    expect(await ghostsIn(repo, "a.txt", 0)).toEqual([]);
    expect((await ghostsIn(repo, "a.txt", 1)).map(label)).toEqual(["L@0-1"]);
  });

  test("AC-4.4: ghosts from before a rename within the look-back are still shown", async () => {
    const repo = await build(
      fixture()
        .commit("a.py", lines("a", "L", "b", "M", "c", "d", "e"))
        .commit("a.py", lines("a", "b", "M", "c", "d", "e"))
        .rename("a.py", "b.py")
        .commit("b.py", lines("a", "b", "c", "d", "e")),
    );
    // The rename itself counts as a commit touching the file (age 2).
    expect((await ghostsIn(repo, "b.py", 3)).map(label)).toEqual(["L@0-3", "M@1-1"]);
    expect((await ghostsIn(repo, "b.py", 2)).map(label)).toEqual(["M@1-1"]);
  });

  test("AC-4.4: a rename that also edits the file keeps older ghosts and adds its own", async () => {
    const repo = await build(
      fixture()
        .commit("src/a.py", lines("a", "L", "b", "c", "d", "e", "f"))
        .commit("src/a.py", lines("a", "b", "c", "d", "e", "f"))
        .rename("src/a.py", "lib/b.py", { content: lines("a", "b", "c", "d", "e") }),
    );
    expect((await ghostsIn(repo, "lib/b.py", 2)).map(label)).toEqual(["L@0-2", "f@4-1"]);
  });

  test("AC-4.4: a new file like one that still exists is not followed into the other file", async () => {
    // git log --follow lists a new file as a copy of a similar file, and goes on through that
    // file's history. Only a rename is followed: the copy starts the new file's history.
    const repo = await build(
      fixture()
        .commit("a.py", lines("one", "two", "three", "four", "five"))
        .commit("a.py", lines("one", "two", "three", "four"))
        .commit("b.py", lines("one", "two", "three"))
        .commit("b.py", lines("one", "three")),
    );
    expect((await ghostsIn(repo, "b.py", 4)).map(label)).toEqual(["two@0-1"]);
    // An exact copy, with no content change, starts the history too.
    const exact = await build(
      fixture()
        .commit("a.py", lines("one", "two", "gone"))
        .commit("a.py", lines("one", "two"))
        .commit("b.py", lines("one", "two")),
    );
    expect(await ghostsIn(exact, "b.py", 3)).toEqual([]);
  });
  test("AC-4.1: lines holding git's separators and a message that looks like a diff are read as text", async () => {
    const odd = "x\x1ey";
    const repo = await build(
      fixture()
        .commit("a.py", lines("a", odd, "b", "index 1234567..89abcde"))
        .commit("a.py", lines("a", "b"), {
          message: "Drop\n\nindex 0000000..1111111\n:100644 100644 abc def M",
        }),
    );
    const ghosts = await ghostsIn(repo, "a.py", 2);
    expect(ghosts.map(label)).toEqual([`${odd}@0-1`, "index 1234567..89abcde@1-1"]);
    const attribution = ghosts[0]?.attribution;
    expect(attribution?.kind === "commit" && attribution.commit.message).toBe(
      "Drop\n\nindex 0000000..1111111\n:100644 100644 abc def M",
    );
  });

  test("AC-4.1: a change between two listed commits, such as from a merge, is not credited to the later one", async () => {
    const commit = (n: number) => ({
      hash: String(n).repeat(40),
      shortHash: String(n).repeat(7),
      author: "Dana",
      date: Date.UTC(2026, 0, 1, n),
      message: `commit ${String(n)}`,
    });
    // Commit 1 removes L. Something not listed (a merge) then removes Y. Commit 2 removes b.
    const changes: CommitChange[] = [
      { commit: commit(1), before: ["a", "L", "b", "Y"], after: ["a", "b", "Y"] },
      { commit: commit(2), before: ["a", "b"], after: ["a"] },
    ];
    const reader = { recentChanges: () => Promise.resolve(changes) };
    const ghosts = await readCommitGhosts(reader, {
      path: "a.txt",
      head: "h",
      current: "a\n",
      lookback: 2,
    });
    expect(ghosts.map(label)).toEqual(["b@0-1", "L@0-2"]);
  });

  test("AC-4.5: a SHA-256 repository gives the same ghosts, attribution and short hashes as SHA-1", async () => {
    const history = (objectFormat: "sha1" | "sha256") =>
      fixture({ objectFormat })
        .commit("a.txt", lines("a", "L", "b", "M", "c", "d", "e"))
        .commit("a.txt", lines("a", "b", "M", "c", "d", "e"), { author: "Dana" })
        .rename("a.txt", "b.txt")
        .commit("b.txt", lines("a", "b", "c", "d", "e"), { message: "Drop M" });
    const [sha1, sha256] = await Promise.all([build(history("sha1")), build(history("sha256"))]);
    const [old, next] = await Promise.all([
      ghostsIn(sha1, "b.txt", 3),
      ghostsIn(sha256, "b.txt", 3),
    ]);
    const commitOf = (g: Ghost) =>
      g.attribution.kind === "commit" ? g.attribution.commit : undefined;
    // Same ghosts and attribution apart from the hashes themselves.
    const withoutHashes = (gs: Ghost[]) =>
      gs.map((g) => ({ ...g, attribution: { ...g.attribution, commit: undefined } }));
    expect(withoutHashes(next)).toEqual(withoutHashes(old));
    expect(next.map(label)).toEqual(["L@0-3", "M@1-1"]);
    for (const [ghosts, repo, length] of [
      [old, sha1, 40],
      [next, sha256, 64],
    ] as const) {
      for (const g of ghosts) {
        const commit = commitOf(g);
        expect(commit?.hash).toHaveLength(length);
        expect(commit?.hash.startsWith(commit.shortHash)).toBe(true);
        // The short hash is git's own abbreviation for this repository.
        const git = gitRunner({ gitPath: "git", cwd: repo.dir });
        expect(commit?.shortHash).toBe(
          (await git(["rev-parse", "--short", commit?.hash ?? ""])).trim(),
        );
      }
    }
  });
});

describe("D-5 HEAD baseline", () => {
  test("AC-3.1: a file's HEAD version is its first snapshot's baseline", async () => {
    const repo = await build(
      fixture()
        .commit("src/a.py", "old\n")
        .commit("src/a.py", "head\n")
        .write("src/a.py", "working\n")
        .write("new.py", "untracked\n"),
    );
    const git = gitRunner({ gitPath: "git", cwd: repo.dir });

    expect(await headVersion(git, "src/a.py")).toBe("head\n");
    expect(await headVersion(git, "new.py")).toBeUndefined();
    expect(await headVersion(git, "../outside.py")).toBeUndefined();
  });

  test("AC-1.2: a file's version at a given commit is read from that commit, not from HEAD", async () => {
    const repo = await build(fixture().commit("a.py", "first\n").commit("a.py", "second\n"));
    const git = gitRunner({ gitPath: "git", cwd: repo.dir });
    const head = (await git(["rev-parse", "HEAD"])).trim();
    const parent = (await git(["rev-parse", "HEAD~1"])).trim();

    expect(await headVersion(git, "a.py", parent)).toBe("first\n");
    expect(await headVersion(git, "a.py", head)).toBe("second\n");
  });

  test("AC-3.1: a repository with no commit has no HEAD version", async () => {
    const repo = await build(fixture().write("a.py", "a\n"));

    expect(await headVersion(gitRunner({ gitPath: "git", cwd: repo.dir }), "a.py")).toBeUndefined();
  });

  test("AC-13.1: an empty or stray .git is not a repository, as git itself says", async () => {
    const outside = await realpath(await mkdtemp(join(tmpdir(), "lingr-nogit-")));
    try {
      await mkdir(join(outside, "empty", ".git"), { recursive: true });
      await mkdir(join(outside, "stray"), { recursive: true });
      await writeFile(join(outside, "stray", ".git"), "not a link to a repository\n");
      await mkdir(join(outside, "half", ".git", "refs"), { recursive: true });
      await writeFile(join(outside, "half", ".git", "HEAD"), "ref: refs/heads/main\n");

      expect(await insideGitRepository(join(outside, "empty"))).toBe(false);
      expect(await insideGitRepository(join(outside, "stray"))).toBe(false);
      expect(await insideGitRepository(join(outside, "half"))).toBe(false);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  test("AC-13.1: a linked worktree, whose .git is a file naming its repository, is a repository", async () => {
    const repo = await build(fixture().commit("a.py", "a\n"));
    const linked = join(await realpath(await mkdtemp(join(tmpdir(), "lingr-wt-"))), "wt");
    try {
      await promisify(execFile)("git", ["worktree", "add", "-q", linked], { cwd: repo.dir });

      expect(await insideGitRepository(linked)).toBe(true);
    } finally {
      await rm(dirname(linked), { recursive: true, force: true });
    }
  });

  test("S-2: a folder inside a git repository uses git's rules; one outside has none", async () => {
    const repo = await build(fixture().commit("sub/deep/a.py", "a\n"));
    const outside = await realpath(await mkdtemp(join(tmpdir(), "lingr-nogit-")));
    try {
      expect(await insideGitRepository(repo.dir)).toBe(true);
      expect(await insideGitRepository(join(repo.dir, "sub", "deep"))).toBe(true);
      expect(await insideGitRepository(outside)).toBe(false);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
});
