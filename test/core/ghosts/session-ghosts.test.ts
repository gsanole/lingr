import { describe, expect, test } from "vitest";
import { sessionGhosts, type Snapshot } from "../../../src/core/ghosts/session";

const MINUTE = 60_000;
const NOW = Date.UTC(2026, 0, 1, 12, 0);

/** A snapshot taken `minutesAgo` before NOW; lines are space-separated. */
const snap = (lines: string, minutesAgo: number, source: Snapshot["source"] = "you"): Snapshot => ({
  text: lines.split(" ").join("\n") + "\n",
  time: NOW - minutesAgo * MINUTE,
  source,
});

describe("FR-3 Session ghosts", () => {
  test("AC-3.1: a line in snapshot A missing from the next snapshot B, taken within the session look-back, is a session ghost", () => {
    const snapshots = [snap("a L b", 30), snap("a b", 20, "external")];
    expect(sessionGhosts(snapshots, "a\nb\n", { now: NOW, lookbackMinutes: 60 })).toEqual([
      {
        text: "L",
        anchor: 0,
        removedAt: NOW - 20 * MINUTE,
        attribution: { kind: "session", source: "external" },
      },
    ]);
  });

  test("AC-3.1: each removing snapshot labels its own ghosts, placed in the current file", () => {
    const snapshots = [
      snap("a L b M c", 30),
      snap("a b M c", 20, "you"),
      snap("a b c", 10, "external"),
    ];
    const ghosts = sessionGhosts(snapshots, "n\na\nb\nc\n", { now: NOW, lookbackMinutes: 60 });
    expect(ghosts.map((g) => [g.text, g.anchor, g.attribution])).toEqual([
      ["L", 1, { kind: "session", source: "you" }],
      ["M", 2, { kind: "session", source: "external" }],
    ]);
  });

  test("AC-3.1: lines removed only in the unsaved current text are not session ghosts", () => {
    const snapshots = [snap("a b", 20), snap("a b c", 10)];
    expect(sessionGhosts(snapshots, "a\nc\n", { now: NOW, lookbackMinutes: 60 })).toEqual([]);
  });

  test("AC-3.2: a session ghost whose removing snapshot is older than the look-back is not shown", () => {
    const snapshots = [snap("a L b M c", 90), snap("a b M c", 61), snap("a b c", 60)];
    const texts = (lookbackMinutes: number) =>
      sessionGhosts(snapshots, "a\nb\nc\n", { now: NOW, lookbackMinutes }).map((g) => g.text);
    // L was removed 61 minutes ago and M exactly 60 minutes ago.
    expect(texts(60)).toEqual(["M"]);
    expect(texts(61)).toEqual(["L", "M"]);
    expect(texts(59)).toEqual([]);
  });

  test("AC-3.2: a ghost hidden by the look-back still moves the anchors of newer ghosts", () => {
    // b is removed long ago; x, anchored on c, is removed recently and is still shown.
    const snapshots = [snap("a b c x", 120), snap("a c x", 100), snap("a c", 5)];
    const ghosts = sessionGhosts(snapshots, "a\nc\n", { now: NOW, lookbackMinutes: 60 });
    expect(ghosts.map((g) => `${g.text}@${String(g.anchor)}`)).toEqual(["x@1"]);
  });
  describe("AC-3.3", () => {
    /** Session ghosts as "text@anchor" for snapshots one minute apart; the last is current. */
    const ghostsOf = (...versions: string[]) => {
      const snapshots = versions.map((v, i) => snap(v, versions.length - i));
      const current = snapshots[snapshots.length - 1]?.text ?? "";
      return sessionGhosts(snapshots, current, { now: NOW, lookbackMinutes: 60 }).map(
        (g) => `${g.text}@${String(g.anchor)}`,
      );
    };

    test("AC-3.3: a line removed and restored with identical text at the same anchor shows no ghost", () => {
      expect(ghostsOf("a L b", "a b", "a L b")).toEqual([]);
      // Restored after other edits moved its anchor.
      expect(ghostsOf("a L b", "a b", "n a b", "n a L b")).toEqual([]);
      // Restored with only trailing whitespace changed (AC-13.5).
      expect(ghostsOf("a L b", "a b", "a L\t b")).toEqual([]);
    });

    test("AC-3.3: a restore among identical neighbours cancels the ghost wherever the diff puts it", () => {
      expect(ghostsOf("a L L b", "a L b", "a L L b")).toEqual([]);
      expect(ghostsOf("a L L L b", "a L b", "a L L L b")).toEqual([]);
      expect(ghostsOf("L L", "L", "L L")).toEqual([]);
    });

    test("AC-3.3: only the restored lines lose their ghosts", () => {
      expect(ghostsOf("a x y b", "a b", "a y b")).toEqual(["x@0"]);
      // Restored at a different anchor: the ghost stays where the line was removed.
      expect(ghostsOf("a L b c", "a b c", "a b L c")).toEqual(["L@0"]);
      // Restored with different text: the ghost stays.
      expect(ghostsOf("a L b", "a b", "a L2 b")).toEqual(["L@0"]);
    });

    test("AC-3.3: a restore cancels the most recent matching removal", () => {
      // L is removed twice at anchor a; restoring it once leaves the older ghost.
      expect(ghostsOf("a L b", "a b", "a L L b", "a L b", "a b", "a L b")).toEqual(["L@0"]);
    });
  });
  test.todo("AC-3.4: a removal in both snapshots and a commit shows only the commit ghost");
});
