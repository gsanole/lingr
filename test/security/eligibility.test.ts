import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import {
  type Eligibility,
  gitKnows,
  MAX_FILE_BYTES,
  readEligible,
  type Workspace,
} from "../../src/core/eligibility";
import { gitRunner } from "../../src/core/git/runner";
import { fixture, type FixtureBuilder, type FixtureRepo } from "../helpers/fixture";

const SECRET = "LINGR_FAKE_SECRET_9f8e7d";

const repos: FixtureRepo[] = [];

afterEach(async () => {
  await Promise.all(repos.splice(0).map((repo) => repo.cleanup()));
});

async function build(builder: FixtureBuilder): Promise<FixtureRepo> {
  const repo = await builder.build();
  repos.push(repo);
  return repo;
}

/** A workspace at the root of a git repository. */
function inGit(dir: string, exclude: readonly string[] = []): Workspace {
  return {
    root: dir,
    repository: { kind: "git", git: gitRunner({ gitPath: "git", cwd: dir }) },
    exclude,
  };
}

/** A workspace in a git repository where git fails or is missing (AC-13.4). */
function gitFailed(dir: string, exclude: readonly string[] = []): Workspace {
  return { root: dir, repository: { kind: "git-failed" }, exclude };
}

/** A workspace that is not a git repository (AC-13.1). */
function noGit(dir: string, exclude: readonly string[] = []): Workspace {
  return { root: dir, repository: { kind: "none" }, exclude };
}

const reason = (result: Eligibility): string => (result.ok ? "eligible" : result.reason);

describe("S-2 to S-5 What is snapshotted", () => {
  test("S-2: only tracked files, or untracked files that are not ignored, are snapshotted", async () => {
    const repo = await build(
      fixture()
        .commit(".gitignore", "build/\n*.log\n")
        .commit("src/tracked.py", "tracked\n")
        .write("src/new.py", "untracked\n")
        .write("build/out.js", "ignored\n")
        .write("debug.log", "ignored\n"),
    );
    const workspace = inGit(repo.dir);

    const tracked = await readEligible(workspace, join(repo.dir, "src", "tracked.py"));
    expect(tracked).toEqual({
      ok: true,
      path: "src/tracked.py",
      content: Buffer.from("tracked\n"),
    });
    expect(reason(await readEligible(workspace, join(repo.dir, "src", "new.py")))).toBe("eligible");
    expect(reason(await readEligible(workspace, join(repo.dir, "build", "out.js")))).toBe(
      "ignored",
    );
    expect(reason(await readEligible(workspace, join(repo.dir, "debug.log")))).toBe("ignored");
  });

  test("AC-1.3: git knows tracked files and untracked files it does not ignore", async () => {
    const repo = await build(
      fixture()
        .commit(".gitignore", "*.log\n")
        .commit("tracked.py", "t\n")
        .write("new file [1].py", "n\n")
        .write("debug.log", "ignored\n"),
    );
    const git = gitRunner({ gitPath: "git", cwd: repo.dir });

    expect(await gitKnows(git, "tracked.py")).toBe(true);
    expect(await gitKnows(git, "new file [1].py")).toBe(true);
    expect(await gitKnows(git, "debug.log")).toBe(false);
    expect(await gitKnows(git, "missing.py")).toBe(false);
    expect(await gitKnows(gitRunner({ gitPath: "no-such-git", cwd: repo.dir }), "tracked.py")).toBe(
      false,
    );
  });

  test("S-2: a tracked file stays eligible even when .gitignore matches it", async () => {
    const repo = await build(
      fixture().commit("keep.log", "tracked\n").commit(".gitignore", "*.log\n"),
    );

    expect(reason(await readEligible(inGit(repo.dir), join(repo.dir, "keep.log")))).toBe(
      "eligible",
    );
  });

  test("S-2: ignore rules in nested .gitignore files and .git/info/exclude apply", async () => {
    const repo = await build(
      fixture()
        .commit("app/.gitignore", "cache/\n")
        .write("app/cache/data.txt", "ignored\n")
        .write("local.txt", "ignored\n"),
    );
    await writeFile(join(repo.dir, ".git", "info", "exclude"), "local.txt\n");
    const workspace = inGit(repo.dir);

    expect(reason(await readEligible(workspace, join(repo.dir, "app", "cache", "data.txt")))).toBe(
      "ignored",
    );
    expect(reason(await readEligible(workspace, join(repo.dir, "local.txt")))).toBe("ignored");
  });

  test("S-2: a link is snapshotted only when git admits both the link and its target", async () => {
    const repo = await build(
      fixture().commit(".gitignore", "private/\n").write("private/notes.txt", "ignored\n"),
    );
    await symlink(join(repo.dir, "private", "notes.txt"), join(repo.dir, "notes.txt"), "file");

    expect(reason(await readEligible(inGit(repo.dir), join(repo.dir, "notes.txt")))).toBe(
      "ignored",
    );
  });

  test("S-2: paths may be given relative to the workspace root", async () => {
    const repo = await build(
      fixture().commit("src/a.py", "a\n").commit(".gitignore", "*.tmp\n").write("b.tmp", "b\n"),
    );
    const workspace = inGit(repo.dir);

    expect(await readEligible(workspace, "src/a.py")).toMatchObject({ ok: true, path: "src/a.py" });
    expect(reason(await readEligible(workspace, "b.tmp"))).toBe("ignored");
  });

  test("S-2: when git fails, nothing is snapshotted", async () => {
    const repo = await build(fixture().commit("a.py", "a\n"));
    const workspace: Workspace = {
      root: repo.dir,
      repository: { kind: "git", git: () => Promise.reject(new Error("git crashed")) },
      exclude: [],
    };

    expect(reason(await readEligible(workspace, join(repo.dir, "a.py")))).toBe("git-failed");
  });

  describe("S-2 while git fails, so session ghosts still work (AC-13.4)", () => {
    test("S-2: files .gitignore ignores are not snapshotted; others are", async () => {
      const repo = await build(
        fixture()
          .commit(".gitignore", "build/\n*.log\n/local.cfg\nsecret-notes.txt\n")
          .commit("app.py", "app\n")
          .write("debug.log", "token=abc\n")
          .write("src/deep/trace.LOG", "ignored\n")
          .write("build/out.js", "ignored\n")
          .write("local.cfg", "ignored\n")
          .write("src/local.cfg", "not ignored: the pattern is anchored\n")
          .write("docs/secret-notes.txt", "password=hunter2\n")
          .write("new.py", "untracked\n"),
      );
      const workspace = gitFailed(repo.dir);
      const check = async (path: string): Promise<string> =>
        reason(await readEligible(workspace, path));

      expect(await check("app.py")).toBe("eligible");
      expect(await check("new.py")).toBe("eligible");
      expect(await check("src/local.cfg")).toBe("eligible");
      expect(await check("debug.log")).toBe("ignored");
      expect(await check("src/deep/trace.LOG")).toBe("ignored");
      expect(await check("build/out.js")).toBe("ignored");
      expect(await check("local.cfg")).toBe("ignored");
      expect(await check("docs/secret-notes.txt")).toBe("ignored");
    });

    test("S-2: nested .gitignore files, folder-only patterns, ** and .git/info/exclude apply", async () => {
      const repo = await build(
        fixture()
          .commit("app/.gitignore", "cache/\n**/tmp/*.txt\nconfig/*.json\n")
          .commit("app/main.py", "main\n")
          .write("app/cache/data.txt", "ignored\n")
          .write("app/x/y/tmp/a.txt", "ignored\n")
          .write("app/config/keys.json", "ignored\n")
          .write("app/other/config/keys.json", "not ignored: anchored to app/\n")
          .write("cache", "a file, not a folder\n")
          .write("local.txt", "ignored\n"),
      );
      await writeFile(join(repo.dir, ".git", "info", "exclude"), "# mine\nlocal.txt\n");
      const workspace = gitFailed(repo.dir);
      const check = async (path: string): Promise<string> =>
        reason(await readEligible(workspace, path));

      expect(await check("app/main.py")).toBe("eligible");
      expect(await check("app/cache/data.txt")).toBe("ignored");
      expect(await check("app/x/y/tmp/a.txt")).toBe("ignored");
      expect(await check("app/config/keys.json")).toBe("ignored");
      expect(await check("app/other/config/keys.json")).toBe("eligible");
      expect(await check("cache")).toBe("eligible");
      expect(await check("local.txt")).toBe("ignored");
    });

    test("S-2: a pattern that re-includes a file (!) is not applied, so the file stays ignored", async () => {
      const repo = await build(
        fixture().commit(".gitignore", "*.log\n!keep.log\n").write("keep.log", "maybe\n"),
      );

      expect(reason(await readEligible(gitFailed(repo.dir), "keep.log"))).toBe("ignored");
    });

    test("S-2: a workspace below the repository's top follows the .gitignore files above it", async () => {
      const repo = await build(
        fixture()
          .commit(".gitignore", "*.secret\nsub/generated/\n")
          .commit("sub/a.py", "a\n")
          .write("sub/key.secret", "ignored\n")
          .write("sub/generated/out.py", "ignored\n"),
      );
      await mkdir(join(repo.dir, "sub", "generated"), { recursive: true });
      const workspace = gitFailed(join(repo.dir, "sub"));
      const check = async (path: string): Promise<string> =>
        reason(await readEligible(workspace, path));

      expect(await check("a.py")).toBe("eligible");
      expect(await check("key.secret")).toBe("ignored");
      expect(await check("generated/out.py")).toBe("ignored");
    });
  });

  test("S-2: while git fails, comments, blank lines, escapes and trailing spaces follow git's rules", async () => {
    const repo = await build(
      fixture()
        .commit(".gitignore", "# notes.txt\n\n\\#hash.txt\nspaced.txt   \n")
        .write("notes.txt", "a comment is not a pattern\n")
        .write("#hash.txt", "ignored\n")
        .write("spaced.txt", "ignored\n"),
    );
    const workspace = gitFailed(repo.dir);

    expect(reason(await readEligible(workspace, "notes.txt"))).toBe("eligible");
    expect(reason(await readEligible(workspace, "#hash.txt"))).toBe("ignored");
    expect(reason(await readEligible(workspace, "spaced.txt"))).toBe("ignored");
  });

  test("S-2: while git fails, a name pattern matches at any depth and a folder pattern hides all below", async () => {
    const repo = await build(
      fixture()
        .commit(".gitignore", "node_modules\n*.tmp\n")
        .write("a/b/node_modules/pkg/index.js", "ignored\n")
        .write("a/b/c.tmp", "ignored\n")
        .write("a/b/c.py", "kept\n"),
    );
    const workspace = gitFailed(repo.dir);

    expect(reason(await readEligible(workspace, "a/b/node_modules/pkg/index.js"))).toBe("ignored");
    expect(reason(await readEligible(workspace, "a/b/c.tmp"))).toBe("ignored");
    expect(reason(await readEligible(workspace, "a/b/c.py"))).toBe("eligible");
  });

  test("S-2: outside a git repository, no file is ignored by git", async () => {
    const repo = await build(
      fixture().write("notes.txt", "notes\n").write(".gitignore", "*.txt\n"),
    );

    expect(await readEligible(noGit(repo.dir), join(repo.dir, "notes.txt"))).toEqual({
      ok: true,
      path: "notes.txt",
      content: Buffer.from("notes\n"),
    });
  });

  const blocked = [
    ".env",
    ".env.local",
    ".ENV.production",
    "config/.env",
    "server.pem",
    "certs/private.key",
    "Cert.P12",
    "cert.pfx",
    "id_rsa",
    "id_rsa.pub",
    "id_ed25519",
    "id_ed25519.pub",
    "credentials",
    "credentials.json",
    "aws/Credentials.yml",
    "release.keystore",
    ".npmrc",
    ".pypirc",
    ".env.d/settings.yml",
    "credentials.d/db.yml",
  ];

  test("S-3: blocklisted secret patterns are never snapshotted, even when not gitignored", async () => {
    let builder = fixture();
    for (const [index, path] of blocked.entries()) {
      builder =
        index % 2 === 0 ? builder.commit(path, `${SECRET}\n`) : builder.write(path, `${SECRET}\n`);
    }
    const repo = await build(builder);

    for (const workspace of [inGit(repo.dir), noGit(repo.dir)]) {
      for (const path of blocked) {
        expect(reason(await readEligible(workspace, join(repo.dir, path))), path).toBe("secret");
      }
    }
  });

  test("S-3: names that only look like the blocklist are snapshotted", async () => {
    const lookalikes = ["env.ts", "my.env", "keys.py", "key.ts", "pem.md", "rsa.go", "npmrc.md"];
    let builder = fixture();
    for (const path of lookalikes) builder = builder.write(path, "ok\n");
    const repo = await build(builder);

    for (const path of lookalikes) {
      expect(reason(await readEligible(inGit(repo.dir), join(repo.dir, path))), path).toBe(
        "eligible",
      );
    }
  });

  test("S-4: lingr.exclude patterns apply on top of S-2 and S-3, never instead of them", async () => {
    const repo = await build(
      fixture()
        .commit(".gitignore", "*.tmp\n")
        .commit("src/app.ts", "app\n")
        .commit("src/generated/api.ts", "generated\n")
        .commit("docs/notes.md", "notes\n")
        .write("scratch.tmp", "ignored\n")
        .write(".env", `${SECRET}\n`),
    );
    const workspace = inGit(repo.dir, ["**/generated/**", "*.md", "!.env", "!*.tmp"]);

    expect(reason(await readEligible(workspace, join(repo.dir, "src", "app.ts")))).toBe("eligible");
    expect(
      reason(await readEligible(workspace, join(repo.dir, "src", "generated", "api.ts"))),
    ).toBe("excluded");
    expect(reason(await readEligible(workspace, join(repo.dir, "docs", "notes.md")))).toBe(
      "excluded",
    );
    // A pattern can only exclude more: it never brings back a secret or an ignored file.
    expect(reason(await readEligible(workspace, join(repo.dir, ".env")))).toBe("secret");
    expect(reason(await readEligible(workspace, join(repo.dir, "scratch.tmp")))).toBe("ignored");
  });

  test("S-4: exclude globs support *, **, ?, [...] and {a,b}, and match folders too", async () => {
    const files = [
      "a.js",
      "web.js",
      "lib/b.js",
      "lib/deep/c.ts",
      "v1.txt",
      "v2.txt",
      "vx.txt",
      "out/d.css",
      "Main.java",
    ];
    let builder = fixture();
    for (const path of files) builder = builder.write(path, "x\n");
    const repo = await build(builder);
    const excludedBy = async (pattern: string): Promise<string[]> => {
      const workspace = noGit(repo.dir, [pattern]);
      const out: string[] = [];
      for (const path of files) {
        if (reason(await readEligible(workspace, path)) === "excluded") out.push(path);
      }
      return out;
    };

    expect(await excludedBy("*.js")).toEqual(["a.js", "web.js", "lib/b.js"]);
    expect(await excludedBy("**/b.js")).toEqual(["lib/b.js"]);
    expect(await excludedBy("lib/*.js")).toEqual(["lib/b.js"]);
    expect(await excludedBy("lib/**")).toEqual(["lib/b.js", "lib/deep/c.ts"]);
    expect(await excludedBy("**/*.ts")).toEqual(["lib/deep/c.ts"]);
    expect(await excludedBy("v?.txt")).toEqual(["v1.txt", "v2.txt", "vx.txt"]);
    expect(await excludedBy("v[0-9].txt")).toEqual(["v1.txt", "v2.txt"]);
    expect(await excludedBy("v[!0-9].txt")).toEqual(["vx.txt"]);
    expect(await excludedBy("v[^0-9].txt")).toEqual(["vx.txt"]);
    expect(await excludedBy("**/*.{ts,css}")).toEqual(["lib/deep/c.ts", "out/d.css"]);
    expect(await excludedBy("out")).toEqual(["out/d.css"]);
    expect(await excludedBy("/lib/deep/")).toEqual(["lib/deep/c.ts"]);
    expect(await excludedBy("main.java")).toEqual(["Main.java"]);
    expect(await excludedBy("a.j")).toEqual([]);
    expect(await excludedBy("")).toEqual([]);
    expect(await excludedBy("/")).toEqual([]);
  });

  test("S-5: binary files and files over 1 MB are never snapshotted", async () => {
    const repo = await build(
      fixture()
        .write("limit.txt", "x".repeat(MAX_FILE_BYTES))
        .write("over.txt", "x".repeat(MAX_FILE_BYTES + 1))
        .write("utf8.txt", "caf\u00e9 \u2014 \u{1f600}\n"),
    );
    await writeFile(join(repo.dir, "image.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x1a]));
    const workspace = inGit(repo.dir);

    expect(MAX_FILE_BYTES).toBe(1_000_000);
    expect(reason(await readEligible(workspace, join(repo.dir, "limit.txt")))).toBe("eligible");
    expect(reason(await readEligible(workspace, join(repo.dir, "over.txt")))).toBe("too-large");
    expect(reason(await readEligible(workspace, join(repo.dir, "image.png")))).toBe("binary");
    expect(reason(await readEligible(workspace, join(repo.dir, "utf8.txt")))).toBe("eligible");
  });
});
