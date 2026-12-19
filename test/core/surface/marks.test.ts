import { describe, expect, test } from "vitest";
import type { Ghost } from "../../../src/core/model";
import { fileMarks, lensGroups, type Mark, workingChanges } from "../../../src/core/surface/marks";

const NOW = Date.UTC(2026, 11, 19, 12);
const MINUTE = 60_000;

const session = (text: string, anchor: number, ago: number, source: "you" | "external"): Ghost => ({
  text,
  anchor,
  removedAt: NOW - ago,
  attribution: { kind: "session", source },
});

const removing = (text: string, anchor: number): Mark => ({ state: "removing", text, anchor });

describe("FR-1 Incoming lines (core)", () => {
  test("AC-1.1: a line added since HEAD is incoming", () => {
    expect(workingChanges("a\nc\n", "a\nb\nc\n").incoming).toEqual([1]);
  });

  test("AC-1.1: a changed line is incoming, and its old text is being removed", () => {
    expect(workingChanges("a\nb\nc\n", "a\nB\nc\n")).toEqual({
      incoming: [1],
      removing: [{ text: "b", anchor: 0 }],
    });
  });

  test("AC-1.2: a file equal to HEAD has nothing incoming or being removed", () => {
    expect(workingChanges("a\nb\n", "a\nb\n")).toEqual({ incoming: [], removing: [] });
  });

  test("AC-1.3: every line of a file HEAD does not have is incoming", () => {
    expect(workingChanges(undefined, "x\ny\nz")).toEqual({ incoming: [0, 1, 2], removing: [] });
  });

  test("AC-1.3: an empty new file has no incoming lines", () => {
    expect(workingChanges(undefined, "")).toEqual({ incoming: [], removing: [] });
  });

  test("AC-13.5: line-ending-only and trailing-whitespace-only changes are not incoming", () => {
    expect(workingChanges("a\nb\n", "a  \r\nb\r\n")).toEqual({ incoming: [], removing: [] });
  });
});

describe("FR-2 Being-removed lines (core)", () => {
  test("AC-2.1: a line deleted since HEAD is being removed, after the line above it", () => {
    expect(workingChanges("a\nb\nc\n", "a\nc\n").removing).toEqual([{ text: "b", anchor: 0 }]);
  });

  test("AC-2.1: a deleted first line is placed at the top of the file", () => {
    expect(workingChanges("a\nb\n", "b\n").removing).toEqual([{ text: "a", anchor: -1 }]);
  });

  test("AC-2.1: a being-removed line takes the source and time of the save that removed it", () => {
    const working = workingChanges("a\nb\nc\n", "a\nc\n");
    const ghost = session("b", 0, 5 * MINUTE, "external");

    expect(fileMarks([ghost], working, "a\nc\n")).toEqual([
      {
        state: "removing",
        text: "b",
        anchor: 0,
        removedAt: ghost.removedAt,
        attribution: ghost.attribution,
      },
    ]);
  });

  test("AC-2.1: the most recent matching save is the one credited", () => {
    const working = workingChanges("a\nb\nc\n", "a\nc\n");
    const older = session("b", 0, 30 * MINUTE, "you");
    const newer = session("b", 0, 5 * MINUTE, "external");

    const marks = fileMarks([older, newer], working, "a\nc\n");

    expect(marks).toEqual([
      { ...removing("b", 0), removedAt: newer.removedAt, attribution: newer.attribution },
      { state: "ghost", ...older },
    ]);
  });

  test("AC-2.1: a session ghost of other text or another place stays a ghost", () => {
    const working = workingChanges("a\nb\nc\n", "a\nc\n");
    const otherText = session("z", 0, MINUTE, "you");
    const otherPlace = session("b", 1, MINUTE, "you");

    expect(fileMarks([otherText, otherPlace], working, "a\nc\n")).toEqual([
      removing("b", 0),
      { state: "ghost", ...otherText },
      { state: "ghost", ...otherPlace },
    ]);
  });

  test("AC-2.1: a match is found across identical neighbouring lines", () => {
    const working = workingChanges("x\nx\nx\n", "x\nx\n");
    const ghost = session("x", 0, MINUTE, "you");

    expect(fileMarks([ghost], working, "x\nx\n")).toEqual([
      {
        ...removing("x", working.removing[0]?.anchor ?? Number.NaN),
        removedAt: ghost.removedAt,
        attribution: ghost.attribution,
      },
    ]);
  });

  test("AC-5.4: at one anchor, being-removed lines come first, then ghosts newest first", () => {
    const working = workingChanges("a\nb\nc\n", "a\nc\n");
    const commit: Ghost = {
      text: "old",
      anchor: 0,
      removedAt: NOW - 60 * MINUTE,
      attribution: {
        kind: "commit",
        commit: { hash: "h", shortHash: "h", author: "A", date: NOW - 60 * MINUTE, message: "m" },
        age: 1,
      },
    };
    const recent = session("q", 0, MINUTE, "you");

    expect(fileMarks([commit, recent], working, "a\nc\n").map((m) => m.text)).toEqual([
      "b",
      "q",
      "old",
    ]);
  });
});

describe("FR-8 CodeLens positions (core)", () => {
  const ghost = (anchor: number, text = "g"): Mark => ({ ...removing(text, anchor) });

  test("AC-8.1: marks at one anchor get one lens above the next line", () => {
    expect(lensGroups([ghost(1, "p"), ghost(1, "q")], 5)).toEqual([
      { line: 2, marks: [ghost(1, "p"), ghost(1, "q")] },
    ]);
  });

  test("AC-8.1: marks at the top of the file go above the first line", () => {
    expect(lensGroups([ghost(-1)], 3)).toEqual([{ line: 0, marks: [ghost(-1)] }]);
  });

  test("AC-8.1: marks after the last line go above the last line, merged with its own", () => {
    expect(lensGroups([ghost(1, "p"), ghost(2, "q")], 3)).toEqual([
      { line: 2, marks: [ghost(1, "p"), ghost(2, "q")] },
    ]);
  });

  test("AC-8.4: lenses stay inside the document, an empty one included", () => {
    expect(lensGroups([ghost(-1, "p"), ghost(4, "q")], 0)).toEqual([
      { line: 0, marks: [ghost(-1, "p"), ghost(4, "q")] },
    ]);
  });

  test("AC-8.1: separate anchors get separate lenses, in line order", () => {
    expect(lensGroups([ghost(3), ghost(0)], 10).map((group) => group.line)).toEqual([1, 4]);
  });
});
