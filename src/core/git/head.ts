// The commit HEAD points at. After every change of git's state each visible file is worked
// out again, and a git process costs about 90 ms on Windows, so HEAD is read from git's own
// files when they are plain ones (AC-1.2, P-2). Anything else (packed refs, reftable, an
// unborn branch, a broken HEAD) is left to `git rev-parse`, which knows every case.
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { Git } from "./runner";

/** Where a repository keeps its state: HEAD in `gitDir`, branches in `commonDir`. */
export interface GitDirs {
  /** This working tree's git folder (its own HEAD). */
  gitDir: string;
  /** The folder shared by all working trees of the repository (branches). */
  commonDir: string;
}

/** A full object name: SHA-1 or SHA-256. */
const HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
/** HEAD on a branch; every part of the name must be a plain folder or file name. */
const BRANCH = /^ref: (refs\/heads\/\S+)$/;

/** The git folders of the working tree at `root`. */
export async function gitDirs(git: Git, root: string): Promise<GitDirs> {
  const out = await git(["rev-parse", "--absolute-git-dir", "--git-common-dir"]);
  const [gitDir = "", commonDir = gitDir] = out
    .split(/\r?\n/)
    .filter(Boolean)
    .map((dir) => resolve(root, dir));
  return { gitDir, commonDir };
}

const readTrimmed = (path: string): Promise<string | undefined> =>
  readFile(path, "utf8").then(
    (text) => text.trim(),
    () => undefined,
  );

/** HEAD's commit from git's files; undefined when they are not plain enough to read. */
export async function headFromFiles({ gitDir, commonDir }: GitDirs): Promise<string | undefined> {
  const head = await readTrimmed(join(gitDir, "HEAD"));
  if (head === undefined) return undefined;
  if (HASH.test(head)) return head;
  const ref = BRANCH.exec(head)?.[1];
  if (ref === undefined || ref.split("/").some((part) => part === "." || part === "..")) {
    return undefined;
  }
  const commit = await readTrimmed(join(commonDir, ref));
  return commit !== undefined && HASH.test(commit) ? commit : undefined;
}

/** The commit HEAD points at; from git's files when `dirs` are known and plain. */
export async function readHead(git: Git, dirs?: GitDirs): Promise<string> {
  const fromFiles = dirs === undefined ? undefined : await headFromFiles(dirs);
  return fromFiles ?? (await git(["rev-parse", "--verify", "HEAD"])).trim();
}
