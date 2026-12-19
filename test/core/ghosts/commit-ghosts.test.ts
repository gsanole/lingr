import { describe, expect, test } from "vitest";
import { commitGhosts, type CommitVersion } from "../../../src/core/ghosts/commits";
import type { CommitInfo } from "../../../src/core/model";

const HOUR = 3_600_000;
const START = Date.UTC(2026, 0, 1);

const info = (n: number): CommitInfo => ({
  hash: String(n).repeat(40),
  shortHash: String(n).repeat(7),
  author: n % 2 === 0 ? "Dana" : "Sam",
  date: START + n * HOUR,
  message: `commit ${String(n)}`,
});

/** The file's content after each commit, oldest first; lines are space-separated. */
const commits = (...versions: string[]): CommitVersion[] =>
  versions.map((v, i) => ({ text: v.split(" ").join("\n") + "\n", commit: info(i) }));

/** Commit ghosts as "text@anchor-age" with a current text equal to the last commit. */
const ghostsOf = (lookback: number, ...versions: string[]) => {
  const history = commits(...versions);
  const current = history[history.length - 1]?.text ?? "";
  return commitGhosts(history, current, lookback).map((g) =>
    g.attribution.kind === "commit"
      ? `${g.text}@${String(g.anchor)}-${String(g.attribution.age)}`
      : "not a commit ghost",
  );
};

describe("FR-4 Commit ghosts (logic on version lists)", () => {
  test("AC-4.1: with a look-back of 2, a line removed in the latest commit touching the file is a ghost labeled -1", () => {
    const history = commits("a L b", "a b");
    expect(commitGhosts(history, "a\nb\n", 2)).toEqual([
      {
        text: "L",
        anchor: 0,
        removedAt: info(1).date,
        attribution: { kind: "commit", commit: info(1), age: 1 },
      },
    ]);
  });

  test("AC-4.1: ghosts are placed in the current text, which may differ from the last commit", () => {
    const history = commits("a L b", "a b");
    expect(commitGhosts(history, "n\na\nb\n", 2).map((g) => g.anchor)).toEqual([1]);
  });

  test("AC-4.2: a line removed 3 commits back is hidden at look-back 2 and shown as -3 at look-back 3", () => {
    // L is removed by commit 1 (age 3), M by commit 2 (age 2), N by commit 3 (age 1).
    const versions = ["a L b M c N", "a b M c N", "a b c N", "a b c"];
    expect(ghostsOf(2, ...versions)).toEqual(["M@1-2", "N@2-1"]);
    expect(ghostsOf(3, ...versions)).toEqual(["L@0-3", "M@1-2", "N@2-1"]);
    expect(ghostsOf(10, ...versions)).toEqual(["L@0-3", "M@1-2", "N@2-1"]);
  });
  test("AC-4.3: a look-back of 0 shows no commit ghosts", () => {
    expect(ghostsOf(0, "a L b", "a b", "a")).toEqual([]);
    expect(ghostsOf(1, "a L b", "a b", "a")).toEqual(["b@0-1"]);
  });
  // The base version's own removals are unknown: it only starts the chain.
  test("AC-4.1: the oldest version only starts the chain", () => {
    expect(ghostsOf(2, "a b")).toEqual([]);
  });
});
