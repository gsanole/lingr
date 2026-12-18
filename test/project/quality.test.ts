import { describe, test } from "vitest";

describe("NFR-Q Quality and process", () => {
  test.todo("Q-1: every acceptance criterion has a failing test before its implementation");
  test.todo("Q-2: the core engine has no vscode imports and holds at least 80% of all tests");
  test.todo("Q-3: core engine line coverage is at least 90%");
  test.todo(
    "Q-4: CI runs type check, lint, unit, integration and performance tests and a dependency scan on every push",
  );
  test.todo("Q-5: every bug fix starts with a failing test that reproduces it");
});
