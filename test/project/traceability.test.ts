import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import {
  checkTraceability,
  collectTests,
  formatReport,
  parseRequirementIds,
} from "../../scripts/check-traceability";

const requirementsMd = [
  "### FR-1 Incoming lines",
  "- **AC-1.1** Given a tracked file, then it is highlighted.",
  "- **AC-1.2** Given an incoming line, then the highlight goes.",
  "| ID | Requirement | Budget |",
  "| --- | --- | --- |",
  "| P-1 | Typing is never blocked | 0 ms |",
  "- **S-1** Lingr makes no network requests.",
  "- **C-1** Uses only the stable API.",
  "- **Q-1** Test-first.",
  "| T-3 | Traceability | AC ID at the start of every test name | detail |",
  "| D-7 | Palette | Blue / orange / purple | overridable |",
].join("\n");

const file = (path: string, source: string) => ({ path, source });

describe("parseRequirementIds", () => {
  test("T-3: reads AC, P, S, C and Q IDs as required, and T and D IDs as known", () => {
    const ids = parseRequirementIds(requirementsMd);
    expect(ids.required).toEqual(["AC-1.1", "AC-1.2", "P-1", "S-1", "C-1", "Q-1"]);
    expect(ids.known).toEqual([...ids.required, "T-3", "D-7"]);
  });

  test("T-3: finds every ID in docs/requirements.md", () => {
    const markdown = readFileSync(join(__dirname, "../../docs/requirements.md"), "utf8");
    const { required, known } = parseRequirementIds(markdown);
    const count = (prefix: string) => required.filter((id) => id.startsWith(prefix)).length;
    expect(count("AC-")).toBe(55);
    expect(count("P-")).toBe(7);
    expect(count("S-")).toBe(8);
    expect(count("C-")).toBe(6);
    expect(count("Q-")).toBe(5);
    expect(known.filter((id) => id.startsWith("T-"))).toHaveLength(7);
    expect(known.filter((id) => id.startsWith("D-"))).toHaveLength(8);
  });
});

describe("collectTests", () => {
  test("T-3: classifies todos, Mocha pending tests and implemented tests", () => {
    const source = [
      'test.todo("AC-1.1: highlighted");',
      'it.todo("AC-1.2: highlight goes");',
      'test("P-1: pending in Mocha");',
      'test("S-1: implemented", () => {});',
      'it("C-1: implemented with it", async () => {});',
      'test.skip("Q-1: skipped", () => {});',
      'describe("not a test", () => {});',
      'suite("not a test either", () => {});',
    ].join("\n");
    const tests = collectTests("a.test.ts", source).map(({ name, status }) => [name, status]);
    expect(tests).toEqual([
      ["AC-1.1: highlighted", "todo"],
      ["AC-1.2: highlight goes", "todo"],
      ["P-1: pending in Mocha", "todo"],
      ["S-1: implemented", "implemented"],
      ["C-1: implemented with it", "implemented"],
      ["Q-1: skipped", "todo"],
    ]);
  });

  test("T-3: reads names from template literals and from test.each tables", () => {
    const source = [
      "test(`AC-1.1: case ${1}`, () => {});",
      "test(`AC-1.2: plain template`, () => {});",
      'test.each([1, 2])("P-1: case %i", (n) => {});',
      'test.skipIf(true)("S-1: platform specific", () => {});',
    ].join("\n");
    const tests = collectTests("a.test.ts", source).map(({ name, status }) => [name, status]);
    expect(tests).toEqual([
      ["AC-1.1: case ", "implemented"],
      ["AC-1.2: plain template", "implemented"],
      ["P-1: case %i", "implemented"],
      ["S-1: platform specific", "implemented"],
    ]);
  });

  test("T-3: records the line of each test and flags names that are not literals", () => {
    const tests = collectTests("a.test.ts", 'const n = "x";\n\ntest(n, () => {});');
    expect(tests).toEqual([
      { file: "a.test.ts", line: 3, name: undefined, status: "implemented", focused: false },
    ]);
  });

  test("T-3: marks focused tests", () => {
    const [focused] = collectTests("a.test.ts", 'test.only("AC-1.1: x", () => {});');
    expect(focused?.focused).toBe(true);
  });
});

describe("checkTraceability", () => {
  const allTodo = file(
    "todo.test.ts",
    ["AC-1.1", "AC-1.2", "P-1", "S-1", "C-1", "Q-1"]
      .map((id) => `test.todo("${id}: later");`)
      .join("\n"),
  );

  test("T-3: passes with todos allowed and reports every ID as todo", () => {
    const report = checkTraceability(requirementsMd, [allTodo]);
    expect(report.errors).toEqual([]);
    expect(report.ids.get("AC-1.1")).toEqual({ implemented: 0, todo: 1 });
    expect(report.ids.get("T-3")).toEqual({ implemented: 0, todo: 0 });
  });

  test("T-3: fails on a required ID with no test", () => {
    const partial = file("p.test.ts", 'test.todo("AC-1.1: only this one");');
    const { errors } = checkTraceability(requirementsMd, [partial]);
    expect(errors).toEqual([
      "AC-1.2 has no test",
      "P-1 has no test",
      "S-1 has no test",
      "C-1 has no test",
      "Q-1 has no test",
    ]);
  });

  test("T-3: fails on a test naming an unknown ID", () => {
    const unknown = file("u.test.ts", 'test("AC-9.9: ghost", () => {});');
    const { errors } = checkTraceability(requirementsMd, [allTodo, unknown]);
    expect(errors).toEqual(['u.test.ts:1 test "AC-9.9: ghost" names unknown ID AC-9.9']);
  });

  test("T-3: fails on a test name that does not start with an ID", () => {
    const bad = file("b.test.ts", 'test("works", () => {});\ntest("see AC-1.1: x", () => {});');
    const { errors } = checkTraceability(requirementsMd, [allTodo, bad]);
    expect(errors).toEqual([
      'b.test.ts:1 test "works" does not start with an AC or rule ID (e.g. "AC-4.2: ")',
      'b.test.ts:2 test "see AC-1.1: x" does not start with an AC or rule ID (e.g. "AC-4.2: ")',
    ]);
  });

  test("T-3: fails on a test name that is not a literal", () => {
    const bad = file("n.test.ts", "test(name, () => {});");
    const { errors } = checkTraceability(requirementsMd, [allTodo, bad]);
    expect(errors).toEqual(["n.test.ts:1 test name must be a string literal starting with an ID"]);
  });

  test("T-3: fails on a focused test", () => {
    const focused = file("f.test.ts", 'test.only("AC-1.1: x", () => {});');
    const { errors } = checkTraceability(requirementsMd, [allTodo, focused]);
    expect(errors).toEqual(['f.test.ts:1 test "AC-1.1: x" is focused with .only']);
  });

  test("T-3: in release mode, fails on any todo and on any required ID without a passing test", () => {
    const mixed = file(
      "m.test.ts",
      [
        'test("AC-1.1: done", () => {});',
        'test.todo("AC-1.1: still todo");',
        'test.todo("AC-1.2: todo only");',
        'test("P-1: done", () => {});',
        'test("S-1: done", () => {});',
        'test("C-1: done", () => {});',
        'test("Q-1: done", () => {});',
      ].join("\n"),
    );
    const { errors } = checkTraceability(requirementsMd, [mixed], { release: true });
    expect(errors).toEqual([
      'm.test.ts:2 test "AC-1.1: still todo" is a todo; a release allows none',
      'm.test.ts:3 test "AC-1.2: todo only" is a todo; a release allows none',
      "AC-1.2 has no implemented test",
    ]);
  });

  test("T-3: in release mode, passes when every required ID has an implemented test", () => {
    const done = file(
      "d.test.ts",
      ["AC-1.1", "AC-1.2", "P-1", "S-1", "C-1", "Q-1"]
        .map((id) => `test("${id}: done", () => {});`)
        .join("\n"),
    );
    expect(checkTraceability(requirementsMd, [done], { release: true }).errors).toEqual([]);
  });
});

describe("formatReport", () => {
  test("T-3: summarizes each ID group and lists todo and missing IDs", () => {
    const source = [
      'test("AC-1.1: done", () => {});',
      'test.todo("AC-1.2: later");',
      'test.todo("P-1: later");',
    ].join("\n");
    const report = checkTraceability(requirementsMd, [file("r.test.ts", source)]);
    expect(formatReport(report)).toBe(
      [
        "Traceability: 6 required IDs, 1 implemented, 2 todo, 3 missing",
        "  AC  2 required: 1 implemented, 1 todo, 0 missing",
        "  P   1 required: 0 implemented, 1 todo, 0 missing",
        "  S   1 required: 0 implemented, 0 todo, 1 missing",
        "  C   1 required: 0 implemented, 0 todo, 1 missing",
        "  Q   1 required: 0 implemented, 0 todo, 1 missing",
        "Todo: AC-1.2, P-1",
        "Missing: S-1, C-1, Q-1",
        "",
        "3 errors:",
        "  S-1 has no test",
        "  C-1 has no test",
        "  Q-1 has no test",
      ].join("\n"),
    );
  });
});
