import { describe, expect, test } from "vitest";
import { diffLines, splitLines } from "../../../src/core/diff/diff";

const changed = (oldText: string, newText: string) =>
  diffLines(splitLines(oldText), splitLines(newText)).filter((c) => c.kind !== "equal");

describe("FR-13 Edge cases: whitespace", () => {
  test("AC-13.5: line-ending-only and trailing-whitespace-only changes are not changes", () => {
    expect(changed("a\nb\nc\n", "a\r\nb\r\nc\r\n")).toEqual([]);
    expect(changed("a\nb\n", "a\rb\r")).toEqual([]);
    expect(changed("a\nb\n", "a\nb")).toEqual([]);
    expect(changed("a\nb\n", "a  \nb\t\n")).toEqual([]);
    expect(changed("a \t\r\nb", "a\nb   \n")).toEqual([]);
  });

  test("AC-13.5: real changes next to whitespace-only ones are still found", () => {
    expect(changed("a\nb\nc\n", "a  \r\nB\r\nc\r\n")).toEqual([
      { kind: "removed", oldStart: 1, newStart: 1, count: 1 },
      { kind: "added", oldStart: 2, newStart: 1, count: 1 },
    ]);
  });

  test("AC-13.5: a byte-order mark is encoding, not a change, and is not part of line 1", () => {
    expect(changed("\uFEFFa\nb\n", "a\nb\n")).toEqual([]);
    expect(changed("a\nb\n", "\uFEFFa\r\nb\r\n")).toEqual([]);
    expect(splitLines("\uFEFFimport os\n")).toEqual(["import os"]);
    expect(splitLines("\uFEFF")).toEqual([""]);
  });

  test("AC-13.5: a line that keeps its byte-order mark, as in a commit's diff, equals one without", () => {
    expect(diffLines(["\uFEFFimport os", "x"], ["import os", "x"]).map((c) => c.kind)).toEqual([
      "equal",
    ]);
  });

  test("AC-13.5: leading whitespace and blank lines are real changes", () => {
    expect(changed("a\n", "  a\n")).toHaveLength(2);
    expect(changed("a\nb\n", "a\n\nb\n")).toEqual([
      { kind: "added", oldStart: 1, newStart: 1, count: 1 },
    ]);
  });

  test("AC-13.5: splitLines keeps raw text and drops only the final line ending", () => {
    expect(splitLines("")).toEqual([]);
    expect(splitLines("\n")).toEqual([""]);
    expect(splitLines("a  \r\nb\rc\n")).toEqual(["a  ", "b", "c"]);
    expect(splitLines("a\n\n")).toEqual(["a", ""]);
  });
});
