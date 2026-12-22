import * as fc from "fast-check";
import { describe, expect, test } from "vitest";
import { splitLines } from "../../src/core/diff/diff";
import { contentProblem } from "../../src/core/eligibility";
import { lineCount, MAX_LINES, skipReason } from "../../src/core/limits";

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

describe("FR-13 Edge cases: binary files", () => {
  test("AC-13.2: Lingr does nothing for a binary file", () => {
    // Nothing is snapshotted (S-5) and nothing is shown for it.
    expect(contentProblem(bytes("PNG\u0000\u0001\u0002"))).toBe("binary");
    expect(skipReason("PNG\u0000\u0001\u0002")).toEqual({ kind: "binary" });
  });

  test("AC-13.2: a file whose bytes are binary is skipped, even when the editor decodes it as text", () => {
    // UTF-16: VS Code shows the text, but its bytes hold NULs, so git and the snapshots call it binary.
    const utf16 = Buffer.concat([
      Buffer.from([0xff, 0xfe]),
      Buffer.from("hello\nworld\n", "utf16le"),
    ]);

    expect(skipReason("hello\nworld\n", utf16)).toEqual({ kind: "binary" });
    expect(skipReason("hello\nworld\n", Buffer.from("hello\nworld\n"))).toBeUndefined();
    expect(skipReason("hello\n", Buffer.from(`${"a".repeat(8000)}\u0000`))).toBeUndefined();
  });

  test("AC-13.2: text is not binary, and a NUL past the first 8,000 characters is not looked for", () => {
    expect(skipReason("plain text\n")).toBeUndefined();
    expect(skipReason(`${"a".repeat(8000)}\u0000`)).toBeUndefined();
    expect(contentProblem(bytes("plain text\n"))).toBeUndefined();
  });
});

describe("FR-13 Edge cases: long files", () => {
  test("AC-13.3: a file over 10,000 lines is skipped, with its line count", () => {
    expect(MAX_LINES).toBe(10_000);
    expect(skipReason("x\n".repeat(10_000))).toBeUndefined();
    expect(skipReason("x\n".repeat(10_001))).toEqual({ kind: "too-long", lines: 10_001 });
    expect(skipReason(`${"x\n".repeat(10_000)}x`)).toEqual({ kind: "too-long", lines: 10_001 });
  });

  test("AC-13.3: a file over 10,000 lines is never snapshotted", () => {
    expect(contentProblem(bytes("x\r\n".repeat(10_000)))).toBeUndefined();
    expect(contentProblem(bytes("x\r\n".repeat(10_001)))).toBe("too-long");
  });

  test("AC-13.3: lines are counted as the diff engine splits them, for text and for bytes", async () => {
    const text = fc.stringMatching(/^[ab\r\n]{0,40}$/);
    await fc.assert(
      fc.property(text, (t) => {
        expect(lineCount(t)).toBe(splitLines(t).length);
        expect(lineCount(bytes(t))).toBe(splitLines(t).length);
      }),
      { numRuns: 1000 },
    );
  });
});
