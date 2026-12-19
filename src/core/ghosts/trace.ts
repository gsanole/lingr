// Ghost tracing (D-6): finds the lines each version removed and follows each ghost's
// anchor forward through every later diff to the current version.
import { diffLines, normalizeLine } from "../diff/diff";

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
    const added: { anchor: number; start: number; count: number }[] = [];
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
      } else {
        added.push({ anchor: lastEqual, start: change.newStart, count: change.count });
      }
    }
    ghosts = ghosts.map((g) => ({ ...g, anchor: g.anchor < 0 ? -1 : (mapOld[g.anchor] ?? -1) }));
    ghosts = cancelRestored(ghosts, added, newLines);
    ghosts.push(...removed);
  }
  return ghosts.sort(
    // AC-5.4: by anchor; at one anchor the newest removal first and the oldest last;
    // lines removed together keep their file order.
    (a, b) => a.anchor - b.anchor || b.removedBy - a.removedBy || a.line - b.line,
  );
}

/**
 * AC-3.3: a line added back with identical text (after normalizeLine) at a ghost's anchor
 * cancels that ghost; each added line cancels at most one ghost, the most recent removal.
 * The added line's anchor is its block's: the last surviving line before the block.
 */
function cancelRestored(
  ghosts: TracedGhost[],
  added: readonly { anchor: number; start: number; count: number }[],
  newLines: readonly string[],
): TracedGhost[] {
  const norm = newLines.map(normalizeLine);
  const cancelled = new Set<TracedGhost>();
  for (const block of added) {
    for (let j = block.start; j < block.start + block.count; j++) {
      const text = norm[j];
      let best: TracedGhost | undefined;
      for (const g of ghosts) {
        if (cancelled.has(g) || normalizeLine(g.text) !== text) continue;
        if (!sameAnchor(g.anchor, block.anchor, text, norm)) continue;
        if (best === undefined || g.removedBy > best.removedBy) best = g;
      }
      if (best !== undefined) cancelled.add(best);
    }
  }
  return ghosts.filter((g) => !cancelled.has(g));
}

/**
 * Two anchors are the same place for a line with this text when they are equal or only lines
 * with the same text (after normalizeLine) lie between them: with identical neighbouring
 * lines, Myers may anchor a removal or a restore on any copy.
 */
export function sameAnchor(a: number, b: number, text: string, norm: readonly string[]): boolean {
  for (let i = Math.min(a, b) + 1; i <= Math.max(a, b); i++) {
    if (norm[i] !== text) return false;
  }
  return true;
}
