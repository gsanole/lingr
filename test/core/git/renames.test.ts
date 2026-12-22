import { execFile } from "node:child_process";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, test } from "vitest";
import { headVersion } from "../../../src/core/git/reader";
import { renamedFrom } from "../../../src/core/git/renames";
import { gitRunner, type Git } from "../../../src/core/git/runner";
import { fixture, type FixtureRepo } from "../../helpers/fixture";

const run = promisify(execFile);
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

const P = "p1\np2\np3\np4\np5\np6\n";
const OTHER = "o1\no2\no3\no4\n";

async function repo(): Promise<FixtureRepo> {
  const built = await fixture().commit("p.py", P).commit("other.py", OTHER).build();
  cleanups.push(built.cleanup);
  return built;
}

/** Where `path` came from, asked as the editor would: in `cwd`, with the file's text now. */
function origin(cwd: string, path: string, current: string): Promise<string | undefined> {
  const git: Git = gitRunner({ gitPath: "git", cwd });
  return renamedFrom(git, path, current, (from) => headVersion(git, from));
}

describe("AC-4.4 Renames not yet committed", () => {
  test("AC-4.4: a file renamed with git mv comes from its path at HEAD", async () => {
    const { dir } = await repo();
    await run("git", ["mv", "p.py", "q.py"], { cwd: dir });
    const current = "p1\np2\np4\np5\np6\n";
    await writeFile(join(dir, "q.py"), current);

    expect(await origin(dir, "q.py", current)).toBe("p.py");
  });

  test("AC-4.4: a file moved without git comes from the deleted file it mostly matches", async () => {
    const { dir } = await repo();
    await rename(join(dir, "p.py"), join(dir, "q.py"));
    await rm(join(dir, "other.py"));
    const current = "p1\np2\np4\np5\np6\nnew\n";
    await writeFile(join(dir, "q.py"), current);

    expect(await origin(dir, "q.py", current)).toBe("p.py");
  });

  test("AC-4.4: in a folder below the repository top, paths are the folder's own", async () => {
    const built = await fixture().commit("sub/p.py", P).build();
    cleanups.push(built.cleanup);
    const sub = join(built.dir, "sub");
    await mkdir(join(sub, "moved"));
    await rename(join(sub, "p.py"), join(sub, "moved", "q.py"));

    expect(await origin(sub, "moved/q.py", P)).toBe("p.py");
  });

  test("AC-1.3: a new file like no deleted file comes from nowhere, so it stays all incoming", async () => {
    const { dir } = await repo();
    await rm(join(dir, "p.py"));
    const current = "p1\nx\ny\nz\nw\n";
    await writeFile(join(dir, "new.py"), current);

    expect(await origin(dir, "new.py", current)).toBeUndefined();
    expect(await origin(dir, "other.py", OTHER)).toBeUndefined();
  });
});
