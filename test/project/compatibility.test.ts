import { describe, test } from "vitest";

describe("NFR-C Compatibility", () => {
  test.todo("C-1: uses only the stable, public VS Code API, no proposed APIs");
  test.todo("C-2: each release publishes the same build to the Marketplace and Open VSX");
  test.todo("C-3: CI tests Windows, macOS and Linux");
  test.todo("C-4: installs and runs from Open VSX in VS Code forks");
  test.todo("C-5: git features need git 2.20 or newer on the PATH; Lingr works without git");
  test.todo("C-6: works for any text file, with no language-specific logic");
});
