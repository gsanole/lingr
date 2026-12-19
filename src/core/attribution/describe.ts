// Attribution text for hovers, peeks and CodeLens titles (FR-7, FR-8).
import type { Source } from "../model";
import type { Mark } from "../surface/marks";
import { sourceLabel } from "./labels";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const SHORT_SOURCE: Record<Source, string> = { you: "You", external: "External" };

/** How long ago `time` was, in words: "just now", "14 min ago", "3 days ago". */
export function relativeTime(time: number, now: number): string {
  const ago = now - time;
  if (ago < MINUTE) return "just now";
  if (ago < HOUR) return `${String(Math.floor(ago / MINUTE))} min ago`;
  if (ago < DAY) return `${String(Math.floor(ago / HOUR))} h ago`;
  const days = Math.floor(ago / DAY);
  if (days < 30) return plural(days, "day");
  if (days < 365) return plural(Math.floor(days / 30), "month");
  return plural(Math.floor(days / 365), "year");
}

const plural = (count: number, unit: string): string =>
  `${String(count)} ${unit}${count === 1 ? "" : "s"} ago`;

/** The local date and time, as `2026-12-16 09:05`. */
export function absoluteDate(time: number): string {
  const date = new Date(time);
  const pad = (n: number): string => String(n).padStart(2, "0");
  return (
    `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}`
  );
}

const when = (time: number, now: number): string =>
  `${relativeTime(time, now)} (${absoluteDate(time)})`;

/**
 * The attribution of one removed line, one entry per text line. AC-7.1: a commit ghost shows
 * its age, author, relative and absolute date, short hash, then the message's first line.
 */
export function describeMark(mark: Mark, now: number): string[] {
  const attribution = mark.attribution;
  if (attribution?.kind === "commit") {
    const { commit, age } = attribution;
    const head = `Commit -${String(age)} · ${commit.author} · ${when(commit.date, now)} · ${commit.shortHash}`;
    const subject = commit.message.split("\n", 1)[0]?.trim() ?? "";
    return subject === "" ? [head] : [head, subject];
  }
  const parts: string[] = [];
  if (mark.state === "removing") parts.push("Being removed, not committed yet");
  if (attribution !== undefined && mark.removedAt !== undefined) {
    parts.push(sourceLabel(attribution.source), when(mark.removedAt, now));
  }
  return [parts.join(" · ")];
}

/**
 * AC-8.1, AC-8.2: `⟲ 2 lines removed · External · 14 min ago`, naming the most recent
 * removal. A being-removed line with no known save is newer than every ghost.
 */
export function lensTitle(marks: readonly Mark[], now: number): string {
  const count = `⟲ ${String(marks.length)} line${marks.length === 1 ? "" : "s"} removed`;
  if (marks.some((mark) => mark.removedAt === undefined)) return `${count} · Not committed`;
  let latest: Mark | undefined;
  for (const mark of marks) {
    if (latest === undefined || (mark.removedAt ?? 0) > (latest.removedAt ?? 0)) latest = mark;
  }
  const attribution = latest?.attribution;
  if (latest?.removedAt === undefined || attribution === undefined) return count;
  const source =
    attribution.kind === "commit"
      ? `${attribution.commit.author}, commit -${String(attribution.age)}`
      : SHORT_SOURCE[attribution.source];
  return `${count} · ${source} · ${relativeTime(latest.removedAt, now)}`;
}
