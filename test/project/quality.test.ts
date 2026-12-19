import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, test } from "vitest";
import { checkTraceability, findTestFiles } from "../../scripts/check-traceability";
import config from "../../vitest.config.mjs";

/** A text file with its line endings as LF, as Windows checkouts may turn them into CRLF. */
const readText = async (path: string): Promise<string> =>
  (await readFile(path, "utf8")).replaceAll("\r\n", "\n");

const run = promisify(execFile);

/** Tests in a file: `test(` and `test.each(...)(` calls, todos excluded. */
const testCount = (source: string): number =>
  source.match(/^\s*test(\.each\([^)]*\))?\(/gm)?.length ?? 0;

describe("NFR-Q Quality and process", () => {
  test("Q-1: every acceptance criterion and rule has an implemented test, and none is a todo", async () => {
    const requirements = await readFile("docs/requirements.md", "utf8");
    const report = checkTraceability(requirements, findTestFiles("."), { release: true });
    expect(report.errors).toEqual([]);
  });

  test("Q-2: the core engine has no vscode imports and holds at least 80% of all tests", async () => {
    const core = (await readdir("src/core", { recursive: true })).filter((f) => f.endsWith(".ts"));
    for (const file of core) {
      const source = await readFile(join("src/core", file), "utf8");
      expect(source, file).not.toMatch(/from\s+["']vscode["']|require\(["']vscode["']\)/);
    }
    // Tests of the extension: those that run in VS Code, and those of the core engine.
    // Tests of the project's own tooling (test/project, test/helpers) count as neither.
    let inVsCode = 0;
    let ofCore = 0;
    for (const file of await readdir("test", { recursive: true })) {
      const path = file.split("\\").join("/");
      if (!path.endsWith(".test.ts")) continue;
      const source = await readFile(join("test", file), "utf8");
      if (path.startsWith("integration/") || path.endsWith(".vscode.test.ts")) {
        inVsCode += testCount(source);
      } else if (/from\s+["'](\.\.\/)+src\/core\//.test(source)) {
        ofCore += testCount(source);
      }
    }
    expect(ofCore / (ofCore + inVsCode)).toBeGreaterThanOrEqual(0.8);
  });

  test("Q-3: core engine line coverage is at least 90%", async () => {
    const coverage = config.test?.coverage;
    expect(coverage?.include).toEqual(["src/core/**/*.ts"]);
    expect(
      coverage && "thresholds" in coverage ? coverage.thresholds?.lines : 0,
    ).toBeGreaterThanOrEqual(90);
    // CI measures it: the unit tests run with coverage, which fails under the threshold.
    const pkg = JSON.parse(await readFile("package.json", "utf8")) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts["test:unit"]).toBe("vitest run --coverage");
    expect(await readText(".github/workflows/ci.yml")).toMatch(/run: npm run test:unit/);
  });

  test("Q-4: CI runs type check, lint, unit, integration and performance tests and a dependency scan on every push", async () => {
    const ci = await readText(".github/workflows/ci.yml");
    expect(ci).toMatch(/^on:\n {2}push:\n/m);
    for (const step of [
      "npm run typecheck",
      "npm run lint",
      "npm run test:unit",
      "npm run test:integration",
      "npm audit --audit-level=high",
    ]) {
      expect(ci).toContain(`run: ${step}`);
    }
    // Performance tests run with the others: test/perf under Vitest, *.vscode.test.ts in VS Code.
    expect(config.test?.include).toEqual(["test/**/*.test.ts"]);
    expect(await readText("esbuild.mjs")).toContain('file.endsWith(".vscode.test.ts")');
    expect((await readdir("test/perf")).length).toBeGreaterThan(0);
  });

  test("Q-5: every bug fix starts with a failing test that reproduces it", async () => {
    // A fix to Lingr's code comes with the test that reproduces the bug, in the same commit.
    const { stdout: shallow } = await run("git", ["rev-parse", "--is-shallow-repository"]);
    expect(shallow.trim(), "Q-5 needs the full history: check out with fetch-depth 0").toBe(
      "false",
    );
    const { stdout } = await run("git", [
      "log",
      "--no-merges",
      "--format=%x00%H %s",
      "--name-only",
    ]);
    const untested = stdout
      .split("\0")
      .filter(Boolean)
      .map((entry) => {
        const [header = "", ...files] = entry.split("\n").filter(Boolean);
        return { header, files };
      })
      .filter(({ header }) => /^\S+ fix(\(|:|!)/.test(header))
      .filter(({ files }) => files.some((f) => f.startsWith("src/")))
      .filter(({ files }) => !files.some((f) => f.startsWith("test/")))
      .map(({ header }) => header);
    expect(untested).toEqual([]);
  });
});
