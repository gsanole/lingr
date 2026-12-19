import { readFile } from "node:fs/promises";
import { describe, expect, test } from "vitest";

/** A text file with its line endings as LF, as Windows checkouts may turn them into CRLF. */
const readText = async (path: string): Promise<string> =>
  (await readFile(path, "utf8")).replaceAll("\r\n", "\n");

describe("S-8 Dependency scan", () => {
  test("S-8: CI fails on a high or critical dependency vulnerability", async () => {
    const ci = await readText(".github/workflows/ci.yml");
    // The checks job runs on every push and pull request, and the audit step may not fail
    // softly: no continue-on-error, no `|| true`.
    expect(ci).toMatch(/^on:\n {2}push:\n {2}pull_request:/m);
    const audit = /- name: Dependency scan \(S-8\)\n {8}run: (.+)\n/.exec(ci);
    expect(audit?.[1]).toBe("npm audit --audit-level=high");
    expect(ci).not.toMatch(/continue-on-error/);
  });
});
