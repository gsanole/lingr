import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, test } from "vitest";
import { fixture, type FixtureRepo } from "./fixture";

const run = promisify(execFile);

async function git(dir: string, ...args: string[]): Promise<string> {
  const { stdout } = await run("git", args, { cwd: dir, encoding: "utf8" });
  return stdout;
}

async function gitBytes(dir: string, ...args: string[]): Promise<Buffer> {
  const { stdout } = await run("git", args, { cwd: dir, encoding: "buffer" });
  return stdout;
}

const v1 = "def pay():\n    return 1\n";
const v2 = "def pay():\n    return 2\n";
const v3 = "def pay():\n    return 3\n";

const repos: FixtureRepo[] = [];
async function keep(repo: Promise<FixtureRepo>): Promise<FixtureRepo> {
  const built = await repo;
  repos.push(built);
  return built;
}

afterEach(async () => {
  await Promise.all(repos.splice(0).map((repo) => repo.cleanup()));
});

describe("fixture", () => {
  test("T-2: commits each version in order with the given author and message", async () => {
    const { dir } = await keep(
      fixture()
        .commit("payments.py", v1, { author: "Dana", message: "Add pay" })
        .commit("payments.py", v2)
        .build(),
    );
    const log = await git(dir, "log", "--reverse", "--format=%an <%ae>|%s");
    expect(log.trim().split("\n")).toEqual([
      "Dana <dana@example.com>|Add pay",
      "Lingr Test <lingr-test@example.com>|Update payments.py",
    ]);
    expect(await git(dir, "show", "HEAD~1:payments.py")).toBe(v1);
    expect(await git(dir, "show", "HEAD:payments.py")).toBe(v2);
  });

  test("T-2: leaves write() changes uncommitted in the working tree", async () => {
    const { dir } = await keep(
      fixture()
        .commit("payments.py", v1)
        .commit("payments.py", v2)
        .write("payments.py", v3)
        .build(),
    );
    expect(await readFile(join(dir, "payments.py"), "utf8")).toBe(v3);
    expect(await git(dir, "show", "HEAD:payments.py")).toBe(v2);
    expect(await git(dir, "status", "--porcelain")).toBe(" M payments.py\n");
  });

  test("T-2: fixed authors and dates make every build identical", async () => {
    const build = () =>
      keep(fixture().commit("a.txt", "one\n", { author: "Dana" }).commit("a.txt", "two\n").build());
    const [first, second] = await Promise.all([build(), build()]);
    expect(first.dir).not.toBe(second.dir);
    const head = (repo: FixtureRepo) => git(repo.dir, "rev-parse", "HEAD");
    expect(await head(first)).toBe(await head(second));
    // Raw dates (epoch seconds and zone) read the same in every git version;
    // %aI prints UTC as "+00:00" in older git and "Z" in newer git.
    const dates = await git(first.dir, "log", "--reverse", "--date=raw", "--format=%ad %cd");
    expect(dates.trim().split("\n")).toEqual([
      "1767225600 +0000 1767225600 +0000", // 2026-01-01T00:00:00Z
      "1767229200 +0000 1767229200 +0000", // 2026-01-01T01:00:00Z
    ]);
  });

  test("T-2: creates a SHA-1 repository by default", async () => {
    const { dir } = await keep(fixture().commit("a.txt", "a\n").build());
    expect((await git(dir, "rev-parse", "--show-object-format")).trim()).toBe("sha1");
    expect((await git(dir, "rev-parse", "HEAD")).trim()).toHaveLength(40);
  });

  test("T-2: creates a SHA-256 repository on request", async () => {
    const { dir } = await keep(fixture({ objectFormat: "sha256" }).commit("a.txt", "a\n").build());
    expect((await git(dir, "rev-parse", "--show-object-format")).trim()).toBe("sha256");
    expect((await git(dir, "rev-parse", "HEAD")).trim()).toHaveLength(64);
  });

  test("T-2: creates parent directories for nested paths", async () => {
    const { dir } = await keep(
      fixture().commit("src/core/a.ts", "export {};\n").write("docs/new.md", "# New\n").build(),
    );
    expect(await git(dir, "show", "HEAD:src/core/a.ts")).toBe("export {};\n");
    expect(await readFile(join(dir, "docs", "new.md"), "utf8")).toBe("# New\n");
  });

  test("T-2: stores content byte for byte, CRLF and trailing whitespace included", async () => {
    const content = "one  \r\ntwo\t\r\n";
    const { dir } = await keep(fixture().commit("crlf.txt", content).build());
    expect((await gitBytes(dir, "show", "HEAD:crlf.txt")).toString("utf8")).toBe(content);
    expect(await readFile(join(dir, "crlf.txt"), "utf8")).toBe(content);
  });

  test("T-2: refuses paths outside the repository", async () => {
    await expect(fixture().commit("../escape.txt", "x").build()).rejects.toThrow(
      /outside the fixture repository/,
    );
  });

  test("T-2: cleanup deletes the repository", async () => {
    const repo = await fixture().commit("a.txt", "a\n").build();
    expect(existsSync(repo.dir)).toBe(true);
    await repo.cleanup();
    expect(existsSync(repo.dir)).toBe(false);
  });

  test("T-2: renames a file in its own commit, optionally with new content", async () => {
    const { dir } = await keep(
      fixture()
        .commit("old.py", v1)
        .rename("old.py", "new.py", { author: "Dana", message: "Rename" })
        .rename("new.py", "src/final.py", { content: `${v1}# moved\n` })
        .build(),
    );
    expect(existsSync(join(dir, "old.py"))).toBe(false);
    expect(existsSync(join(dir, "new.py"))).toBe(false);
    expect(await readFile(join(dir, "src/final.py"), "utf8")).toBe(`${v1}# moved\n`);
    const log = await git(dir, "log", "--format=%an|%s", "--name-status", "-M");
    expect(log).toContain("Dana|Rename");
    expect(log).toMatch(/R100\s+old\.py\s+new\.py/);
    expect(log).toMatch(/R\d+\s+new\.py\s+src\/final\.py/);
    // Renames are dated like commits: commit n is n hours after the first.
    expect((await git(dir, "log", "-1", "--date=raw", "--format=%ad")).trim()).toBe(
      "1767232800 +0000",
    );
  });
});
