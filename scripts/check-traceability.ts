// Traceability check (T-3): every AC and every P, S, C, Q rule in docs/requirements.md
// must have a test whose name starts with its ID, and every test name must start with a
// known ID. Todos are allowed by default; `--release` allows none.
//
// Run with `node scripts/check-traceability.ts [--release]` (Node 22 strips the types).
// Test files are read statically, so this needs neither Vitest nor VS Code to run.

import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript";

export type TestStatus = "todo" | "implemented";

export interface TestCase {
  file: string;
  line: number;
  /** The literal name, or its leading text for a template; undefined when not a literal. */
  name: string | undefined;
  status: TestStatus;
  focused: boolean;
}

export interface RequirementIds {
  /** AC, P, S, C and Q IDs: each needs a test. */
  required: string[];
  /** Required IDs plus test-design IDs (T-n) that a test may also name. */
  known: string[];
}

export interface IdCoverage {
  implemented: number;
  todo: number;
}

export interface Report {
  required: string[];
  ids: Map<string, IdCoverage>;
  errors: string[];
}

export interface SourceFile {
  path: string;
  source: string;
}

const REQUIRED_PREFIXES = ["AC", "P", "S", "C", "Q"];
// Test design (T-n) and decisions (D-n) may be named by tests but need none.
const KNOWN_ONLY_PREFIXES = ["T", "D"];
const ID_IN_BULLET = /^- \*\*([A-Z]+-\d+(?:\.\d+)?)\*\*/;
const ID_IN_TABLE_ROW = /^\|\s*([A-Z]+-\d+(?:\.\d+)?)\s*\|/;
const ID_AT_NAME_START = /^([A-Z]+-\d+(?:\.\d+)?): /;

const TEST_FUNCTIONS = new Set(["test", "it"]);
/** `test.<modifier>(name, fn)` */
const DIRECT_MODIFIERS = new Set(["todo", "skip", "only", "concurrent", "sequential", "fails"]);
/** `test.<modifier>(...)(name, fn)` */
const CURRIED_MODIFIERS = new Set(["each", "for", "skipIf", "runIf"]);

const prefixOf = (id: string): string => id.slice(0, id.indexOf("-"));

export function parseRequirementIds(markdown: string): RequirementIds {
  const found: string[] = [];
  for (const line of markdown.split(/\r?\n/)) {
    const id = ID_IN_BULLET.exec(line)?.[1] ?? ID_IN_TABLE_ROW.exec(line)?.[1];
    if (id !== undefined && !found.includes(id)) found.push(id);
  }
  const required = found.filter((id) => REQUIRED_PREFIXES.includes(prefixOf(id)));
  const knownOnly = found.filter((id) => KNOWN_ONLY_PREFIXES.includes(prefixOf(id)));
  return { required, known: [...required, ...knownOnly] };
}

interface TestCall {
  modifier: string | undefined;
  args: ts.NodeArray<ts.Expression>;
}

function asTestCall(call: ts.CallExpression): TestCall | undefined {
  const callee = call.expression;
  if (ts.isIdentifier(callee) && TEST_FUNCTIONS.has(callee.text)) {
    return { modifier: undefined, args: call.arguments };
  }
  if (
    ts.isPropertyAccessExpression(callee) &&
    ts.isIdentifier(callee.expression) &&
    TEST_FUNCTIONS.has(callee.expression.text) &&
    DIRECT_MODIFIERS.has(callee.name.text)
  ) {
    return { modifier: callee.name.text, args: call.arguments };
  }
  if (
    ts.isCallExpression(callee) &&
    ts.isPropertyAccessExpression(callee.expression) &&
    ts.isIdentifier(callee.expression.expression) &&
    TEST_FUNCTIONS.has(callee.expression.expression.text) &&
    CURRIED_MODIFIERS.has(callee.expression.name.text)
  ) {
    return { modifier: callee.expression.name.text, args: call.arguments };
  }
  return undefined;
}

function literalName(node: ts.Expression | undefined): string | undefined {
  if (node === undefined) return undefined;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isTemplateExpression(node)) return node.head.text;
  return undefined;
}

export function collectTests(file: string, source: string): TestCase[] {
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.ES2022, true);
  const tests: TestCase[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const call = asTestCall(node);
      if (call !== undefined) {
        const pending = call.modifier === "todo" || call.modifier === "skip";
        tests.push({
          file,
          line: sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1,
          name: literalName(call.args[0]),
          status: pending || call.args.length < 2 ? "todo" : "implemented",
          focused: call.modifier === "only",
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return tests;
}

export function checkTraceability(
  requirementsMarkdown: string,
  files: readonly SourceFile[],
  options: { release?: boolean } = {},
): Report {
  const release = options.release ?? false;
  const { required, known } = parseRequirementIds(requirementsMarkdown);
  const ids = new Map<string, IdCoverage>(known.map((id) => [id, { implemented: 0, todo: 0 }]));
  const errors: string[] = [];

  for (const { path, source } of files) {
    for (const test of collectTests(path, source)) {
      const where = `${test.file}:${String(test.line)}`;
      if (test.name === undefined) {
        errors.push(`${where} test name must be a string literal starting with an ID`);
        continue;
      }
      const id = ID_AT_NAME_START.exec(test.name)?.[1];
      if (id === undefined) {
        errors.push(
          `${where} test "${test.name}" does not start with an AC or rule ID (e.g. "AC-4.2: ")`,
        );
        continue;
      }
      const coverage = ids.get(id);
      if (coverage === undefined) {
        errors.push(`${where} test "${test.name}" names unknown ID ${id}`);
        continue;
      }
      if (test.focused) errors.push(`${where} test "${test.name}" is focused with .only`);
      if (test.status === "todo") {
        coverage.todo += 1;
        if (release) errors.push(`${where} test "${test.name}" is a todo; a release allows none`);
      } else {
        coverage.implemented += 1;
      }
    }
  }

  for (const id of required) {
    const coverage = ids.get(id) ?? { implemented: 0, todo: 0 };
    if (coverage.implemented + coverage.todo === 0) errors.push(`${id} has no test`);
    else if (release && coverage.implemented === 0) errors.push(`${id} has no implemented test`);
  }

  return { required, ids, errors };
}

type IdState = "implemented" | "todo" | "missing";

function stateOf(coverage: IdCoverage | undefined): IdState {
  if (coverage === undefined) return "missing";
  if (coverage.implemented > 0) return "implemented";
  return coverage.todo > 0 ? "todo" : "missing";
}

export function formatReport(report: Report): string {
  const states = report.required.map((id) => ({ id, state: stateOf(report.ids.get(id)) }));
  const tally = (ofIds: typeof states) => {
    const count = (state: IdState) => ofIds.filter((entry) => entry.state === state).length;
    return `${String(count("implemented"))} implemented, ${String(count("todo"))} todo, ${String(count("missing"))} missing`;
  };

  const lines = [`Traceability: ${String(states.length)} required IDs, ${tally(states)}`];
  for (const prefix of REQUIRED_PREFIXES) {
    const group = states.filter(({ id }) => prefixOf(id) === prefix);
    lines.push(`  ${prefix.padEnd(3)} ${String(group.length)} required: ${tally(group)}`);
  }
  const listOf = (state: IdState) =>
    states.filter((entry) => entry.state === state).map(({ id }) => id);
  const todo = listOf("todo");
  const missing = listOf("missing");
  if (todo.length > 0) lines.push(`Todo: ${todo.join(", ")}`);
  if (missing.length > 0) lines.push(`Missing: ${missing.join(", ")}`);
  if (report.errors.length > 0) {
    const n = report.errors.length;
    lines.push("", `${String(n)} error${n === 1 ? "" : "s"}:`);
    lines.push(...report.errors.map((error) => `  ${error}`));
  }
  return lines.join("\n");
}

export function findTestFiles(root: string): SourceFile[] {
  return readdirSync(join(root, "test"), { recursive: true, encoding: "utf8" })
    .map((relativePath) => relativePath.split("\\").join("/"))
    .filter((relativePath) => relativePath.endsWith(".test.ts"))
    .sort()
    .map((relativePath) => ({
      path: `test/${relativePath}`,
      source: readFileSync(join(root, "test", relativePath), "utf8"),
    }));
}

function main(argv: readonly string[]): number {
  const root = resolve(import.meta.dirname, "..");
  const requirements = readFileSync(join(root, "docs", "requirements.md"), "utf8");
  const report = checkTraceability(requirements, findTestFiles(root), {
    release: argv.includes("--release"),
  });
  console.log(formatReport(report));
  return report.errors.length === 0 ? 0 : 1;
}

if (resolve(process.argv[1] ?? "") === import.meta.filename) {
  process.exitCode = main(process.argv.slice(2));
}
