import { describe, expect, test } from "vitest";
import { combineGhosts } from "../../../src/core/ghosts/combine";
import { traceGhosts } from "../../../src/core/ghosts/trace";
import type { Ghost } from "../../../src/core/model";

/** Each version is written as a space-separated list of lines, oldest first. */
const history = (...versions: string[]) => versions.map((v) => (v === "" ? [] : v.split(" ")));

/** Ghosts as "text@anchor", in display order. The anchor is the current-file line index. */
const ghosts = (...versions: string[]) =>
  traceGhosts(history(...versions)).map((g) => `${g.text}@${String(g.anchor)}`);

/** The anchor of the only ghost with this text. */
const anchorOf = (text: string, ...versions: string[]) => {
  const found = traceGhosts(history(...versions)).filter((g) => g.text === text);
  expect(found).toHaveLength(1);
  return found[0]?.anchor;
};

describe("FR-5 Ghost placement", () => {
  test("AC-5.1: a ghost follows its anchor line when later edits move it", () => {
    // x is removed after b; then two lines are inserted above b.
    expect(ghosts("a b x c", "a b c", "n m a b c")).toEqual(["x@3"]);
    // x is removed after b; then lines are inserted below b, which do not move it.
    expect(ghosts("a b x c", "a b c", "a b n c")).toEqual(["x@1"]);
    // x is removed after b; then b moves up because a, above it, is removed.
    expect(ghosts("z a b x", "z a b", "z b")).toEqual(["a@0", "x@1"]);
  });

  test("AC-5.1: a ghost removed in the last version anchors on the line before it", () => {
    expect(ghosts("a x b", "a b")).toEqual(["x@0"]);
    expect(ghosts("a b x", "a b")).toEqual(["x@1"]);
  });

  test("AC-5.2: a ghost whose anchor was removed attaches to the next surviving line above", () => {
    // x is removed after b; then b itself is removed, so x moves up to a.
    expect(anchorOf("x", "a b x c", "a b c", "a c")).toBe(0);
    // b is removed together with the lines above it, down to a.
    expect(anchorOf("x", "a p q b x", "a p q b", "a")).toBe(0);
    // The anchor is removed one line at a time; x keeps moving up.
    expect(anchorOf("x", "a b c x", "a b c", "a b", "a")).toBe(0);
    // b is replaced; x moves to a, not to the line that replaced b.
    expect(anchorOf("x", "a b x c", "a b c", "a B c")).toBe(0);
    // After moving up, x still follows its new anchor when it moves.
    expect(anchorOf("x", "a b x c", "a b c", "a c", "n a c")).toBe(1);
  });
  test("AC-5.3: a ghost with no surviving line above appears at the top of the file", () => {
    // x is the first line when it is removed.
    expect(anchorOf("x", "x a b", "a b")).toBe(-1);
    // x's anchor a is the first line and is later removed.
    expect(anchorOf("x", "a x b", "a b", "b")).toBe(-1);
    // Lines inserted above later do not pull x off the top.
    expect(anchorOf("x", "x a", "a", "n a")).toBe(-1);
    // Every line is removed, so the current file is empty.
    expect(anchorOf("x", "a x", "a", "")).toBe(-1);
  });
  test("AC-5.4: ghosts sharing an anchor keep their original order, oldest removal last", () => {
    // Lines removed together keep their file order.
    expect(ghosts("a x y z b", "a b")).toEqual(["x@0", "y@0", "z@0"]);
    // Two removals after the same anchor: the newer one first, the oldest last.
    expect(ghosts("a x b", "a b", "a y b", "a b")).toEqual(["y@0", "x@0"]);
    // A removed anchor joins the ghosts it carried; the older ghost x stays last.
    expect(ghosts("a b x", "a b", "a")).toEqual(["b@0", "x@0"]);
    // Three removals at the top of the file.
    expect(ghosts("p q a", "a", "r a", "a", "s t a", "a")).toEqual([
      "s@-1",
      "t@-1",
      "r@-1",
      "p@-1",
      "q@-1",
    ]);
    // Ghosts at different anchors are listed by anchor.
    expect(ghosts("a x b y c", "a b c")).toEqual(["x@0", "y@1"]);
  });

  test("AC-5.4: session and commit ghosts at one anchor are ordered by removal time, oldest last", () => {
    const ghost = (text: string, anchor: number, removedAt: number, commit: boolean): Ghost => ({
      text,
      anchor,
      removedAt,
      attribution: commit
        ? {
            kind: "commit",
            age: 1,
            commit: { hash: "h", shortHash: "h", author: "A", date: removedAt, message: "m" },
          }
        : { kind: "session", source: "you" },
    });
    const combined = combineGhosts(
      [ghost("c1", 0, 10, true), ghost("c2", 0, 10, true), ghost("c3", 1, 50, true)],
      [ghost("s1", 0, 30, false), ghost("s2", 0, 5, false), ghost("s3", -1, 1, false)],
      "a\nb\n",
    );
    expect(combined.map((g) => g.text)).toEqual(["s3", "s1", "c1", "c2", "s2", "c3"]);
  });
});
