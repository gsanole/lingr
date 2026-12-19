// Lays out the current file's lines with ghosts between them, as the Lingr view shows them.

/** One line of the Lingr view: a real line of the current file, or a ghost. */
export type ViewLine<G> =
  { kind: "real"; line: number; text: string } | { kind: "ghost"; ghost: G };

/**
 * Places each ghost directly after its anchor line (anchor -1: above the first line), keeping
 * the ghosts' given order at each anchor.
 */
export function renderView<G extends { anchor: number }>(
  current: readonly string[],
  ghosts: readonly G[],
): ViewLine<G>[] {
  const ghostsAfter = (anchor: number): ViewLine<G>[] =>
    ghosts.filter((g) => g.anchor === anchor).map((ghost) => ({ kind: "ghost", ghost }));
  const view = ghostsAfter(-1);
  current.forEach((text, line) => view.push({ kind: "real", line, text }, ...ghostsAfter(line)));
  return view;
}
