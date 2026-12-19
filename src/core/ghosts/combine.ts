// Combines commit and session ghosts placed in the same current text.
import { normalizeLine, splitLines } from "../diff/diff";
import type { Ghost } from "../model";

/**
 * AC-3.4: a session ghost that matches a commit ghost (same text after normalizeLine, same
 * anchor) is the same removal, so only the commit ghost is kept; each commit ghost hides at
 * most one session ghost. AC-5.4: the result is ordered by anchor, then newest removal first;
 * ghosts removed at the same time keep their input order.
 */
export function combineGhosts(
  commitGhosts: readonly Ghost[],
  sessionGhosts: readonly Ghost[],
  current: string,
): Ghost[] {
  const lines = splitLines(current).map(normalizeLine);
  const hidden = new Set<Ghost>();
  for (const c of commitGhosts) {
    const text = normalizeLine(c.text);
    const match = sessionGhosts.find(
      (s) =>
        !hidden.has(s) &&
        normalizeLine(s.text) === text &&
        sameAnchor(c.anchor, s.anchor, text, lines),
    );
    if (match !== undefined) hidden.add(match);
  }
  const kept = [...commitGhosts, ...sessionGhosts.filter((s) => !hidden.has(s))];
  return kept.sort((a, b) => a.anchor - b.anchor || b.removedAt - a.removedAt);
}

/**
 * Two anchors are the same place for a line with this text when they are equal or only
 * lines with the same text lie between them: Myers may anchor a removal on any copy.
 */
function sameAnchor(a: number, b: number, text: string, lines: readonly string[]): boolean {
  for (let i = Math.min(a, b) + 1; i <= Math.max(a, b); i++) {
    if (lines[i] !== text) return false;
  }
  return true;
}
