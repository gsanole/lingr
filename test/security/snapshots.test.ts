import { mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { Workspace } from "../../src/core/eligibility";
import { gitRunner } from "../../src/core/git/runner";
import { SnapshotStore } from "../../src/core/snapshots/store";
import { snapshotFile } from "../../src/core/snapshots/take";
import { fixture, type FixtureRepo } from "../helpers/fixture";

const SECRET = "LINGR_FAKE_SECRET_9f8e7d";

let repo: FixtureRepo;
let outside: string;

beforeEach(async () => {
  repo = await fixture()
    .commit(".gitignore", "secrets/\n*.local\n")
    .commit("src/app.py", "print('hello')\n")
    .commit(".env", `API_KEY=${SECRET}\n`)
    .commit("deploy/server.pem", `${SECRET}\n`)
    .write("id_rsa", `${SECRET}\n`)
    .write("config/credentials.json", `{"token":"${SECRET}"}\n`)
    .write(".npmrc", `//registry.npmjs.org/:_authToken=${SECRET}\n`)
    .write("secrets/prod.yml", `password: ${SECRET}\n`)
    .write("settings.local", `${SECRET}\n`)
    .write("generated/keys.ts", `export const key = "${SECRET}";\n`)
    .write("notes.md", "nothing secret here\n")
    .build();
  outside = await realpath(await mkdtemp(join(tmpdir(), "lingr-outside-")));
  await writeFile(join(outside, "secret.txt"), `${SECRET}\n`);
  await symlink(join(outside, "secret.txt"), join(repo.dir, "linked.txt"), "file");
  await symlink(join(repo.dir, ".env"), join(repo.dir, "env-copy.txt"), "file");
});

afterEach(async () => {
  await repo.cleanup();
  await rm(outside, { recursive: true, force: true });
});

/** Every file and link in the repository, outside .git/. */
async function allPaths(): Promise<string[]> {
  const entries = await readdir(repo.dir, { recursive: true });
  return entries.filter((entry) => !entry.startsWith(".git"));
}

/** Everything in .lingr/, with each object unpacked. */
async function unpackedStore(): Promise<string> {
  const store = join(repo.dir, ".lingr");
  let text = "";
  for (const entry of await readdir(store, { recursive: true })) {
    const path = join(store, entry);
    if (entry.endsWith(".gz")) text += gunzipSync(await readFile(path)).toString("utf8");
    else if (entry.includes(".")) text += await readFile(path, "utf8");
  }
  return text;
}

describe("T-5 Secrets never reach .lingr/", () => {
  const workspaces = (): Workspace[] => [
    {
      root: repo.dir,
      repository: { kind: "git", git: gitRunner({ gitPath: "git", cwd: repo.dir }) },
      exclude: ["generated/**"],
    },
    {
      root: repo.dir,
      repository: { kind: "none" },
      exclude: ["generated/**", "secrets", "*.local"],
    },
  ];

  test("T-5: fake secrets in blocklisted, ignored, excluded and outside files never appear in unpacked .lingr", async () => {
    for (const workspace of workspaces()) {
      const store = new SnapshotStore(repo.dir);
      const attempts = [
        ...(await allPaths()),
        join("..", "..", "gitconfig"),
        join(outside, "secret.txt"),
      ];
      for (const [index, path] of attempts.entries()) {
        await snapshotFile(store, workspace, path, { time: index, source: "you" });
      }

      const unpacked = await unpackedStore();
      expect(unpacked).toContain("print('hello')");
      expect(unpacked).toContain("nothing secret here");
      expect(unpacked).not.toContain(SECRET);
      await rm(join(repo.dir, ".lingr"), { recursive: true });
    }
  });

  test("T-5: snapshotFile reports why a file was not stored", async () => {
    const [workspace] = workspaces();
    if (workspace === undefined) throw new Error("no workspace");
    const store = new SnapshotStore(repo.dir);

    expect(await snapshotFile(store, workspace, "src/app.py", { time: 1, source: "you" })).toBe(
      "stored",
    );
    expect(await snapshotFile(store, workspace, ".env", { time: 2, source: "you" })).toBe("secret");
    expect(await snapshotFile(store, workspace, "linked.txt", { time: 3, source: "you" })).toBe(
      "outside",
    );
  });
});
