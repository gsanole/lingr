import { describe, expect, test } from "vitest";
import { skipReason } from "../../src/core/limits";

describe("P-6 Size limit", () => {
  test("P-6: files over 10,000 lines are skipped, and finding that out is cheap", () => {
    const huge = "some_line = 1\n".repeat(200_000);
    const started = performance.now();
    const skip = skipReason(huge);
    const ms = performance.now() - started;
    expect(skip).toEqual({ kind: "too-long", lines: 200_000 });
    // Counting 200,000 lines must not cost what working the file out would.
    expect(ms).toBeLessThan(50);
  });
});
