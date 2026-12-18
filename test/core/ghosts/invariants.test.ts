import { describe, test } from "vitest";

describe("T-6 Property-based invariants", () => {
  test.todo(
    "T-6: invariant 1: removing ghost lines from the Lingr view yields exactly the current file",
  );
  test.todo("T-6: invariant 2: every ghost's text existed in an earlier version of the file");
  test.todo(
    "T-6: invariant 3: a line removed and restored with identical text at the same anchor never shows a ghost",
  );
  test.todo("T-6: invariant 4: ghosts sharing an anchor keep their original order");
});
