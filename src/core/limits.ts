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
  const length = content.length;
  if (length === 0) return 0;
  const text = typeof content === "string";
  const at = text ? (i: number) => content.charCodeAt(i) : (i: number) => content[i];
  const find = (code: number, from: number): number =>
    text ? content.indexOf(String.fromCharCode(code), from) : content.indexOf(code, from);
  let breaks = 0;
  // Every \n ends a line, found with indexOf (fast); then each \r not followed by \n.
  for (let i = find(LF, 0); i !== -1; i = find(LF, i + 1)) breaks += 1;
  for (let i = find(CR, 0); i !== -1; i = find(CR, i + 1)) {
    if (at(i + 1) !== LF) breaks += 1;
  }
  const last = at(length - 1);
  return last === LF || last === CR ? breaks : breaks + 1;
}

/**
 * Why Lingr skips a file with this text, or undefined when it does not. `bytes`, the start of
 * the file as stored, decides binary when given: an editor may decode bytes git and the
 * snapshots call binary, such as UTF-16, into text with no NUL (AC-13.2).
 */
export function skipReason(text: string, bytes?: Uint8Array): Skip | undefined {
  if (bytes !== undefined && bytes.subarray(0, BINARY_SCAN).includes(0)) return { kind: "binary" };
  if (text.slice(0, BINARY_SCAN).includes("\u0000")) return { kind: "binary" };
  const lines = lineCount(text);
  return lines > MAX_LINES ? { kind: "too-long", lines } : undefined;
}
