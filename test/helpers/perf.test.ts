import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { median, recordTiming } from "./perf";

describe("perf helpers", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  test("T-4: median of an odd and an even number of samples", () => {
    expect(median([30, 10, 20])).toBe(20);
    expect(median([40, 10, 30, 20])).toBe(25);
    expect(() => median([])).toThrow(/no samples/);
  });

  test("T-4: recordTiming returns the median and appends it to LINGR_PERF_LOG", async () => {
    const dir = await mkdtemp(join(tmpdir(), "lingr-perf-"));
    try {
      const log = join(dir, "timings.jsonl");
      vi.stubEnv("LINGR_PERF_LOG", log);
      expect(await recordTiming("P-3", [5, 1, 3])).toBe(3);
      expect(await recordTiming("P-7", [2, 4])).toBe(3);
      const entries = (await readFile(log, "utf8"))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as unknown);
      expect(entries).toEqual([
        { id: "P-3", medianMs: 3, runs: 3, platform: process.platform },
        { id: "P-7", medianMs: 3, runs: 2, platform: process.platform },
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("T-4: recordTiming writes nothing without LINGR_PERF_LOG", async () => {
    vi.stubEnv("LINGR_PERF_LOG", "");
    expect(await recordTiming("P-3", [1])).toBe(1);
  });
});
