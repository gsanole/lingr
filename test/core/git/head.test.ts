import { execFile } from "node:child_process";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, test } from "vitest";
import { gitDirs, headFromFiles, readHead } from "../../../src/core/git/head";
import { gitRunner, type Git } from "../../../src/core/git/runner";
import { fixture, type FixtureRepo } from "../../helpers/fixture";

// After a commit, every visible file is worked out again, and each git process on that path
// costs about 90 ms on Windows. HEAD is read from git's own files when they are plain ones,
// and from `git rev-parse` otherwise, so the highlight goes within budget (AC-1.2, P-2).

const run = promisify(execFile);
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

async function repoWith(options: Parameters<typeof fixture>[0] = {}): Promise<FixtureRepo> {
  const repo = await fixture(options).commit("a.txt", "a\n").commit("a.txt", "a\nb\n").build();
  cleanups.push(repo.cleanup);
  return repo;
}

const gitIn = (dir: string): Git => gitRunner({ gitPath: "git", cwd: dir });
const revParse = async (dir: string): Promise<string> =>
  (await run("git", ["rev-parse", "--verify", "HEAD"], { cwd: dir })).stdout.trim();

/** A git runner that fails the test if it is ever run. */
const noGit: Git = (args) => Promise.reject(new Error(`git ${args.join(" ")} was run`));

describe("AC-1.2 Reading HEAD", () => {
  test("AC-1.2: HEAD on a branch is read from git's files, with no git process", async () => {
    const repo = await repoWith();
    const dirs = await gitDirs(gitIn(repo.dir), repo.dir);

    expect(await readHead(noGit, dirs)).toBe(await revParse(repo.dir));
  });

  test("AC-1.2: a detached HEAD and a SHA-256 repository are read from git's files too", async () => {
    const repo = await repoWith({ objectFormat: "sha256" });
    const first = (await run("git", ["rev-parse", "HEAD~1"], { cwd: repo.dir })).stdout.trim();
    await run("git", ["checkout", "--quiet", "--detach", first], { cwd: repo.dir });
    const dirs = await gitDirs(gitIn(repo.dir), repo.dir);

    expect(first).toHaveLength(64);
    expect(await readHead(noGit, dirs)).toBe(first);
  });

  test("AC-1.2: in a linked worktree, HEAD is its own and its branch is read from the shared refs", async () => {
    const repo = await repoWith();
    const parent = await realpath(await mkdtemp(join(tmpdir(), "lingr-worktree-")));
    cleanups.push(() => rm(parent, { recursive: true, force: true }));
    const tree = join(parent, "tree");
    await run("git", ["worktree", "add", "--quiet", "-b", "side", tree, "HEAD~1"], {
      cwd: repo.dir,
    });
    const dirs = await gitDirs(gitIn(tree), tree);

    expect(dirs.gitDir).not.toBe(dirs.commonDir);
    expect(await readHead(noGit, dirs)).toBe(await revParse(tree));
    expect(await readHead(noGit, dirs)).not.toBe(await revParse(repo.dir));
  });

  test("AC-1.2: a branch kept only in packed-refs falls back to git rev-parse", async () => {
    const repo = await repoWith();
    await run("git", ["pack-refs", "--all"], { cwd: repo.dir });
    const dirs = await gitDirs(gitIn(repo.dir), repo.dir);

    expect(await headFromFiles(dirs)).toBeUndefined();
    expect(await readHead(gitIn(repo.dir), dirs)).toBe(await revParse(repo.dir));
  });

  test("AC-1.2: a HEAD that is not a plain hash or branch is never read from the files", async () => {
    const repo = await repoWith();
    const dirs = await gitDirs(gitIn(repo.dir), repo.dir);
    const head = join(dirs.gitDir, "HEAD");
    const hash = await revParse(repo.dir);
    await writeFile(join(dirs.gitDir, "escape"), `${hash}\n`);

    for (const text of [
      "not a ref\n",
      "ref: refs/heads/../../escape\n",
      "ref: refs/heads/missing\n",
      "ref: refs/tags/v1\n",
      `${hash.slice(0, 39)}\n`,
    ]) {
      await writeFile(head, text);
      expect(await headFromFiles(dirs), text).toBeUndefined();
    }
    await rm(head);
    expect(await headFromFiles(dirs)).toBeUndefined();
  });

  test("AC-1.2: a branch with no commits yet has no HEAD commit", async () => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), "lingr-unborn-")));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));
    await run("git", ["init", "--quiet", dir]);
    const dirs = await gitDirs(gitIn(dir), dir);

    expect(await headFromFiles(dirs)).toBeUndefined();
    await expect(readHead(gitIn(dir), dirs)).rejects.toThrow();
  });

  test("AC-1.2: without git's folders, HEAD comes from git rev-parse", async () => {
    const repo = await repoWith();

    expect(await readHead(gitIn(repo.dir))).toBe(await revParse(repo.dir));
  });
});
