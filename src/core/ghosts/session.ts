// Session ghosts (FR-3): lines removed between save snapshots.
import { splitLines } from "../diff/diff";
import type { Ghost, Source } from "../model";
import { traceGhosts } from "./trace";

/** One save snapshot of a file. */
export interface Snapshot {
  text: string;
  /** When the snapshot was taken, in milliseconds since the epoch. */
  time: number;
  source: Source;
}

export interface SessionOptions {
  /** The current time, in milliseconds since the epoch. */
  now: number;
  /** `lingr.sessionLookbackMinutes`. */
  lookbackMinutes: number;
}

/**
 * Finds the lines removed between consecutive snapshots (oldest first) and places them in
 * the current text. Only snapshots taken within the look-back remove lines that are shown;
 * older ones still move anchors. Removals between the last snapshot and the current text are not ghosts.
 */
export function sessionGhosts(
  snapshots: readonly Snapshot[],
  current: string,
  options: SessionOptions,
): Ghost[] {
  const chain = [...snapshots.map((s) => splitLines(s.text)), splitLines(current)];
  const oldest = options.now - options.lookbackMinutes * 60_000;
  const ghosts: Ghost[] = [];
  for (const traced of traceGhosts(chain)) {
    const removing = snapshots[traced.removedBy];
    // AC-3.2: only removals by snapshots taken within the look-back are shown.
    if (removing === undefined || removing.time < oldest) continue;
    ghosts.push({
      text: traced.text,
      anchor: traced.anchor,
      removedAt: removing.time,
      attribution: { kind: "session", source: removing.source },
    });
  }
  return ghosts;
}

/**
 * AC-3.2: when the first session ghost passes the look-back, so the file can be worked out
 * again then; undefined when there is none. Commit ghosts never pass a time look-back.
 */
export function sessionGhostsEnd(
  ghosts: readonly Ghost[],
  lookbackMinutes: number,
): number | undefined {
  let first: number | undefined;
  for (const ghost of ghosts) {
    if (ghost.attribution.kind !== "session") continue;
    if (first === undefined || ghost.removedAt < first) first = ghost.removedAt;
  }
  return first === undefined ? undefined : first + lookbackMinutes * 60_000;
}
