// The Lingr view's document (FR-9, D-2): a header line with the look-back controls, then the
// file's lines with being-removed lines and ghosts written in place as real lines of text.
import { diffLines } from "../diff/diff";
import { renderView } from "../ghosts/view";
import type { Mark } from "../surface/marks";

export type ViewLine =
  | { kind: "header" }
  | { kind: "real"; line: number; incoming: boolean }
  | { kind: "removing"; mark: Mark }
  | { kind: "ghost"; mark: Mark };

export interface ViewDocument {
  text: string;
  lines: ViewLine[];
}

export interface Lookback {
  sessionLookbackMinutes: number;
  commitLookback: number;
}

export interface ViewInput extends Lookback {
  /** The file's lines the marks were placed in. */
  lines: readonly string[];
  incoming: readonly number[];
  marks: readonly Mark[];
}

/** AC-9.4: the first line of the view, showing both look-backs. */
export function headerText({ sessionLookbackMinutes, commitLookback }: Lookback): string {
  const session =
    sessionLookbackMinutes === 0 ? "off" : `last ${String(sessionLookbackMinutes)} min`;
  const commits =
    commitLookback === 0
      ? "off"
      : `last ${String(commitLookback)} commit${commitLookback === 1 ? "" : "s"}`;
  return `⟲ Lingr · Session ghosts: ${session} · Commit ghosts: ${commits} · Click here to change`;
}

/** Lays out the view: the header, then each line with the marks after their anchors. */
export function renderLingrView(input: ViewInput): ViewDocument {
  const incoming = new Set(input.incoming);
  const lines: ViewLine[] = [{ kind: "header" }];
  const texts = [headerText(input)];
  for (const entry of renderView(input.lines, input.marks)) {
    if (entry.kind === "real") {
      lines.push({ kind: "real", line: entry.line, incoming: incoming.has(entry.line) });
      texts.push(entry.text);
    } else {
      const mark = entry.ghost;
      lines.push(mark.state === "removing" ? { kind: "removing", mark } : { kind: "ghost", mark });
      texts.push(mark.text);
    }
  }
  return { text: texts.join("\n"), lines };
}

/** AC-9.3: the view line showing a real line; past the end, the last real line's. */
export function viewLineOf(doc: ViewDocument, realLine: number): number {
  let found = 0;
  for (const [index, line] of doc.lines.entries()) {
    if (line.kind !== "real") continue;
    found = index;
    if (line.line >= realLine) break;
  }
  return found;
}

/** AC-9.3: the real line at or after a view line; past the last one, the last real line. */
export function realLineOf(doc: ViewDocument, viewLine: number): number {
  let last = 0;
  for (const [index, line] of doc.lines.entries()) {
    if (line.kind !== "real") continue;
    last = line.line;
    if (index >= viewLine) return line.line;
  }
  return last;
}

const MINUTE = 60_000;

/** AC-9.2: a ghost's gutter label: its commit age (`-2`) or time since removal (`14m`). */
export function ageLabel(mark: Mark, now: number): string | undefined {
  if (mark.state === "removing") return undefined;
  const { attribution } = mark;
  if (attribution.kind === "commit") return `-${String(attribution.age)}`;
  const minutes = Math.max(0, Math.floor((now - mark.removedAt) / MINUTE));
  if (minutes < 60) return `${String(minutes)}m`;
  if (minutes < 24 * 60) return `${String(Math.floor(minutes / 60))}h`;
  return `${String(Math.floor(minutes / (24 * 60)))}d`;
}

/**
 * AC-9.2, D-7: older ghosts get a thinner gutter bar (3 to 1); their text never fades. A
 * commit ghost's weight follows its age; a session ghost's, how much of the look-back passed.
 */
export function barWeight(mark: Mark, now: number, sessionLookbackMinutes: number): 1 | 2 | 3 {
  const { attribution } = mark;
  if (attribution?.kind === "commit")
    return attribution.age <= 1 ? 3 : attribution.age === 2 ? 2 : 1;
  if (sessionLookbackMinutes <= 0 || mark.removedAt === undefined) return 3;
  const passed = (now - mark.removedAt) / (sessionLookbackMinutes * MINUTE);
  return passed < 1 / 3 ? 3 : passed < 2 / 3 ? 2 : 1;
}

/**
 * AC-9.3: for each line of `from`, the matching line of `to`, so scroll sync holds while the
 * editor has unsaved edits the view does not show yet. A line only `from` has maps to where
 * it would be in `to`: the line it replaced, or else the line after it.
 */
export function lineMapping(from: readonly string[], to: readonly string[]): number[] {
  const map: number[] = [];
  const last = Math.max(0, to.length - 1);
  const changes = diffLines(from, to);
  for (const [index, change] of changes.entries()) {
    if (change.kind === "equal") {
      for (let i = 0; i < change.count; i++) map.push(change.newStart + i);
    } else if (change.kind === "removed") {
      // Lines added in the same place, just before or after, replaced these.
      const before = changes[index - 1];
      const after = changes[index + 1];
      const replaced = (before?.kind === "added" && before.oldStart === change.oldStart
        ? before
        : undefined) ??
        (after?.kind === "added" && after.oldStart === change.oldStart + change.count
          ? after
          : undefined) ?? { newStart: change.newStart, count: 0 };
      for (let i = 0; i < change.count; i++) {
        const at = i < replaced.count ? replaced.newStart + i : change.newStart + replaced.count;
        map.push(Math.min(last, at));
      }
    }
  }
  return map;
}
