import { describe, expect, test } from "vitest";
import { gitRunner, resolveGitPath } from "../../../src/core/git/runner";

describe("Git runner (D-1)", () => {
  test("C-5: git comes from VS Code's git extension when it has a path, else git on the PATH", () => {
    expect(resolveGitPath("/opt/git/bin/git")).toBe("/opt/git/bin/git");
    expect(resolveGitPath("C:\\Program Files\\Git\\cmd\\git.exe")).toBe(
      "C:\\Program Files\\Git\\cmd\\git.exe",
    );
    expect(resolveGitPath(undefined)).toBe("git");
    expect(resolveGitPath("")).toBe("git");
    expect(resolveGitPath("   ")).toBe("git");
  });

  test("C-5: the git path can be looked up each time git runs", async () => {
    let path = "lingr-no-such-git";
    const git = gitRunner({ gitPath: () => path, cwd: process.cwd() });
    await expect(git(["--version"])).rejects.toThrow();

    path = "git";

    expect(await git(["--version"])).toMatch(/^git version /);
  });

  test("C-5: the runner reports a missing git as an error instead of crashing", async () => {
    const git = gitRunner({ gitPath: "lingr-no-such-git", cwd: process.cwd() });
    await expect(git(["--version"])).rejects.toThrow();
  });
});
