// AC-13.4: notices when git stops working in a repository (missing, or failing on every
// command), so Lingr can fall back to session ghosts with one error message, and notices
// when it works again. An error from one command, such as a path HEAD lacks, is not a failure:
// a command that never fails in a working repository tells the two apart.
import type { Git } from "./runner";

/** Always succeeds in a repository where git works. */
const PROBE = ["rev-parse", "--git-dir"] as const;

/**
 * After git was seen working, ordinary errors start no check for this long: a file HEAD lacks
 * fails `git show` on every refresh, and each check is one more process to start.
 */
export const CHECK_INTERVAL_MS = 5_000;

/** Git could not be started at all. */
const missing = (error: unknown): boolean =>
  (error as { code?: unknown } | undefined)?.code === "ENOENT";

export interface GitHealthOptions {
  git: Git;
  /** Git went from working to failing. */
  failed: (error: unknown) => void;
  /** Git went from failing to working. */
  recovered?: () => void;
  now?: () => number;
}

export class GitHealth {
  readonly #options: GitHealthOptions;
  #ok = true;
  #probing: Promise<boolean> | undefined;
  /** When a check last found git working. */
  #workedAt: number | undefined;

  constructor(options: GitHealthOptions) {
    this.#options = options;
  }

  /** Whether git worked when last used or checked. */
  get ok(): boolean {
    return this.#ok;
  }

  /** The git runner, watched: an error while git seemed to work starts a check. */
  readonly git: Git = async (args) => {
    try {
      return await this.#options.git(args);
    } catch (error) {
      if (this.#ok) {
        if (missing(error)) this.#fail(error);
        else if (this.#due()) void this.check();
      }
      throw error;
    }
  };

  #now(): number {
    return (this.#options.now ?? Date.now)();
  }

  #due(): boolean {
    return this.#workedAt === undefined || this.#now() - this.#workedAt >= CHECK_INTERVAL_MS;
  }

  #fail(error: unknown): void {
    if (!this.#ok) return;
    this.#ok = false;
    this.#options.failed(error);
  }

  /** Asks git whether it works, reporting a change either way. */
  check(): Promise<boolean> {
    this.#probing ??= this.#probe().finally(() => {
      this.#probing = undefined;
    });
    return this.#probing;
  }

  /** Resolves once a check in progress has finished. */
  async settled(): Promise<void> {
    await this.#probing;
  }

  async #probe(): Promise<boolean> {
    try {
      await this.#options.git(PROBE);
    } catch (error) {
      this.#fail(error);
      return false;
    }
    this.#workedAt = this.#now();
    if (!this.#ok) {
      this.#ok = true;
      this.#options.recovered?.();
    }
    return true;
  }
}

/** The one error message for a git failure (AC-13.4). */
export function gitFailureMessage(error: unknown): string {
  if (missing(error)) {
    return "Lingr could not find git, so it shows session ghosts only. Install git 2.20 or newer, or set git.path.";
  }
  const text = error instanceof Error ? error.message : String(error);
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
  const reason = lines.find((line) => /^(fatal|error):/.test(line)) ?? lines[0] ?? "unknown error";
  return `Lingr: git failed (${reason}), so Lingr shows session ghosts only until git works again.`;
}
