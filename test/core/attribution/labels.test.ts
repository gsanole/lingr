import { describe, expect, test } from "vitest";
import { sourceLabel } from "../../../src/core/attribution/labels";

describe("FR-7 Source labels", () => {
  test("AC-7.2: a change from the editor's own events is labeled You or in-editor tool", () => {
    expect(sourceLabel("you")).toBe("You or in-editor tool");
  });

  test("AC-7.3: a change written to disk with no editor event is labeled External (agent or tool)", () => {
    expect(sourceLabel("external")).toBe("External (agent or tool)");
  });
});
