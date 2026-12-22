// Inside VS Code: loads the scenario named by LINGR_SCENARIO, runs it, and writes what it
// returned (or the error it threw) to LINGR_RESULT. See explore.ts.
import { writeFile } from "node:fs/promises";
import { createRequire } from "node:module";

interface Scenario {
  run(): Promise<unknown>;
}

export async function run(): Promise<void> {
  const scenario = process.env.LINGR_SCENARIO ?? "";
  const result = process.env.LINGR_RESULT ?? "";
  let outcome: { ok: boolean; value?: unknown; error?: string };
  try {
    // The scenario is built separately; its path is only known at run time.
    const loaded = createRequire(__filename)(scenario) as Scenario;
    outcome = { ok: true, value: await loaded.run() };
  } catch (error) {
    outcome = {
      ok: false,
      error: error instanceof Error ? (error.stack ?? error.message) : String(error),
    };
  }
  await writeFile(result, JSON.stringify(outcome, null, 2));
}
