// Commit ghosts (FR-4): lines removed by the last N commits that touched a file.
import { splitLines } from "../diff/diff";
import type { CommitInfo, Ghost } from "../model";
import { traceGhosts } from "./trace";

/** A file's content after a commit that touched it. */
export interface CommitVersion {
  text: string;
  commit: CommitInfo;
}

/**
 * Finds the lines removed by each commit (oldest first) and places them in the current text.
 * The first version only starts the chain: its own removals are not known. A commit's age
 * is 1 for the most recent; only commits with an age up to `lookback` produce ghosts.
 */
export function commitGhosts(
  versions: readonly CommitVersion[],
  current: string,
  lookback: number,
): Ghost[] {
  const chain = [...versions.map((v) => splitLines(v.text)), splitLines(current)];
  const ghosts: Ghost[] = [];
  for (const traced of traceGhosts(chain)) {
    const removing = versions[traced.removedBy];
    if (removing === undefined) continue;
    const age = versions.length - traced.removedBy;
    if (age > lookback) continue;
    ghosts.push({
      text: traced.text,
      anchor: traced.anchor,
      removedAt: removing.commit.date,
      attribution: { kind: "commit", commit: removing.commit, age },
    });
  }
  return ghosts;
}
