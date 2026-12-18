// Temporary git repository builder for tests (T-2). Fixed author names, emails and
// dates make every build of the same steps produce identical commit hashes.
//
//   const repo = await fixture()
//     .commit("payments.py", v1, { author: "Dana" })
//     .commit("payments.py", v2)
//     .write("payments.py", v3)   // uncommitted working-tree change
//     .build();                   // returns { dir, cleanup }
//
// fixture({ objectFormat: "sha256" }) creates a SHA-256 repository (AC-4.5).

import { execFile } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

export interface FixtureOptions {
  objectFormat?: "sha1" | "sha256";
}

export interface CommitOptions {
  /** Author and committer name. The email is derived from it. */
  author?: string;
  message?: string;
}

export interface FixtureRepo {
  /** Real path of the repository's working tree. */
  dir: string;
  cleanup: () => Promise<void>;
}

export const DEFAULT_AUTHOR = "Lingr Test";
/** 2026-01-01T00:00:00Z; commit n is dated n hours later. */
const FIRST_COMMIT_EPOCH_SECONDS = Date.UTC(2026, 0, 1) / 1000;
const SECONDS_PER_COMMIT = 3600;

type Step =
  | { kind: "commit"; path: string; content: string; options: CommitOptions }
  | { kind: "write"; path: string; content: string };

export const emailFor = (name: string): string =>
  `${name.trim().toLowerCase().replace(/\s+/g, "-")}@example.com`;

export class FixtureBuilder {
  readonly #options: FixtureOptions;
  readonly #steps: Step[] = [];

  constructor(options: FixtureOptions = {}) {
    this.#options = options;
  }

  /** Writes `content` to `path` and commits it. */
  commit(path: string, content: string, options: CommitOptions = {}): this {
    this.#steps.push({ kind: "commit", path, content, options });
    return this;
  }

  /** Writes `content` to `path` without committing it. */
  write(path: string, content: string): this {
    this.#steps.push({ kind: "write", path, content });
    return this;
  }

  async build(): Promise<FixtureRepo> {
    const root = await realpath(await mkdtemp(join(tmpdir(), "lingr-fixture-")));
    const cleanup = () => rm(root, { recursive: true, force: true, maxRetries: 5 });
    try {
      const dir = join(root, "repo");
      const globalConfig = join(root, "gitconfig");
      await mkdir(dir);
      await writeFile(globalConfig, "");
      await this.#run(dir, globalConfig);
      return { dir, cleanup };
    } catch (error) {
      await cleanup();
      throw error;
    }
  }

  async #run(dir: string, globalConfig: string): Promise<void> {
    const git = gitIn(dir, globalConfig);
    const format = this.#options.objectFormat;
    await git([
      "init",
      "--quiet",
      "--initial-branch=main",
      ...(format ? [`--object-format=${format}`] : []),
    ]);
    await git(["config", "core.autocrlf", "false"]);
    await git(["config", "commit.gpgsign", "false"]);

    let commitIndex = 0;
    for (const step of this.#steps) {
      const target = resolve(dir, step.path);
      const fromRoot = relative(dir, target);
      if (fromRoot.startsWith("..") || isAbsolute(fromRoot)) {
        throw new Error(`Path ${step.path} is outside the fixture repository`);
      }
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, step.content);
      if (step.kind === "write") continue;

      const author = step.options.author ?? DEFAULT_AUTHOR;
      const date = `${String(FIRST_COMMIT_EPOCH_SECONDS + commitIndex * SECONDS_PER_COMMIT)} +0000`;
      const identity = {
        GIT_AUTHOR_NAME: author,
        GIT_AUTHOR_EMAIL: emailFor(author),
        GIT_AUTHOR_DATE: date,
        GIT_COMMITTER_NAME: author,
        GIT_COMMITTER_EMAIL: emailFor(author),
        GIT_COMMITTER_DATE: date,
      };
      await git(["add", "--", fromRoot]);
      const message = step.options.message ?? `Update ${step.path}`;
      await git(["commit", "--quiet", "--no-verify", "-m", message], identity);
      commitIndex += 1;
    }
  }
}

/** Runs git in `dir`, isolated from the user's and the system's git configuration. */
function gitIn(dir: string, globalConfig: string) {
  const baseEnv = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")),
  );
  return async (args: string[], extraEnv: Record<string, string> = {}): Promise<void> => {
    await run("git", args, {
      cwd: dir,
      windowsHide: true,
      env: {
        ...baseEnv,
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: globalConfig,
        GIT_TERMINAL_PROMPT: "0",
        ...extraEnv,
      },
    });
  };
}

export function fixture(options: FixtureOptions = {}): FixtureBuilder {
  return new FixtureBuilder(options);
}
