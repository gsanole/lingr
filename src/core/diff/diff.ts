// jsdiff wrapper: line diffs that ignore line-ending-only and trailing-whitespace-only
// changes (AC-13.5, D-3). Myers algorithm, line mode.
import { diffArrays } from "diff";
import type { Change } from "../model";

const BOM = "\uFEFF";

/**
 * Splits text into lines on \r\n, \r or \n; a final line ending does not start a new line.
 * A byte-order mark is encoding, not text: editors hide it, so it is not part of line 1.
 */
export function splitLines(text: string): string[] {
  if (text === "") return [];
  const lines = text.split(/\r\n|\r|\n/);
  if (lines[lines.length - 1] === "") lines.pop();
  if (lines[0]?.startsWith(BOM)) lines[0] = lines[0].slice(BOM.length);
  return lines;
}

/** The form of a line used to compare it: no byte-order mark or trailing whitespace. */
export function normalizeLine(line: string): string {
  return (line.startsWith(BOM) ? line.slice(BOM.length) : line).trimEnd();
}

/** Diffs two line lists, treating lines equal when they match after normalizeLine. */
export function diffLines(oldLines: readonly string[], newLines: readonly string[]): Change[] {
  const parts = diffArrays(oldLines.map(normalizeLine), newLines.map(normalizeLine));
  const changes: Change[] = [];
  let oldStart = 0;
  let newStart = 0;
  for (const part of parts) {
    const kind = part.added ? "added" : part.removed ? "removed" : "equal";
    changes.push({ kind, oldStart, newStart, count: part.count });
    if (kind !== "added") oldStart += part.count;
    if (kind !== "removed") newStart += part.count;
  }
  return changes;
}
