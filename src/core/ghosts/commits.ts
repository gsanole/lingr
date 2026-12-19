// Commit ghosts (FR-4): lines removed by the last N commits that touched a file.
import { splitLines } from "../diff/diff";
import type { CommitInfo, Ghost } from "../model";
import { traceGhosts } from "./trace";

/**
 * A file's content after a commit that touched it. A version without a commit is a gap
 * between commits (such as a merge): it moves anchors but its removals are not ghosts.
 */
export interface CommitVersion {
  text: string;
  commit?: CommitInfo;
}

/**
 * Finds the lines removed by each commit (oldest first) and places them in the current text.
 * The first version only starts the chain: its own removals are not known. A commit's age
 * counts the commits from it to the newest, which has age 1; only commits with an age up
 * to `lookback` produce ghosts.
 */
export function commitGhosts(
  versions: readonly CommitVersion[],
  current: string,
  lookback: number,
): Ghost[] {
  const chain = [...versions.map((v) => splitLines(v.text)), splitLines(current)];
  const ghosts: Ghost[] = [];
  for (const traced of traceGhosts(chain)) {
    const commit = versions[traced.removedBy]?.commit;
    if (commit === undefined) continue;
    const age = versions.slice(traced.removedBy).filter((v) => v.commit !== undefined).length;
    if (age > lookback) continue;
    ghosts.push({
      text: traced.text,
      anchor: traced.anchor,
      removedAt: commit.date,
      attribution: { kind: "commit", commit, age },
    });
  }
  return ghosts;
}
