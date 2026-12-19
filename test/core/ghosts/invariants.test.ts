import * as fc from "fast-check";
import { describe, expect, test } from "vitest";
import { normalizeLine } from "../../../src/core/diff/diff";
import { traceGhosts, type TracedGhost } from "../../../src/core/ghosts/trace";
import { renderView } from "../../../src/core/ghosts/view";

// T-6: fast-check generates random edit histories on every run. A shrunk failing case is
// added below as a permanent example test before the fix.
const RUNS = { numRuns: 1000 };

/** A small alphabet, so histories are full of identical and whitespace-only-different lines. */
const line: fc.Arbitrary<string> = fc.constantFrom("a", "b", "c", "d", "a  ", "b\t", "  a", "");

type Edit =
  | { kind: "insert"; at: number; lines: string[] }
  | { kind: "delete"; at: number; count: number }
  | { kind: "replace"; at: number; count: number; lines: string[] };

const edit: fc.Arbitrary<Edit> = fc.oneof(
  fc.record({
    kind: fc.constant("insert" as const),
    at: fc.nat(),
    lines: fc.array(line, { minLength: 1, maxLength: 3 }),
  }),
  fc.record({
    kind: fc.constant("delete" as const),
    at: fc.nat(),
    count: fc.integer({ min: 1, max: 3 }),
  }),
  fc.record({
    kind: fc.constant("replace" as const),
    at: fc.nat(),
    count: fc.integer({ min: 1, max: 3 }),
    lines: fc.array(line, { minLength: 1, maxLength: 3 }),
  }),
);

function apply(lines: readonly string[], edits: readonly Edit[]): string[] {
  const next = [...lines];
  for (const e of edits) {
    const at = e.at % (next.length + 1);
    if (e.kind === "insert") next.splice(at, 0, ...e.lines);
    else if (e.kind === "delete") next.splice(at, e.count);
    else next.splice(at, e.count, ...e.lines);
  }
  return next;
}

/** A history: a first version, then each later version made by a few random edits. */
const history = fc
  .tuple(
    fc.array(line, { maxLength: 10 }),
    fc.array(fc.array(edit, { minLength: 1, maxLength: 3 }), { minLength: 1, maxLength: 6 }),
  )
  .map(([first, steps]) => {
    const versions = [first];
    for (const edits of steps) versions.push(apply(versions[versions.length - 1] ?? [], edits));
    return versions;
  });

const currentOf = (chain: readonly (readonly string[])[]) => chain[chain.length - 1] ?? [];

describe("T-6 Property-based invariants", () => {
  test("T-6: invariant 1: removing ghost lines from the Lingr view yields exactly the current file", async () => {
    await fc.assert(
      fc.property(history, (chain) => {
        const current = currentOf(chain);
        const ghosts = traceGhosts(chain);
        const view = renderView(current, ghosts);
        expect(view.filter((v) => v.kind === "real").map((v) => v.text)).toEqual(current);
        expect(view.filter((v) => v.kind === "real").map((v) => v.line)).toEqual(
          current.map((_, i) => i),
        );
        // Every ghost is shown exactly once, directly after its anchor or its anchor's ghosts.
        expect(view.filter((v) => v.kind === "ghost")).toHaveLength(ghosts.length);
        let lastReal = -1;
        for (const v of view) {
          if (v.kind === "real") lastReal = v.line;
          else expect(v.ghost.anchor).toBe(lastReal);
        }
      }),
      RUNS,
    );
  });

  test("T-6: invariant 2: every ghost's text existed in an earlier version of the file", async () => {
    await fc.assert(
      fc.property(history, (chain) => {
        for (const g of traceGhosts(chain)) {
          expect(g.removedBy).toBeGreaterThan(0);
          expect(g.removedBy).toBeLessThan(chain.length);
          expect(chain[g.removedBy - 1]?.[g.line]).toBe(g.text);
        }
      }),
      RUNS,
    );
  });

  test("T-6: invariant 3: a line removed and restored with identical text at the same anchor never shows a ghost", async () => {
    await fc.assert(
      fc.property(
        history,
        fc.nat(),
        fc.nat(),
        fc.integer({ min: 1, max: 3 }),
        fc.array(fc.nat()),
        fc.array(fc.array(edit, { minLength: 1, maxLength: 3 }), { maxLength: 4 }),
        (base, pick, at, size, order, later) => {
          // Pick a version with at least one line and remove a block of 1 to 3 lines.
          const candidates = base.filter((v) => v.length > 0);
          fc.pre(candidates.length > 0);
          const version = candidates[pick % candidates.length] ?? [];
          const chain = base.slice(0, base.indexOf(version) + 1);
          const start = at % version.length;
          chain.push(version.filter((_, i) => i < start || i >= start + size));
          const removingStep = chain.length - 1;
          const removedNow = () => traceGhosts(chain).filter((g) => g.removedBy === removingStep);
          // Restore the removed lines one at a time, in a random order, each directly after
          // the anchor its ghost has at that moment: the same anchor, as the diff defines it.
          // An odd order number restores every remaining line in one step instead.
          for (let n = 0; n < Math.min(size, version.length - start); n++) {
            const ghosts = removedNow();
            const pickNext = order[n] ?? 0;
            const ghost = ghosts[pickNext % Math.max(ghosts.length, 1)];
            if (ghost === undefined) break;
            const restoring = pickNext % 2 === 1 ? ghosts : [ghost];
            const next = [...currentOf(chain)];
            // Insert from the bottom up so earlier anchors keep their indices; ghosts at one
            // anchor go back in their display order.
            for (const anchor of [...new Set(restoring.map((g) => g.anchor))].sort(
              (a, b) => b - a,
            )) {
              const texts = restoring.filter((g) => g.anchor === anchor).map((g) => g.text);
              next.splice(anchor + 1, 0, ...texts);
            }
            chain.push(next);
          }
          for (const edits of later) chain.push(apply(currentOf(chain), edits));
          expect(removedNow()).toEqual([]);
        },
      ),
      RUNS,
    );
  });

  test("T-6: invariant 3: shrunk case: two copies removed, restored one at a time, leave no ghost", () => {
    // Found by fast-check: the second restored copy may be diffed in after the first copy,
    // not at the top, so the ghost and the restore sit on different copies of L.
    expect(traceGhosts([["L", "L"], [], ["L"], ["L", "L"]])).toEqual([]);
  });

  test("T-6: invariant 4: ghosts sharing an anchor keep their original order", async () => {
    await fc.assert(
      fc.property(history, (chain) => {
        const ghosts = traceGhosts(chain);
        const byAnchor = new Map<number, TracedGhost[]>();
        for (const g of ghosts) byAnchor.set(g.anchor, [...(byAnchor.get(g.anchor) ?? []), g]);
        expect([...byAnchor.keys()]).toEqual([...byAnchor.keys()].sort((a, b) => a - b));
        for (const group of byAnchor.values()) {
          for (let i = 1; i < group.length; i++) {
            const [prev, next] = [group[i - 1], group[i]];
            if (prev === undefined || next === undefined) continue;
            // Oldest removal last; lines removed together keep their file order.
            expect(prev.removedBy).toBeGreaterThanOrEqual(next.removedBy);
            if (prev.removedBy === next.removedBy) expect(prev.line).toBeLessThan(next.line);
          }
        }
      }),
      RUNS,
    );
  });

  test("T-6: ghosts compare lines after normalization, so whitespace-only edits leave none", async () => {
    await fc.assert(
      fc.property(history, (chain) => {
        const padded = chain.map((v) => v.map((l) => `${normalizeLine(l)}  `));
        const plain = chain.map((v) => v.map(normalizeLine));
        const strip = (gs: TracedGhost[]) => gs.map((g) => [normalizeLine(g.text), g.anchor]);
        expect(strip(traceGhosts([...plain, ...padded.slice(-1)]))).toEqual(
          strip(traceGhosts(plain)),
        );
      }),
      RUNS,
    );
  });
});
