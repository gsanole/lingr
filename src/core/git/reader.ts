// Commit reader (FR-4): the last N commits that touched a file, each read once and cached.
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

export class CommitReader {
  readonly #git: Git;

  constructor(git: Git) {
    this.#git = git;
  }

  /** The last `count` commits that touched `path` up to `head`, oldest first. */
  async recentChanges(path: string, head: string, count: number): Promise<CommitChange[]> {
    if (count <= 0) return [];
    const hashes = await this.#list(path, head, count);
    const changes: CommitChange[] = [];
    for (const hash of hashes.reverse()) changes.push(await this.#read(hash, path));
    return changes;
  }

  async #list(path: string, head: string, count: number): Promise<string[]> {
    const out = await this.#git([
      "log",
      "--follow",
      "--no-merges",
      "--no-show-signature",
      "--format=%H",
      `-n${String(count)}`,
      head,
      "--",
      path,
    ]);
    return out.split("\n").filter((line) => line !== "");
  }

  async #read(hash: string, path: string): Promise<CommitChange> {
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
      path,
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

/** The file's lines before and after, from a full-context patch of one file. */
function parsePatch(patch: string): { before: string[]; after: string[] } {
  const before: string[] = [];
  const after: string[] = [];
  let inHunk = false;
  for (const raw of patch.split("\n")) {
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

/** Commit ghosts for a file, read from git and placed in its current text. */
export async function readCommitGhosts(
  reader: CommitReader,
  { path, head, current, lookback }: CommitGhostRequest,
): Promise<Ghost[]> {
  const changes = await reader.recentChanges(path, head, lookback);
  const first = changes[0];
  if (first === undefined) return [];
  const versions: CommitVersion[] = [{ text: first.before.join("\n"), commit: first.commit }];
  for (const change of changes)
    versions.push({ text: change.after.join("\n"), commit: change.commit });
  return commitGhosts(versions, current, lookback);
}
