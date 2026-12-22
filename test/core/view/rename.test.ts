import { describe, expect, test } from "vitest";
import { renamedPath } from "../../../src/core/view/rename";

describe("AC-9.2 Views follow renamed files", () => {
  test("AC-9.2: a renamed file's view moves to the new name", () => {
    expect(renamedPath("/ws/view/p.py", "/ws/view/p.py", "/ws/view/q.py")).toBe("/ws/view/q.py");
  });

  test("AC-9.2: a file inside a renamed folder moves with the folder", () => {
    expect(renamedPath("/ws/old/sub/p.py", "/ws/old", "/ws/new")).toBe("/ws/new/sub/p.py");
    expect(renamedPath("/ws/old/p.py", "/ws/old/", "/ws/new/")).toBe("/ws/new/p.py");
  });

  test("AC-9.2: a file whose path only starts like the renamed one stays where it is", () => {
    expect(renamedPath("/ws/old2/p.py", "/ws/old", "/ws/new")).toBeUndefined();
    expect(renamedPath("/ws/view/p.py.bak", "/ws/view/p.py", "/ws/view/q.py")).toBeUndefined();
  });

  test("AC-9.2: files outside the rename stay where they are", () => {
    expect(renamedPath("/ws/a.py", "/ws/view/p.py", "/ws/view/q.py")).toBeUndefined();
    expect(renamedPath("/ws/view", "/ws/view/p.py", "/ws/view/q.py")).toBeUndefined();
  });
});
