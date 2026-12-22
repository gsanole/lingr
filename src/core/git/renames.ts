// AC-4.4: a file renamed but not yet committed is still the file HEAD has under its old path,
// so it is compared with that and its commit ghosts follow it there, instead of every line
// showing as incoming (AC-1.3 is for a file that is new).
import { diffLines, splitLines } from "../diff/diff";
import type { Git } from "./runner";

/** Git's default: a file is a rename of another if at least half of it is the same. */
const SIMILAR = 0.5;
/** Deleted files compared with the new one, at most. */
const MOST_CANDIDATES = 20;

/**
 * The path at HEAD that `path`, which HEAD lacks, was renamed or moved from; undefined when
 * it is a new file. A rename git knows of (`git mv`) is taken as it is. Otherwise, as after a
 * plain move or a rename in the editor, it is the deleted file that `current` mostly matches.
 * Paths are relative to the git runner's folder, `/`-separated.
 */
export async function renamedFrom(
  git: Git,
  path: string,
  current: string,
  headText: (path: string) => Promise<string | undefined>,
): Promise<string | undefined> {
  // HEAD against the working tree, for every file git tracks: staged renames show as R,
  // and files deleted in the working tree or with `git rm` as D.
  const output = await git([
    "diff",
    "HEAD",
    "-M",
    "--name-status",
    "-z",
    "--relative",
    "--no-ext-diff",
  ]).catch(() => "");
  const fields = output.split("\0");
  const deleted: string[] = [];
  for (let i = 0; i < fields.length;) {
    const status = fields[i] ?? "";
    if (status.startsWith("R") || status.startsWith("C")) {
      const [from, to] = [fields[i + 1], fields[i + 2]];
      if (status.startsWith("R") && to === path) return from;
      i += 3;
    } else {
      if (status === "D" && fields[i + 1] !== undefined) deleted.push(fields[i + 1] ?? "");
      i += 2;
    }
  }
  const lines = splitLines(current);
  let best: { path: string; score: number } | undefined;
  for (const candidate of deleted.slice(0, MOST_CANDIDATES)) {
    const text = await headText(candidate);
    if (text === undefined) continue;
    const score = similarity(splitLines(text), lines);
    if (score >= SIMILAR && (best === undefined || score > best.score)) {
      best = { path: candidate, score };
    }
  }
  return best?.path;
}

/** The share of lines two versions have in common, from 0 to 1. */
function similarity(a: readonly string[], b: readonly string[]): number {
  if (a.length + b.length === 0) return 1;
  let same = 0;
  for (const change of diffLines(a, b)) if (change.kind === "equal") same += change.count;
  return (2 * same) / (a.length + b.length);
}
