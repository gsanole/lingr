// Commit reader (FR-4): the last N commits that touched a file, each read once and cached.
import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { normalizeLine } from "../diff/diff";
import { commitGhosts, type CommitVersion } from "../ghosts/commits";
import { BINARY_SCAN } from "../limits";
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

/**
 * Reads the last N commits that touched a file (P-4, P-5). One `git log` lists them with
 * their metadata and the IDs of the file's version before and after each; each version is
 * then read once by ID and cached, so commits that share a version share the read. A listing
 * is cached per HEAD and file, so a save with HEAD unchanged runs no git at all. Only the
 * look-back's number of commits is ever listed or read.
 *
 * After a commit, the only git process is the listing: the version before it was read
 * already, and the version after it is usually the text in the editor, which is matched by
 * its ID instead of being read again (AC-1.2).
 */
export class CommitReader {
  readonly #git: Git;
  /** Listings per HEAD and path, newest first; `complete` when git had no more commits. */
  readonly #listings = new Map<string, { commits: ListedCommit[]; complete: boolean }>();
  /** The file's lines in each version read, by version ID (or commit and path). */
  readonly #versions = new Map<string, Promise<string[]>>();

  constructor(git: Git) {
    this.#git = git;
  }

  /**
   * The last `count` commits that touched `path` up to `head`, oldest first. `known` texts,
   * such as the editor's, stand in for any version they are (matched by ID), unread.
   */
  async recentChanges(
    path: string,
    head: string,
    count: number,
    known: readonly string[] = [],
  ): Promise<CommitChange[]> {
    if (count <= 0) return [];
    const listed = await this.#listing(path, head, count);
    const candidates = knownVersions(known);
    return Promise.all(
      listed.reverse().map(async ({ commit, before, after }) => {
        const [beforeLines, afterLines] = await Promise.all([
          this.#version(before, candidates),
          this.#version(after, candidates),
        ]);
        return { commit, before: beforeLines, after: afterLines };
      }),
    );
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

  /** The file's lines in one version, read once; a failed read is not kept. */
  #version(version: Version, known: KnownVersions): Promise<string[]> {
    if (version.kind === "none") return Promise.resolve([]);
    const key = version.kind === "id" ? version.id : `${version.commit}:${version.path}`;
    let lines = this.#versions.get(key);
    if (lines === undefined) {
      const text = version.kind === "id" ? known(version.id) : undefined;
      lines =
        text !== undefined
          ? Promise.resolve(textLines(text))
          : this.#git(["cat-file", "blob", key]).then(textLines);
      this.#versions.set(key, lines);
      // A failed read is not kept, so the next request tries again.
      lines.catch(() => this.#versions.delete(key));
    }
    return lines;
  }

  /**
   * Lists the commits, newest first. The raw entry gives the file's path (two for a rename,
   * AC-4.4); the zero-context patch gives full version IDs, and only its header is used.
   */
  async #list(path: string, head: string, count: number): Promise<ListedCommit[]> {
    const out = await this.#git([
      "log",
      "--follow",
      "--no-merges",
      "--no-show-signature",
      "--no-ext-diff",
      "--no-textconv",
      "-M",
      "--raw",
      "-z",
      "-p",
      "-U0",
      "--full-index",
      "--format=%x1e%H%x00%h%x00%an%x00%at%x00%B%x00",
      `-n${String(count)}`,
      head,
      "--",
      path,
    ]);
    // A record starts with the separator, a full hash and NUL. Patch text has no NUL (git
    // shows no patch for binary files), so a separator inside a changed line never matches.
    const commits = out.split(RECORD_START).slice(1).map(parseRecord);
    // --follow also takes a new file for a copy of a similar file that still exists, and goes
    // on through that file's history. Only renames are followed (AC-4.4): a copy starts the
    // file, as if it were added, and the other file's commits are not the file's.
    const copy = commits.findIndex((listed) => listed.copied);
    return copy === -1 ? commits : commits.slice(0, copy + 1);
  }
}

interface ListedCommit {
  commit: CommitInfo;
  before: Version;
  after: Version;
  /** git found the file as a copy of another file, which still exists. */
  copied: boolean;
}

/** A version of the file: none, a blob ID, or (when git gave no ID) a commit and path. */
type Version =
  { kind: "none" } | { kind: "id"; id: string } | { kind: "path"; commit: string; path: string };

const NONE: Version = { kind: "none" };
/** The record separator (U+001E) the format starts each commit with, before its hash. */
const RECORD_START = new RegExp(`${String.fromCharCode(0x1e)}(?=[0-9a-f]+\\0)`);
/** A raw entry: modes, abbreviated IDs, status letter and score, then one or two paths. */
const RAW_ENTRY = /^\n?:\d{6} \d{6} [0-9a-f]+ [0-9a-f]+ ([A-Z])\d*$/;
const INDEX_LINE = /^index ([0-9a-f]+)\.\.([0-9a-f]+)/m;

function parseRecord(record: string): ListedCommit {
  const fields = record.split("\0");
  const [hash = "", short = "", author = "", seconds = "0", message = ""] = fields;
  const commit: CommitInfo = {
    hash,
    shortHash: short,
    author,
    date: Number(seconds) * 1000,
    message: message.trimEnd(),
  };
  // After the format: an empty field, the raw entry and its paths, then the patch.
  const entry = fields.findIndex((field, i) => i >= 5 && RAW_ENTRY.test(field));
  if (entry === -1) throw new Error(`git log listed commit ${hash} without the file's change`);
  const status = RAW_ENTRY.exec(fields[entry] ?? "")?.[1];
  const copied = status === "C";
  const pathCount = status === "R" || copied ? 2 : 1;
  const newPath = fields[entry + pathCount] ?? "";
  const patch = fields.slice(entry + pathCount + 1).join("\0");
  const ids = INDEX_LINE.exec(patch);
  if (ids === null) {
    // No content change (a pure rename or a mode change): before and after are the same.
    const same: Version = { kind: "path", commit: hash, path: newPath };
    return { commit, before: copied ? NONE : same, after: same, copied };
  }
  const after = versionOf(ids[2] ?? "");
  return { commit, before: copied ? NONE : versionOf(ids[1] ?? ""), after, copied };
}

/** An all-zero ID means the file did not exist on that side. */
const versionOf = (id: string): Version => (/^0+$/.test(id) ? NONE : { kind: "id", id });

/** The file's lines, as a full-context patch lists them: no line endings, none for binary. */
function textLines(text: string): string[] {
  if (text.slice(0, BINARY_SCAN).includes("\u0000")) return [];
  const lines = text.split("\n").map((line) => line.replace(/\r$/, ""));
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

type KnownVersions = (id: string) => string | undefined;

/**
 * Matches a version ID against known texts, as stored by git (as is, or with Windows line
 * endings made plain). Both SHA-1 and SHA-256 IDs are computed, so the repository's hash
 * format never has to be guessed (AC-4.5).
 */
function knownVersions(known: readonly string[]): KnownVersions {
  if (known.length === 0) return () => undefined;
  let ids: Map<string, string> | undefined;
  return (id) => {
    ids ??= new Map(
      [...new Set(known.flatMap((text) => [text, text.replace(/\r\n/g, "\n")]))].flatMap((text) => {
        const bytes = Buffer.from(text, "utf8");
        const header = `blob ${String(bytes.length)}\0`;
        return ["sha1", "sha256"].map(
          (algorithm) =>
            [createHash(algorithm).update(header).update(bytes).digest("hex"), text] as const,
        );
      }),
    );
    return ids.get(id);
  };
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
  const changes = await reader.recentChanges(path, head, lookback, [current]);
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
 * Whether `dir` is inside a git working tree: a `.git` in it or in a folder above it that
 * holds a repository, or names one. Such a folder follows git's ignore rules (S-2), even when
 * git fails. An empty or stray `.git` is not a repository, as git itself says (AC-13.1).
 */
export async function insideGitRepository(dir: string): Promise<boolean> {
  return (await repositoryTopOf(dir)) !== undefined;
}

/** The top of the git working tree holding `dir`; undefined when there is none. */
export async function repositoryTopOf(dir: string): Promise<string | undefined> {
  for (let current = resolve(dir); ; current = dirname(current)) {
    if (await holdsRepository(join(current, ".git"))) return current;
    if (dirname(current) === current) return undefined;
  }
}

/** A `.git` folder that holds a repository, or a `.git` file naming one, as a worktree has. */
async function holdsRepository(dotGit: string): Promise<boolean> {
  const kind = await stat(dotGit).then(
    (found) => (found.isDirectory() ? "folder" : "file"),
    () => undefined,
  );
  if (kind === "folder") return isGitDirectory(dotGit);
  if (kind !== "file") return false;
  const named = /^gitdir:\s*(.+?)\s*$/m.exec(await readFile(dotGit, "utf8").catch(() => ""));
  return named?.[1] !== undefined && isGitDirectory(resolve(dirname(dotGit), named[1]));
}

/**
 * Git's own test: a HEAD file and the objects and refs folders, which a linked worktree keeps
 * in the folder its `commondir` names. HEAD's text is not checked: a broken HEAD is a
 * repository whose git fails (AC-13.4).
 */
async function isGitDirectory(dir: string): Promise<boolean> {
  const common = await readFile(join(dir, "commondir"), "utf8").then(
    (text) => resolve(dir, text.trim()),
    () => dir,
  );
  const is = (path: string, folder: boolean) =>
    stat(path).then(
      (found) => found.isDirectory() === folder,
      () => false,
    );
  const found = await Promise.all([
    is(join(dir, "HEAD"), false),
    is(join(common, "objects"), true),
    is(join(common, "refs"), true),
  ]);
  return found.every(Boolean);
}
