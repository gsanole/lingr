// Timing helpers for performance tests (T-4): budgets are checked against the median of
// repeated runs, and medians are appended to LINGR_PERF_LOG (JSON lines) for the trend log.
import { appendFile } from "node:fs/promises";

export function median(samples: readonly number[]): number {
  if (samples.length === 0) throw new Error("median of no samples");
  const sorted = [...samples].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle] ?? 0;
  return sorted.length % 2 === 1 ? upper : ((sorted[middle - 1] ?? 0) + upper) / 2;
}

export async function recordTiming(id: string, samples: readonly number[]): Promise<number> {
  const value = median(samples);
  const log = process.env.LINGR_PERF_LOG;
  if (log) {
    const entry = { id, medianMs: value, runs: samples.length, platform: process.platform };
    await appendFile(log, `${JSON.stringify(entry)}\n`);
  }
  return value;
}
