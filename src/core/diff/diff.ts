// jsdiff wrapper: line diffs that ignore line-ending-only and trailing-whitespace-only
// changes (AC-13.5, D-3). Myers algorithm, line mode.
import { diffArrays } from "diff";
import type { Change } from "../model";

/** Splits text into lines on \r\n, \r or \n; a final line ending does not start a new line. */
export function splitLines(text: string): string[] {
  if (text === "") return [];
  const lines = text.split(/\r\n|\r|\n/);
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/** The form of a line used to compare it: trailing whitespace removed. */
export function normalizeLine(line: string): string {
  return line.trimEnd();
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
