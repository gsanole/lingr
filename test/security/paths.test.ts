import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { type Eligibility, readEligible, type Workspace } from "../../src/core/eligibility";
import { gitRunner } from "../../src/core/git/runner";
import { fixture, type FixtureRepo } from "../helpers/fixture";

const SECRET = "LINGR_FAKE_SECRET_9f8e7d";

let repo: FixtureRepo;
let outside: string;

beforeEach(async () => {
  repo = await fixture().commit("src/a.py", "a\n").write(".env", `${SECRET}\n`).build();
  outside = await realpath(await mkdtemp(join(tmpdir(), "lingr-outside-")));
  await writeFile(join(outside, "secret.txt"), `${SECRET}\n`);
  await mkdir(join(outside, "dir"));
  await writeFile(join(outside, "dir", "file.txt"), `${SECRET}\n`);
});

afterEach(async () => {
  await repo.cleanup();
  await rm(outside, { recursive: true, force: true });
});

const workspaces = (): Workspace[] => [
  {
    root: repo.dir,
    repository: { kind: "git", git: gitRunner({ gitPath: "git", cwd: repo.dir }) },
    exclude: [],
  },
  { root: repo.dir, repository: { kind: "none" }, exclude: [] },
];

const reason = (result: Eligibility): string => (result.ok ? "eligible" : result.reason);

/** Links `path` to `target`: a junction for folders on Windows, which needs no privilege. */
async function link(target: string, path: string, kind: "file" | "dir"): Promise<void> {
  await symlink(target, path, kind === "dir" && process.platform === "win32" ? "junction" : kind);
}

describe("T-5 Path safety", () => {
  test("T-5: a ../ path that leaves the workspace is never read", async () => {
    for (const workspace of workspaces()) {
      const relativeOut = join("..", "..", outside.split(/[\\/]/).at(-1) ?? "", "secret.txt");
      expect(reason(await readEligible(workspace, join(outside, "secret.txt")))).toBe("outside");
      expect(reason(await readEligible(workspace, join(repo.dir, "..", "gitconfig")))).toBe(
        "outside",
      );
      expect(reason(await readEligible(workspace, join("src", "..", "..", "gitconfig")))).toBe(
        "outside",
      );
      expect(reason(await readEligible(workspace, relativeOut))).toBe("outside");
      expect(reason(await readEligible(workspace, join(repo.dir, "..")))).toBe("outside");
      expect(reason(await readEligible(workspace, ".."))).toBe("outside");
    }
  });

  test("T-5: a ../ path that comes back inside the workspace is read as the inner file", async () => {
    for (const workspace of workspaces()) {
      expect(
        await readEligible(workspace, join(repo.dir, "src", "..", "src", "a.py")),
      ).toMatchObject({
        ok: true,
        path: "src/a.py",
      });
    }
  });

  test("T-5: a symlink that points outside the workspace is never read", async () => {
    await link(join(outside, "secret.txt"), join(repo.dir, "notes.txt"), "file");
    await link(join(outside, "dir"), join(repo.dir, "linked"), "dir");

    for (const workspace of workspaces()) {
      expect(reason(await readEligible(workspace, join(repo.dir, "notes.txt")))).toBe("outside");
      expect(reason(await readEligible(workspace, join(repo.dir, "linked", "file.txt")))).toBe(
        "outside",
      );
    }
  });

  test("T-5: a symlink to a blocklisted file inside the workspace is never read", async () => {
    await link(join(repo.dir, ".env"), join(repo.dir, "config.txt"), "file");

    for (const workspace of workspaces()) {
      expect(reason(await readEligible(workspace, join(repo.dir, "config.txt")))).toBe("secret");
    }
  });

  test("T-5: files in .lingr/ and .git/ are never snapshotted", async () => {
    await mkdir(join(repo.dir, ".lingr", "objects"), { recursive: true });
    await writeFile(join(repo.dir, ".lingr", "objects", "x.txt"), "x\n");

    for (const workspace of workspaces()) {
      expect(
        reason(await readEligible(workspace, join(repo.dir, ".lingr", "objects", "x.txt"))),
      ).toBe("internal");
      expect(reason(await readEligible(workspace, join(repo.dir, ".git", "HEAD")))).toBe(
        "internal",
      );
    }
  });

  test("T-5: a missing file or a folder is not read", async () => {
    for (const workspace of workspaces()) {
      expect(reason(await readEligible(workspace, join(repo.dir, "missing.py")))).toBe(
        "unreadable",
      );
      expect(reason(await readEligible(workspace, join(repo.dir, "src")))).toBe("unreadable");
      expect(reason(await readEligible(workspace, repo.dir))).toBe("unreadable");
    }
  });
});
