import { readFile } from "node:fs/promises";
import { describe, expect, test } from "vitest";

describe("S-8 Dependency scan", () => {
  test("S-8: CI fails on a high or critical dependency vulnerability", async () => {
    const ci = await readFile(".github/workflows/ci.yml", "utf8");
    // The checks job runs on every push and pull request, and the audit step may not fail
    // softly: no continue-on-error, no `|| true`.
    expect(ci).toMatch(/^on:\n {2}push:\n {2}pull_request:/m);
    const audit = /- name: Dependency scan \(S-8\)\n {8}run: (.+)\n/.exec(ci);
    expect(audit?.[1]).toBe("npm audit --audit-level=high");
    expect(ci).not.toMatch(/continue-on-error/);
  });
});
