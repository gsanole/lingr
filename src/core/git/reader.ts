// Commit reader (FR-4): the last N commits that touched a file, each read once and cached.
import { stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { normalizeLine } from "../diff/diff";
import { commitGhosts, type CommitVersion } from "../ghosts/commits";
import type { CommitInfo, Ghost } from "../model";
import type { Git } from "./runner";

/** A commit that touched a file, with the file's lines before and after it. */
export interface CommitChange {
  commit: CommitInfo;
  /** The file's lines before the commit; empty if the commit created the file. */
  before: string[];
  /** The file's lines after the commit. */
  after: string[];
}

/** More context lines than any file Lingr reads, so a diff holds both whole versions. */
const FULL_CONTEXT = "-U1000000";

/** The commit HEAD points at. */
export async function readHead(git: Git): Promise<string> {
  return (await git(["rev-parse", "--verify", "HEAD"])).trim();
}

/**
 * Reads the last N commits that touched a file (P-4, P-5). Each commit's content is read once
 * and cached; a listing is cached per HEAD and file, so a save with HEAD unchanged runs no git
 * at all. Only the look-back's number of commits is ever listed or read.
 */
export class CommitReader {
  readonly #git: Git;
  /** Listings per HEAD and path, newest first; `complete` when git had no more commits. */
  readonly #listings = new Map<string, { commits: ListedCommit[]; complete: boolean }>();
  /** Commit contents per hash and paths. */
  readonly #changes = new Map<string, Promise<CommitChange>>();

  constructor(git: Git) {
    this.#git = git;
  }

  /** The last `count` commits that touched `path` up to `head`, oldest first. */
  async recentChanges(path: string, head: string, count: number): Promise<CommitChange[]> {
    if (count <= 0) return [];
    const listed = await this.#listing(path, head, count);
    return Promise.all(listed.reverse().map((commit) => this.#change(commit)));
  }

  async #listing(path: string, head: string, count: number): Promise<ListedCommit[]> {
    const key = `${head}\0${path}`;
    let cached = this.#listings.get(key);
    if (cached === undefined || (!cached.complete && cached.commits.length < count)) {
      const commits = await this.#list(path, head, count);
      cached = { commits, complete: commits.length < count };
      this.#listings.set(key, cached);
    }
    return cached.commits.slice(0, count);
  }

  #change({ hash, paths }: ListedCommit): Promise<CommitChange> {
    const key = [hash, ...paths].join("\0");
    let change = this.#changes.get(key);
    if (change === undefined) {
      change = this.#read(hash, paths);
      this.#changes.set(key, change);
      // A failed read is not kept, so the next request tries again.
      change.catch(() => this.#changes.delete(key));
    }
    return change;
  }

  /**
   * Lists the commits, newest first, with the file's path in each: one path, or the old and
   * the new path for a rename (AC-4.4).
   */
  async #list(path: string, head: string, count: number): Promise<ListedCommit[]> {
    const out = await this.#git([
      "log",
      "--follow",
      "--no-merges",
      "--no-show-signature",
      "-M",
      "--name-status",
      "-z",
      "--format=%x1e%H",
      `-n${String(count)}`,
      head,
      "--",
      path,
    ]);
    // Each record: hash NUL, newline, status NUL, then one or two paths, each NUL-terminated.
    return out
      .split("\x1e")
      .slice(1)
      .map((record) => {
        const [hash = "", , ...paths] = record.split("\0");
        return { hash, paths: paths.filter((p) => p !== "") };
      });
  }

  async #read(hash: string, paths: readonly string[]): Promise<CommitChange> {
    const out = await this.#git([
      "show",
      "--no-renames",
      "--no-ext-diff",
      "--no-textconv",
      "--no-show-signature",
      "--diff-algorithm=myers",
      FULL_CONTEXT,
      "--format=%H%x00%h%x00%an%x00%at%x00%B%x00",
      hash,
      "--",
      ...paths,
    ]);
    const fields = out.split("\0");
    const [full = "", short = "", author = "", seconds = "0", message = ""] = fields;
    const patch = fields.slice(5).join("\0");
    const commit: CommitInfo = {
      hash: full,
      shortHash: short,
      author,
      date: Number(seconds) * 1000,
      message: message.trimEnd(),
    };
    return { commit, ...parsePatch(patch) };
  }
}

interface ListedCommit {
  hash: string;
  paths: string[];
}

/**
 * The file's lines before and after, from a full-context patch. With renames off, a rename is
 * a deleted old path (all "-") and a new path (all "+"), so it parses the same way.
 */
function parsePatch(patch: string): { before: string[]; after: string[] } {
  const before: string[] = [];
  const after: string[] = [];
  let inHunk = false;
  for (const raw of patch.split("\n")) {
    // A new file section starts with headers ("--- a/x", "+++ b/x") that are not content.
    if (raw.startsWith("diff --git ")) {
      inHunk = false;
      continue;
    }
    if (raw.startsWith("@@")) {
      inHunk = true;
      continue;
    }
    if (!inHunk) continue;
    const text = raw.slice(1).replace(/\r$/, "");
    if (raw.startsWith(" ")) {
      before.push(text);
      after.push(text);
    } else if (raw.startsWith("-")) before.push(text);
    else if (raw.startsWith("+")) after.push(text);
  }
  return { before, after };
}

export interface CommitGhostRequest {
  /** The file's path from the repository root, with forward slashes. */
  path: string;
  /** The commit HEAD points at. */
  head: string;
  /** The file's current text. */
  current: string;
  /** `lingr.commitLookback`. */
  lookback: number;
}

/**
 * Commit ghosts for a file, read from git and placed in its current text. When a commit's
 * "before" differs from the previous commit's "after", something not listed (a merge) changed
 * the file in between: that gap moves anchors, but its removals are not credited to a commit.
 */
export async function readCommitGhosts(
  reader: Pick<CommitReader, "recentChanges">,
  { path, head, current, lookback }: CommitGhostRequest,
): Promise<Ghost[]> {
  const changes = await reader.recentChanges(path, head, lookback);
  const versions: CommitVersion[] = [];
  let previous: string[] | undefined;
  for (const change of changes) {
    if (previous === undefined || !sameLines(previous, change.before)) {
      versions.push({ text: change.before.join("\n") });
    }
    versions.push({ text: change.after.join("\n"), commit: change.commit });
    previous = change.after;
  }
  return commitGhosts(versions, current, lookback);
}

function sameLines(a: readonly string[], b: readonly string[]): boolean {
  return (
    a.length === b.length && a.every((line, i) => normalizeLine(line) === normalizeLine(b[i] ?? ""))
  );
}

/**
 * D-5: the file's text at HEAD, or at the commit `rev`; undefined when that commit lacks the
 * file or there is no commit yet.
 */
export async function headVersion(
  git: Git,
  path: string,
  rev = "HEAD",
): Promise<string | undefined> {
  try {
    return await git(["show", "--no-textconv", `${rev}:./${path}`]);
  } catch {
    return undefined;
  }
}

/**
 * Whether `dir` is inside a git working tree: a `.git` in it or in a folder above it. Such a
 * folder follows git's rules (S-2), and stores nothing when git fails.
 */
export async function insideGitRepository(dir: string): Promise<boolean> {
  for (let current = resolve(dir); ; current = dirname(current)) {
    if (
      await stat(join(current, ".git")).then(
        () => true,
        () => false,
      )
    ) {
      return true;
    }
    if (dirname(current) === current) return false;
  }
}
