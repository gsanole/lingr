// All ghosts of one file: session ghosts from its stored snapshots (FR-3) and commit ghosts
// from git (FR-4), combined so a removal both saved and committed shows once (AC-3.4).
import type { CommitReader } from "../git/reader";
import { readHead } from "../git/head";
import { readCommitGhosts } from "../git/reader";
import type { Git } from "../git/runner";
import type { Ghost } from "../model";
import type { SnapshotStore } from "../snapshots/store";
import { combineGhosts } from "./combine";
import { type Snapshot, sessionGhosts } from "./session";

export interface FileGhostRequest {
  store: Pick<SnapshotStore, "history">;
  /** Absent when the workspace is not a git repository (AC-13.1). */
  commits?: {
    git: Git;
    reader: Pick<CommitReader, "recentChanges">;
    /** The commit HEAD points at, undefined before the first commit; asks git when absent. */
    head?: () => Promise<string | undefined>;
  };
  /** Workspace-relative, `/`-separated. */
  path: string;
  /** Where HEAD has the file, when it was renamed since (AC-4.4); `path` when absent. */
  headPath?: string;
  /** The file's text now, saved or not. */
  current: string;
  now: number;
  sessionLookbackMinutes: number;
  commitLookback: number;
}

export async function fileGhosts(request: FileGhostRequest): Promise<Ghost[]> {
  const { store, commits, path, current, now } = request;
  // Git and the snapshot store are read at the same time: after a commit, the git reads are
  // what keeps the file's highlights waiting (AC-1.2).
  const [fromCommits, history] = await Promise.all([
    commitGhostsOf(request, commits),
    store.history(path, { since: now - request.sessionLookbackMinutes * 60_000 }),
  ]);
  // A baseline is a HEAD version: the first, or one git checked out, as in a branch switch.
  // The history starts again at the last one, so lines that vanished then are not ghosts.
  const start = Math.max(0, history.map((snapshot) => snapshot.source).lastIndexOf("baseline"));
  const snapshots: Snapshot[] = history.slice(start).map(({ text, time, source }) => ({
    text,
    time,
    // Only a save is "you". A baseline only starts the history, so it never removes a line
    // or labels a ghost; it reads as "external" like any other version Lingr did not save.
    source: source === "you" ? "you" : "external",
  }));
  const session = sessionGhosts(snapshots, current, {
    now,
    lookbackMinutes: request.sessionLookbackMinutes,
  });
  return combineGhosts(fromCommits, session, current);
}

async function commitGhostsOf(
  { path, headPath, current, commitLookback }: FileGhostRequest,
  commits: FileGhostRequest["commits"],
): Promise<Ghost[]> {
  if (commits === undefined) return [];
  // A repository with no commit yet has no HEAD, and so no commit ghosts.
  const head = await (commits.head?.() ?? readHead(commits.git).catch(() => undefined));
  if (head === undefined) return [];
  return readCommitGhosts(commits.reader, {
    path: headPath ?? path,
    head,
    current,
    lookback: commitLookback,
  });
}
