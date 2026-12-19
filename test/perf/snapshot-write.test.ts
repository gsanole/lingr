import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { SnapshotStore } from "../../src/core/snapshots/store";
import { recordTiming } from "../helpers/perf";

// T-4 timing test: the median of 20 runs on fixed 1,000 / 5,000 / 10,000-line files.
const RUNS = 20;
const BUDGET_MS = 50;
const SIZES = [1_000, 5_000, 10_000];

/** A source file of `count` lines; `run` changes its first line so every save is new. */
function sourceFile(count: number, run: number): string {
  const lines = [`# run ${String(run)}`];
  for (let i = 1; i < count; i++) {
    lines.push(`    total_${String(i)} = compute(values[${String(i)}], factor=${String(i % 97)})`);
  }
  return `${lines.join("\n")}\n`;
}

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "lingr-perf-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("P-3 Snapshot write time", () => {
  for (const size of SIZES) {
    test(`P-3: writing one snapshot takes at most 50 ms (median of 20 runs, ${size.toLocaleString("en-US")} lines)`, async () => {
      const store = new SnapshotStore(root);
      const files = Array.from({ length: RUNS }, (_, run) => sourceFile(size, run));
      const samples: number[] = [];
      for (const [run, content] of files.entries()) {
        const start = performance.now();
        await store.write("src/payments.py", content, { time: run, source: "you" });
        samples.push(performance.now() - start);
      }

      expect(await readdir(join(root, ".lingr", "objects"))).toHaveLength(RUNS);
      const medianMs = await recordTiming(`P-3 ${String(size)} lines`, samples);
      expect(medianMs, `median ${medianMs.toFixed(1)} ms`).toBeLessThanOrEqual(BUDGET_MS);
    });
  }
});
