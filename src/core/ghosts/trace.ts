// Ghost tracing (D-6): finds the lines each version removed and follows each ghost's
// anchor forward through every later diff to the current version.
import { diffLines } from "../diff/diff";

/** A ghost found in a chain of versions, placed in the last version's coordinates. */
export interface TracedGhost {
  /** The removed line, as it was written. */
  text: string;
  /** Index of the current-file line the ghost appears after; -1 means the top of the file. */
  anchor: number;
  /** Index in the chain of the version whose diff removed the line. */
  removedBy: number;
  /** The line's index in the version it was removed from. */
  line: number;
}

/** Traces ghosts through a chain of versions (oldest first); the last version is the current file. */
export function traceGhosts(chain: readonly (readonly string[])[]): TracedGhost[] {
  let ghosts: TracedGhost[] = [];
  for (let step = 1; step < chain.length; step++) {
    const oldLines = chain[step - 1] ?? [];
    const newLines = chain[step] ?? [];
    // For each old line: its new index if it survives, otherwise the new index of the
    // nearest surviving line above it (-1, the top, if there is none).
    const mapOld: number[] = [];
    const removed: TracedGhost[] = [];
    let lastEqual = -1;
    for (const change of diffLines(oldLines, newLines)) {
      if (change.kind === "equal") {
        for (let i = 0; i < change.count; i++) mapOld.push(change.newStart + i);
        lastEqual = change.newStart + change.count - 1;
      } else if (change.kind === "removed") {
        for (let i = 0; i < change.count; i++) {
          const line = change.oldStart + i;
          mapOld.push(lastEqual);
          removed.push({ text: oldLines[line] ?? "", anchor: lastEqual, removedBy: step, line });
        }
      }
    }
    ghosts = ghosts.map((g) => ({ ...g, anchor: g.anchor < 0 ? -1 : (mapOld[g.anchor] ?? -1) }));
    ghosts.push(...removed);
  }
  return ghosts.sort(
    // AC-5.4: by anchor; at one anchor the newest removal first and the oldest last;
    // lines removed together keep their file order.
    (a, b) => a.anchor - b.anchor || b.removedBy - a.removedBy || a.line - b.line,
  );
}
