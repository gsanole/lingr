import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, test } from "vitest";
import { ensureStoreIgnored } from "../../src/core/snapshots/gitignore";
import { fixture, type FixtureBuilder, type FixtureRepo } from "../helpers/fixture";

const run = promisify(execFile);
const repos: FixtureRepo[] = [];

afterEach(async () => {
  await Promise.all(repos.splice(0).map((repo) => repo.cleanup()));
});

async function build(builder: FixtureBuilder): Promise<string> {
  const repo = await builder.build();
  repos.push(repo);
  return repo.dir;
}

/** Files git would add with `git add -A`. */
async function addable(dir: string): Promise<string[]> {
  const { stdout } = await run("git", ["ls-files", "--others", "--exclude-standard"], { cwd: dir });
  return stdout.split("\n").filter((line) => line !== "");
}

async function writeStore(dir: string): Promise<void> {
  await mkdir(join(dir, ".lingr", "objects"), { recursive: true });
  await writeFile(join(dir, ".lingr", "objects", "abc.gz"), "snapshot");
}

describe("S-6 .lingr/ is never committed", () => {
  test("S-6: .lingr/ is gitignored on first activation", async () => {
    const dir = await build(fixture().commit("a.py", "a\n"));

    expect(await ensureStoreIgnored(dir)).toBe(true);
    await writeStore(dir);

    expect(await readFile(join(dir, ".gitignore"), "utf8")).toBe(".lingr/\n");
    expect(await addable(dir)).toEqual([".gitignore"]);
  });

  test("S-6: an existing .gitignore keeps its rules and gains .lingr/ at the end", async () => {
    const dir = await build(fixture().commit(".gitignore", "node_modules/\ndist"));

    expect(await ensureStoreIgnored(dir)).toBe(true);
    await writeStore(dir);

    expect(await readFile(join(dir, ".gitignore"), "utf8")).toBe("node_modules/\ndist\n.lingr/\n");
    expect(await addable(dir)).toEqual([]);
  });

  test("S-6: a .gitignore with CRLF line endings gets a CRLF line", async () => {
    const dir = await build(fixture().commit(".gitignore", "dist/\r\n"));

    await ensureStoreIgnored(dir);

    expect(await readFile(join(dir, ".gitignore"), "utf8")).toBe("dist/\r\n.lingr/\r\n");
  });

  test("S-6: a .gitignore that already ignores .lingr is left alone", async () => {
    for (const line of [".lingr/", ".lingr", "/.lingr/", "/.lingr", "  .lingr/  "]) {
      const dir = await build(fixture().commit(".gitignore", `dist/\n${line}\n`));

      expect(await ensureStoreIgnored(dir), line).toBe(false);
      expect(await readFile(join(dir, ".gitignore"), "utf8")).toBe(`dist/\n${line}\n`);
    }
  });

  test("S-6: a .gitignore whose last word on .lingr un-ignores it gets .lingr/ again", async () => {
    const dir = await build(fixture().commit(".gitignore", ".lingr/\n!.lingr/\n# .lingr/\n"));

    expect(await ensureStoreIgnored(dir)).toBe(true);
    await writeStore(dir);

    expect(await addable(dir)).toEqual([]);
  });
});
