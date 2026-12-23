// AC-9.3: scroll sync reveals a line "at top", but VS Code may keep a few lines of context
// above it. Lingr learns that offset from where scrolled editors land.

export interface Landing {
  /** The line Lingr scrolled the editor to. */
  target: number;
  /** The first and last lines the editor shows once it stopped. */
  top: number;
  bottom: number;
  /** The editor's last line. */
  lastLine: number;
}

/**
 * The reveal offset after an editor landed: corrected by how far it missed its target, or
 * unchanged when the editor stopped at its first or last line, where it could not go further.
 */
export function learnedRevealOffset(offset: number, landing: Landing): number {
  const { target, top, bottom, lastLine } = landing;
  if (top === target || top === 0 || bottom >= lastLine) return offset;
  return offset + target - top;
}
