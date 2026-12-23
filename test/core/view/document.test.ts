import * as fc from "fast-check";
import { describe, expect, test } from "vitest";
import { traceGhosts } from "../../../src/core/ghosts/trace";
import type { Ghost } from "../../../src/core/model";
import { fileMarks, type Mark, workingChanges } from "../../../src/core/surface/marks";
import {
  ageLabel,
  barWeight,
  headerText,
  lineMapping,
  realLineOf,
  renderLingrView,
  viewLineOf,
} from "../../../src/core/view/document";

const MINUTE = 60_000;
const NOW = Date.UTC(2026, 11, 19, 12);
const LOOKBACK = { sessionLookbackMinutes: 60, commitLookback: 2 };

const commit = (age: number): Mark => ({
  state: "ghost",
  text: `commit ${String(age)}`,
  anchor: 0,
  removedAt: NOW - age * 24 * 60 * MINUTE,
  attribution: {
    kind: "commit",
    commit: { hash: "h", shortHash: "h", author: "Dana", date: NOW, message: "m" },
    age,
  },
});

const session = (minutesAgo: number, anchor = 0): Mark => ({
  state: "ghost",
  text: `session ${String(minutesAgo)}`,
  anchor,
  removedAt: NOW - minutesAgo * MINUTE,
  attribution: { kind: "session", source: "you" },
});

const removing = (text: string, anchor: number): Mark => ({ state: "removing", text, anchor });

describe("FR-9 Lingr view document", () => {
  test("AC-9.2: the view holds the header, real lines, being-removed lines and ghosts in place", () => {
    const doc = renderLingrView({
      lines: ["a", "b", "c"],
      incoming: [1],
      marks: [removing("gone", 0), session(5, 0), session(5, -1)],
      ...LOOKBACK,
    });

    expect(doc.text.split("\n")).toEqual([
      headerText(LOOKBACK),
      "session 5",
      "a",
      "gone",
      "session 5",
      "b",
      "c",
    ]);
    expect(doc.lines.map((line) => line.kind)).toEqual([
      "header",
      "ghost",
      "real",
      "removing",
      "ghost",
      "real",
      "real",
    ]);
    expect(doc.lines.filter((line) => line.kind === "real").map((l) => l.incoming)).toEqual([
      false,
      true,
      false,
    ]);
  });

  test("AC-9.2: an empty file shows only its header and ghosts", () => {
    const doc = renderLingrView({ lines: [], incoming: [], marks: [session(1, -1)], ...LOOKBACK });

    expect(doc.text).toBe(`${headerText(LOOKBACK)}\nsession 1`);
  });

  test("AC-9.4: the header shows both look-backs and how to change them", () => {
    expect(headerText({ sessionLookbackMinutes: 60, commitLookback: 2 })).toBe(
      "⟲ Lingr · Session ghosts: last 60 min · Commit ghosts: last 2 commits · Click here to change",
    );
    expect(headerText({ sessionLookbackMinutes: 0, commitLookback: 1 })).toBe(
      "⟲ Lingr · Session ghosts: off · Commit ghosts: last 1 commit · Click here to change",
    );
    expect(headerText({ sessionLookbackMinutes: 1, commitLookback: 0 })).toBe(
      "⟲ Lingr · Session ghosts: last 1 min · Commit ghosts: off · Click here to change",
    );
  });

  test.each([
    [commit(1), "-1"],
    [commit(3), "-3"],
    [session(0.5), "0m"],
    [session(14), "14m"],
    [session(59), "59m"],
    [session(60), "1h"],
    [session(23 * 60 + 59), "23h"],
    [session(24 * 60), "1d"],
    [session(-5), "0m"],
  ])("AC-9.2: the age label of %j is %s", (mark, label) => {
    expect(ageLabel(mark, NOW)).toBe(label);
  });

  test("AC-9.2: being-removed lines have no age label", () => {
    expect(ageLabel(removing("x", 0), NOW)).toBeUndefined();
  });

  test.each([
    [commit(1), 3],
    [commit(2), 2],
    [commit(3), 1],
    [commit(10), 1],
    [session(0), 3],
    [session(19), 3],
    [session(20), 2],
    [session(39), 2],
    [session(40), 1],
    [session(600), 1],
  ])("AC-9.2: older ghosts get a thinner bar: %j weighs %i", (mark, weight) => {
    expect(barWeight(mark, NOW, LOOKBACK.sessionLookbackMinutes)).toBe(weight);
  });

  test("AC-9.2: with no session look-back to measure against, a session ghost's bar is full", () => {
    expect(barWeight(session(30), NOW, 0)).toBe(3);
  });

  test("AC-9.3: real lines map to their view lines and back", () => {
    const doc = renderLingrView({
      lines: ["a", "b", "c"],
      incoming: [],
      marks: [session(1, -1), removing("x", 0), removing("y", 0)],
      ...LOOKBACK,
    });
    // header, ghost, a, x, y, b, c

    expect([0, 1, 2].map((line) => viewLineOf(doc, line))).toEqual([2, 5, 6]);
    expect([0, 1, 2, 3, 4, 5, 6].map((line) => realLineOf(doc, line))).toEqual([
      0, 0, 0, 1, 1, 1, 2,
    ]);
    expect(viewLineOf(doc, 99)).toBe(6);
    expect(realLineOf(doc, 99)).toBe(2);
  });

  test("AC-9.3: a view with no real lines maps everything to the top", () => {
    const doc = renderLingrView({ lines: [], incoming: [], marks: [], ...LOOKBACK });

    expect(viewLineOf(doc, 3)).toBe(0);
    expect(realLineOf(doc, 3)).toBe(0);
  });
});

const line: fc.Arbitrary<string> = fc.constantFrom("a", "b", "c", "a  ", "", "\tb");
const version = fc.array(line, { maxLength: 8 });

describe("AC-9.3 Scroll sync through unsaved edits", () => {
  test("AC-9.3: lines map between the text the view shows and the editor's unsaved text", () => {
    const saved = ["a", "b", "c", "d", "e"];
    // Two lines typed above b and not saved yet, and d changed.
    const typed = ["a", "new1", "new2", "b", "c", "D", "e"];

    expect(lineMapping(typed, saved)).toEqual([0, 1, 1, 1, 2, 3, 4]);
    expect(lineMapping(saved, typed)).toEqual([0, 3, 4, 5, 6]);
    expect(lineMapping(saved, saved)).toEqual([0, 1, 2, 3, 4]);
    expect(lineMapping(["x"], [])).toEqual([0]);
    expect(lineMapping(["a", "X", "Y", "b"], ["a", "P", "Q", "b"])).toEqual([0, 1, 2, 3]);
    expect(lineMapping(["a", "X", "Y", "Z", "b"], ["a", "P", "b"])).toEqual([0, 1, 2, 2, 2]);
  });

  test("AC-9.3: every line maps inside the other text, in order, and lines both share map to each other", async () => {
    const lines = fc.array(fc.constantFrom("a", "b", "c", "d", "e"), { maxLength: 30 });
    await fc.assert(
      fc.property(lines, lines, (from, to) => {
        const map = lineMapping(from, to);
        expect(map).toHaveLength(from.length);
        for (const [i, line] of map.entries()) {
          expect(line).toBeGreaterThanOrEqual(0);
          expect(line).toBeLessThanOrEqual(Math.max(0, to.length - 1));
          if (i > 0) expect(line).toBeGreaterThanOrEqual(map[i - 1] ?? 0);
        }
        expect(lineMapping(from, from)).toEqual(from.map((_, i) => i));
      }),
    );
  });
});

describe("T-6 Invariant 1 against the rendered Lingr view", () => {
  test("T-6: invariant 1: removing ghost and being-removed lines from the rendered view yields exactly the current file", async () => {
    await fc.assert(
      fc.property(fc.array(version, { minLength: 2, maxLength: 6 }), version, (chain, head) => {
        const current = chain[chain.length - 1] ?? [];
        const ghosts: Ghost[] = traceGhosts(chain).map((g) => ({
          text: g.text,
          anchor: g.anchor,
          removedAt: NOW - g.removedBy * MINUTE,
          attribution: { kind: "session", source: "you" },
        }));
        const text = current.join("\n");
        const working = workingChanges(head.join("\n"), text);
        const doc = renderLingrView({
          lines: current,
          incoming: working.incoming,
          marks: fileMarks(ghosts, working, text),
          ...LOOKBACK,
        });

        const rendered = doc.text.split("\n");
        expect(rendered).toHaveLength(doc.lines.length);
        const real = rendered.filter((_, i) => doc.lines[i]?.kind === "real");
        expect(real).toEqual(current);
        expect(rendered[0]).toBe(headerText(LOOKBACK));
      }),
      { numRuns: 1000 },
    );
  });
});
