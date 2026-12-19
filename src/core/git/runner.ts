// Git command-line runner (D-1). Git always runs with an argument array and shell: false.
// execFile is read each time git runs (the bundle reads the import live), so the P-1 test can
// count every process the extension starts.
import { execFile } from "node:child_process";
import { promisify } from "node:util";

/** Runs git with these arguments in the repository and resolves with its standard output. */
export type Git = (args: readonly string[]) => Promise<string>;

export interface GitRunnerOptions {
  /**
   * The git executable: from VS Code's git extension, or `git` on the PATH. A function is
   * asked each time git runs, as the git extension may report its path later.
   */
  gitPath: string | (() => string);
  /** The repository's working-tree root. */
  cwd: string;
}

/** Commit reads can return whole files twice over; files over the size limit are skipped. */
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

export function gitRunner({ gitPath, cwd }: GitRunnerOptions): Git {
  const env = {
    ...process.env,
    // Paths are file names, never patterns; background reads take no optional locks.
    GIT_LITERAL_PATHSPECS: "1",
    GIT_OPTIONAL_LOCKS: "0",
    GIT_TERMINAL_PROMPT: "0",
  };
  return async (args) => {
    const run = promisify(execFile);
    const { stdout } = await run(
      typeof gitPath === "string" ? gitPath : gitPath(),
      ["-c", "core.quotepath=false", "-c", "color.ui=false", ...args],
      { cwd, env, shell: false, windowsHide: true, maxBuffer: MAX_OUTPUT_BYTES, encoding: "utf8" },
    );
    return stdout;
  };
}

/**
 * D-1: use the git that VS Code's built-in git extension found, when it reports a path;
 * otherwise `git` on the PATH.
 */
export function resolveGitPath(fromExtension: string | undefined): string {
  const path = fromExtension?.trim();
  return path === undefined || path === "" ? "git" : path;
}
