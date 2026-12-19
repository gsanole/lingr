// Files Lingr leaves alone (FR-13): binary files (AC-13.2) and files over 10,000 lines
// (AC-13.3, P-6). Lines are counted the way the diff engine splits them.

/** AC-13.3, P-6: files with more lines than this are skipped. */
export const MAX_LINES = 10_000;

/** Characters scanned for a NUL, the same heuristic git uses to call a file binary. */
export const BINARY_SCAN = 8000;

export type Skip = { kind: "binary" } | { kind: "too-long"; lines: number };

const LF = 10;
const CR = 13;

/** The number of lines `splitLines` gives, without splitting: `\r\n`, `\r` and `\n` end lines. */
export function lineCount(content: string | Uint8Array): number {
  const at =
    typeof content === "string" ? (i: number) => content.charCodeAt(i) : (i: number) => content[i];
  const length = content.length;
  if (length === 0) return 0;
  let breaks = 0;
  for (let i = 0; i < length; i += 1) {
    const code = at(i);
    if (code === LF) breaks += 1;
    else if (code === CR && at(i + 1) !== LF) breaks += 1;
  }
  const last = at(length - 1);
  const endsWithBreak = last === LF || last === CR;
  return endsWithBreak ? breaks : breaks + 1;
}

/** Why Lingr skips a file with this text, or undefined when it does not. */
export function skipReason(text: string): Skip | undefined {
  if (text.slice(0, BINARY_SCAN).includes("\u0000")) return { kind: "binary" };
  const lines = lineCount(text);
  return lines > MAX_LINES ? { kind: "too-long", lines } : undefined;
}
