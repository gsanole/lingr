// What the editor shows for one file: incoming lines (FR-1), being-removed lines (FR-2) and
// ghosts (FR-3, FR-4), and where the CodeLens markers for removed lines go (FR-8).
import { diffLines, normalizeLine, splitLines } from "../diff/diff";
import { sameAnchor, traceGhosts } from "../ghosts/trace";
import type { Attribution, Ghost } from "../model";

/** A removed line the editor marks: a ghost, or a line deleted since HEAD. */
export type Mark =
  | ({ state: "ghost" } & Ghost)
  | {
      state: "removing";
      text: string;
      /** Index of the current-file line it sits after; -1 means the top of the file. */
      anchor: number;
      /** When the save that removed it was taken, when a session snapshot shows it. */
      removedAt?: number;
      attribution?: Attribution;
    };

/** The working tree against HEAD. */
export interface WorkingChanges {
  /** Indexes of the current lines added since HEAD. */
  incoming: number[];
  /** Lines deleted since HEAD, placed after the nearest surviving line above them. */
  removing: { text: string; anchor: number }[];
}

/**
 * Compares the file's text at HEAD with its current text. Without a HEAD version (an
 * untracked new file), every line is incoming (AC-1.3).
 */
export function workingChanges(head: string | undefined, current: string): WorkingChanges {
  const currentLines = splitLines(current);
  if (head === undefined) return { incoming: currentLines.map((_, i) => i), removing: [] };
  const headLines = splitLines(head);
  const incoming: number[] = [];
  for (const change of diffLines(headLines, currentLines)) {
    if (change.kind !== "added") continue;
    for (let i = 0; i < change.count; i++) incoming.push(change.newStart + i);
  }
  const removing = traceGhosts([headLines, currentLines]).map(({ text, anchor }) => ({
    text,
    anchor,
  }));
  return { incoming, removing };
}

/**
 * Combines ghosts with the lines being removed. A line deleted since HEAD and saved is also a
 * session ghost: it is shown once, as being removed, with the source and time of the most
 * recent save that removed it. At each anchor, being-removed lines come first (they are the
 * newest), then ghosts newest first (AC-5.4).
 */
export function fileMarks(
  ghosts: readonly Ghost[],
  working: WorkingChanges,
  current: string,
): Mark[] {
  const lines = splitLines(current).map(normalizeLine);
  const used = new Set<Ghost>();
  const removing: Mark[] = working.removing.map(({ text, anchor }) => {
    const norm = normalizeLine(text);
    let match: Ghost | undefined;
    for (const ghost of ghosts) {
      if (used.has(ghost) || ghost.attribution.kind !== "session") continue;
      if (normalizeLine(ghost.text) !== norm || !sameAnchor(anchor, ghost.anchor, norm, lines)) {
        continue;
      }
      if (match === undefined || ghost.removedAt > match.removedAt) match = ghost;
    }
    if (match === undefined) return { state: "removing", text, anchor };
    used.add(match);
    return {
      state: "removing",
      text,
      anchor,
      removedAt: match.removedAt,
      attribution: match.attribution,
    };
  });
  const rest: Mark[] = ghosts
    .filter((ghost) => !used.has(ghost))
    .sort((a, b) => b.removedAt - a.removedAt)
    .map((ghost) => ({ state: "ghost", ...ghost }));
  // A stable sort keeps being-removed lines first, then ghosts newest first, at each anchor.
  return [...removing, ...rest].sort((a, b) => a.anchor - b.anchor);
}

/** The removed lines one CodeLens summarizes, and the line it sits above. */
export interface LensGroup {
  line: number;
  marks: Mark[];
}

/**
 * AC-8.1: one lens per anchor, above the line after it. Marks after the last line have no next
 * line, so they share the last line's lens; the lens line is always inside the document.
 */
export function lensGroups(marks: readonly Mark[], lineCount: number): LensGroup[] {
  const last = Math.max(lineCount - 1, 0);
  const groups = new Map<number, Mark[]>();
  for (const mark of [...marks].sort((a, b) => a.anchor - b.anchor)) {
    const line = Math.min(mark.anchor + 1, last);
    const group = groups.get(line);
    if (group === undefined) groups.set(line, [mark]);
    else group.push(mark);
  }
  return [...groups].sort(([a], [b]) => a - b).map(([line, group]) => ({ line, marks: group }));
}
