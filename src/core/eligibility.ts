// The only place paths are accepted (coding rules, T-5). A file is read only after its path
// passes every rule: inside the workspace after symlinks are resolved, not Lingr's or git's
// own files, not a blocklisted secret (S-3), not excluded (S-4) and not ignored by git (S-2).
// Its content is then checked for size and binary data (S-5) and its line count (AC-13.3).
import { type FileHandle, open, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import type { Git } from "./git/runner";
import { BINARY_SCAN, lineCount, MAX_LINES } from "./limits";

/** S-5: files over 1 MB are never snapshotted. MB is read as 1,000,000 bytes. */
export const MAX_FILE_BYTES = 1_000_000;

/** S-3: never snapshotted, even if not gitignored. Matched against every path segment. */
export const SECRET_PATTERNS = [
  ".env*",
  "*.pem",
  "*.key",
  "*.p12",
  "*.pfx",
  "id_rsa*",
  "id_ed25519*",
  "credentials*",
  "*.keystore",
  ".npmrc",
  ".pypirc",
] as const;

/** Folders that hold Lingr's and git's own files. */
const INTERNAL = new Set([".lingr", ".git"]);

export type Repository = { kind: "git"; git: Git } | { kind: "none" };

export interface Workspace {
  /** The workspace folder. A git runner in `repository` must run in this folder. */
  root: string;
  repository: Repository;
  /** `lingr.exclude` globs, relative to the workspace folder (S-4). */
  exclude: readonly string[];
}

export type Ineligible =
  | "outside"
  | "internal"
  | "secret"
  | "excluded"
  | "ignored"
  | "git-failed"
  | "unreadable"
  | "too-large"
  | "binary"
  | "too-long";

export type Eligibility =
  | { ok: true; /** Workspace-relative, `/`-separated. */ path: string; content: Buffer }
  | { ok: false; reason: Ineligible };

const no = (reason: Ineligible): Eligibility => ({ ok: false, reason });

/**
 * Reads `file` (absolute, or relative to the workspace root) if it may be snapshotted.
 * Nothing is read from a path that fails a rule.
 */
export async function readEligible(workspace: Workspace, file: string): Promise<Eligibility> {
  const root = resolve(workspace.root);
  const given = inside(root, resolve(root, file));
  if (given === undefined) return no("outside");
  let real: string;
  let realRoot: string;
  try {
    real = await realpath(resolve(root, file));
    realRoot = await realpath(root);
  } catch {
    return no("unreadable");
  }
  const resolved = inside(realRoot, real);
  if (resolved === undefined) return no("outside");

  const paths = [...new Set([given, resolved])];
  const segments = paths.flatMap((path) => path.split("/"));
  if (segments.some((segment) => INTERNAL.has(segment.toLowerCase()))) return no("internal");
  if (segments.some((segment) => SECRET_MATCHERS.some((matcher) => matcher.test(segment)))) {
    return no("secret");
  }
  const excluded = workspace.exclude.map(excludeMatcher);
  if (paths.some((path) => excluded.some((matches) => matches(path)))) return no("excluded");

  const handle = await open(real, "r").catch(() => undefined);
  if (handle === undefined) return no("unreadable");
  try {
    const info = await handle.stat();
    if (!info.isFile()) return no("unreadable");
    if (workspace.repository.kind === "git") {
      const listed = await gitListed(workspace.repository.git, paths);
      if (listed === undefined) return no("git-failed");
      if (!paths.every((path) => listed.has(path))) return no("ignored");
    }
    // Read one byte past the limit at most, so a huge file is never loaded whole.
    const content = await readUpTo(handle, MAX_FILE_BYTES + 1);
    const problem = contentProblem(content);
    if (problem !== undefined) return no(problem);
    return { ok: true, path: given, content };
  } finally {
    await handle.close();
  }
}

/**
 * S-5 for content of any origin, such as unsaved editor text (AC-7.4); also files over
 * 10,000 lines, which Lingr skips (AC-13.3).
 */
export function contentProblem(
  content: Uint8Array,
): "too-large" | "binary" | "too-long" | undefined {
  if (content.length > MAX_FILE_BYTES) return "too-large";
  if (content.subarray(0, BINARY_SCAN).includes(0)) return "binary";
  if (lineCount(content) > MAX_LINES) return "too-long";
  return undefined;
}

async function readUpTo(handle: FileHandle, limit: number): Promise<Buffer> {
  const buffer = Buffer.alloc(limit);
  let filled = 0;
  while (filled < limit) {
    const { bytesRead } = await handle.read(buffer, filled, limit - filled, filled);
    if (bytesRead === 0) break;
    filled += bytesRead;
  }
  return buffer.subarray(0, filled);
}

/** `path` relative to `root` with `/` separators, or undefined when it is outside `root`. */
function inside(root: string, path: string): string | undefined {
  const fromRoot = relative(root, path);
  if (fromRoot === ".." || fromRoot.startsWith(`..${sep}`) || isAbsolute(fromRoot)) {
    return undefined;
  }
  return fromRoot.split(sep).join("/");
}

/** Whether git tracks `path`, or leaves it untracked without ignoring it; false if git fails. */
export async function gitKnows(git: Git, path: string): Promise<boolean> {
  return (await gitListed(git, [path]))?.has(path) ?? false;
}

/** The paths git tracks, or leaves untracked without ignoring (S-2); undefined if git fails. */
async function gitListed(git: Git, paths: readonly string[]): Promise<Set<string> | undefined> {
  try {
    const output = await git([
      "ls-files",
      "-z",
      "--cached",
      "--others",
      "--exclude-standard",
      "--",
      ...paths,
    ]);
    return new Set(output.split("\0"));
  } catch {
    return undefined;
  }
}

const SECRET_MATCHERS = SECRET_PATTERNS.map((pattern) => globRegExp(pattern));

/**
 * S-4: a pattern without a `/` matches any file or folder name; one with a `/` matches the
 * path from the workspace root, or a folder on it. Matching ignores case, so a pattern
 * never misses a file on a case-insensitive disk.
 */
function excludeMatcher(pattern: string): (path: string) => boolean {
  const trimmed = pattern
    .trim()
    .replace(/^\.?\//, "")
    .replace(/\/+$/, "");
  const regExp = globRegExp(trimmed);
  if (!trimmed.includes("/")) {
    return (path) => path.split("/").some((segment) => regExp.test(segment));
  }
  return (path) => {
    const segments = path.split("/");
    return segments.some((_, index) => regExp.test(segments.slice(0, index + 1).join("/")));
  };
}

/** A glob with `*`, `**`, `?`, `[...]` (`!` or `^` negates) and `{a,b}`, as a whole-string match. */
function globRegExp(glob: string): RegExp {
  return new RegExp(`^${globSource(glob)}$`, "i");
}

function globSource(glob: string): string {
  let out = "";
  for (let i = 0; i < glob.length; i++) {
    const char = glob.charAt(i);
    if (char === "*" && glob.charAt(i + 1) === "*") {
      const slash = glob.charAt(i + 2) === "/";
      out += slash ? "(?:.*/)?" : ".*";
      i += slash ? 2 : 1;
    } else if (char === "*") {
      out += "[^/]*";
    } else if (char === "?") {
      out += "[^/]";
    } else if (char === "[" && glob.indexOf("]", i + 2) !== -1) {
      const end = glob.indexOf("]", i + 2);
      const body = glob.slice(i + 1, end);
      const negated = body.startsWith("!") || body.startsWith("^");
      const members = (negated ? body.slice(1) : body).replace(/[\\\]^]/g, "\\$&");
      out += negated ? `[^/${members}]` : `[${members}]`;
      i = end;
    } else if (char === "{" && glob.indexOf("}", i) !== -1) {
      const end = glob.indexOf("}", i);
      const options = glob.slice(i + 1, end).split(",");
      out += `(?:${options.map(globSource).join("|")})`;
      i = end;
    } else {
      out += char.replace(/[.+^$(){}|[\]\\/]/g, "\\$&");
    }
  }
  return out;
}
