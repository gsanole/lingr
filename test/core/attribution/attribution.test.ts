import { describe, expect, test } from "vitest";
import {
  absoluteDate,
  describeMark,
  lensTitle,
  relativeTime,
} from "../../../src/core/attribution/describe";
import type { CommitInfo } from "../../../src/core/model";
import type { Mark } from "../../../src/core/surface/marks";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
// Local time, as the hover shows it.
const NOW = new Date(2026, 11, 19, 12, 0).getTime();

const commit: CommitInfo = {
  hash: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
  shortHash: "a1b2c3d",
  author: "Dana Reyes",
  date: new Date(2026, 11, 16, 9, 5).getTime(),
  message: "Drop the legacy parser\n\nIt was replaced by the streaming one.",
};

const commitGhost = (age: number, removedAt = commit.date): Mark => ({
  state: "ghost",
  text: "parse_legacy()",
  anchor: 3,
  removedAt,
  attribution: { kind: "commit", commit: { ...commit, date: removedAt }, age },
});

const sessionGhost = (source: "you" | "external", removedAt: number): Mark => ({
  state: "ghost",
  text: "old()",
  anchor: 3,
  removedAt,
  attribution: { kind: "session", source },
});

describe("FR-7 Attribution: commits", () => {
  test("AC-7.1: commit ghosts carry author name, relative and absolute date, short hash and first message line", () => {
    const lines = describeMark(commitGhost(1), NOW);

    expect(lines).toEqual([
      "Commit -1 · Dana Reyes · 3 days ago (2026-12-16 09:05) · a1b2c3d",
      "Drop the legacy parser",
    ]);
    expect(lines.join("\n")).not.toContain("streaming");
  });

  test("AC-7.1: the short hash is git's own, whatever the hash format", () => {
    const sha256 = {
      ...commit,
      hash: "f".repeat(64),
      shortHash: "fffffff",
    };
    const mark: Mark = {
      ...commitGhost(2),
      attribution: { kind: "commit", commit: sha256, age: 2 },
    };

    expect(describeMark(mark, NOW)[0]).toBe(
      "Commit -2 · Dana Reyes · 3 days ago (2026-12-16 09:05) · fffffff",
    );
  });

  test("AC-7.1: a commit with an empty message shows no message line", () => {
    const mark: Mark = {
      ...commitGhost(1),
      attribution: { kind: "commit", commit: { ...commit, message: "" }, age: 1 },
    };

    expect(describeMark(mark, NOW)).toHaveLength(1);
  });

  test("AC-7.2: a session ghost removed in the editor says You or in-editor tool, and when", () => {
    expect(describeMark(sessionGhost("you", NOW - 14 * MINUTE), NOW)).toEqual([
      "You or in-editor tool · 14 min ago (2026-12-19 11:46)",
    ]);
  });

  test("AC-7.3: a session ghost removed on disk says External (agent or tool), and when", () => {
    expect(describeMark(sessionGhost("external", NOW - 2 * HOUR), NOW)).toEqual([
      "External (agent or tool) · 2 h ago (2026-12-19 10:00)",
    ]);
  });

  test("AC-2.1: a being-removed line says it is not committed, and who removed it when known", () => {
    const unknown: Mark = { state: "removing", text: "x", anchor: 0 };
    const known: Mark = {
      state: "removing",
      text: "x",
      anchor: 0,
      removedAt: NOW - 5 * MINUTE,
      attribution: { kind: "session", source: "external" },
    };

    expect(describeMark(unknown, NOW)).toEqual(["Being removed, not committed yet"]);
    expect(describeMark(known, NOW)).toEqual([
      "Being removed, not committed yet · External (agent or tool) · 5 min ago (2026-12-19 11:55)",
    ]);
  });
});

describe("FR-7 Attribution: times", () => {
  test.each([
    [0, "just now"],
    [59_999, "just now"],
    [MINUTE, "1 min ago"],
    [59 * MINUTE, "59 min ago"],
    [HOUR, "1 h ago"],
    [23 * HOUR + 59 * MINUTE, "23 h ago"],
    [DAY, "1 day ago"],
    [29 * DAY, "29 days ago"],
    [30 * DAY, "1 month ago"],
    [364 * DAY, "12 months ago"],
    [365 * DAY, "1 year ago"],
    [800 * DAY, "2 years ago"],
  ])("AC-7.1: %i ms ago reads %s", (ago, text) => {
    expect(relativeTime(NOW - ago, NOW)).toBe(text);
  });

  test("AC-7.1: a time in the future, from a clock that moved back, reads just now", () => {
    expect(relativeTime(NOW + HOUR, NOW)).toBe("just now");
  });

  test("AC-7.1: the absolute date is local, with zero-padded fields", () => {
    expect(absoluteDate(new Date(2026, 0, 2, 3, 4).getTime())).toBe("2026-01-02 03:04");
  });
});

describe("FR-8 CodeLens titles", () => {
  test("AC-8.1: one line removed by an agent", () => {
    expect(lensTitle([sessionGhost("external", NOW - 14 * MINUTE)], NOW)).toBe(
      "⟲ 1 line removed · External · 14 min ago",
    );
  });

  test("AC-8.2: mixed ages are summarized by count and the most recent source and time", () => {
    const marks = [
      commitGhost(2, NOW - 5 * DAY),
      sessionGhost("you", NOW - 3 * MINUTE),
      commitGhost(1, NOW - DAY),
    ];

    expect(lensTitle(marks, NOW)).toBe("⟲ 3 lines removed · You · 3 min ago");
  });

  test("AC-8.2: a commit as the most recent removal names its author and age", () => {
    expect(lensTitle([commitGhost(2, NOW - 5 * DAY), commitGhost(1, NOW - DAY)], NOW)).toBe(
      "⟲ 2 lines removed · Dana Reyes, commit -1 · 1 day ago",
    );
  });

  test("AC-8.1: being-removed lines are newer than any ghost; without a known source they say not committed", () => {
    const removing: Mark = { state: "removing", text: "x", anchor: 3 };

    expect(lensTitle([sessionGhost("external", NOW - MINUTE), removing], NOW)).toBe(
      "⟲ 2 lines removed · Not committed",
    );
  });

  test("AC-8.1: a being-removed line with a known source shows it", () => {
    const removing: Mark = {
      state: "removing",
      text: "x",
      anchor: 3,
      removedAt: NOW - 2 * MINUTE,
      attribution: { kind: "session", source: "external" },
    };

    expect(lensTitle([commitGhost(1, NOW - DAY), removing], NOW)).toBe(
      "⟲ 2 lines removed · External · 2 min ago",
    );
  });
});
