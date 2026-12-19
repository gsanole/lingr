import { describe, test } from "vitest";

describe("FR-3 Session ghosts", () => {
  test.todo(
    "AC-3.1: a line in snapshot A missing from the next snapshot B, taken within the session look-back, is a session ghost",
  );
  test.todo(
    "AC-3.2: a session ghost whose removing snapshot is older than the look-back is not shown",
  );
  test.todo(
    "AC-3.3: a line removed and restored with identical text at the same anchor shows no ghost",
  );
  test.todo("AC-3.4: a removal in both snapshots and a commit shows only the commit ghost");
});
