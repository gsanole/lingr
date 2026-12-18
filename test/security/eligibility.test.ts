import { describe, test } from "vitest";

describe("S-2 to S-5 What is snapshotted", () => {
  test.todo("S-2: only tracked files, or untracked files that are not ignored, are snapshotted");
  test.todo("S-3: blocklisted secret patterns are never snapshotted, even when not gitignored");
  test.todo("S-4: lingr.exclude patterns apply on top of S-2 and S-3, never instead of them");
  test.todo("S-5: binary files and files over 1 MB are never snapshotted");
});
