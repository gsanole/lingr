import { describe, test } from "vitest";

describe("FR-4 Commit ghosts", () => {
  test.todo(
    "AC-4.1: with a look-back of 2, a line removed in the latest commit touching the file is a ghost labeled -1",
  );
  test.todo(
    "AC-4.2: a line removed 3 commits back is hidden at look-back 2 and shown as -3 at look-back 3",
  );
  test.todo("AC-4.3: a look-back of 0 shows no commit ghosts");
  test.todo("AC-4.4: ghosts from before a rename within the look-back are still shown");
  test.todo(
    "AC-4.5: a SHA-256 repository gives the same ghosts, attribution and short hashes as SHA-1",
  );
});
