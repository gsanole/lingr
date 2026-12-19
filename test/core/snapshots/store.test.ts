import { describe, test } from "vitest";

describe("FR-12 Snapshot store", () => {
  test.todo("AC-12.1: saving an eligible file writes a snapshot to .lingr/ at the workspace root");
  test.todo(
    "AC-12.3: over 100 MB or older than 7 days, the oldest snapshots are pruned until both limits are met",
  );
  test.todo("AC-12.5: two consecutive saves with identical content store one snapshot");
});
