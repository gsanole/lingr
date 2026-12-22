// Runs one exploratory scenario in its own VS Code, for agent testing of a release.
//
//   npm run build && npm run build:test
//   xvfb-run -a node out/test/demo/explore.js <scenario.js> <workspace folder> [result.json]
//
// The scenario is a test/demo/**/*.ts file built to out/test/demo/, exporting
// `run(): Promise<unknown>`; it runs inside VS Code with Lingr loaded from this checkout.
// Whatever it returns, or the error it throws, is written to the result file as JSON
// (default: <workspace>/../result.json). Each run gets its own user data and extension
// folders, so several runs can share a machine.
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { runTests } from "@vscode/test-electron";

const SETTINGS = {
  "workbench.startupEditor": "none",
  "workbench.tips.enabled": false,
  "extensions.ignoreRecommendations": true,
  "scm.diffDecorations": "none",
  "telemetry.telemetryLevel": "off",
  "update.mode": "none",
  "chat.disableAIFeatures": true,
};

async function main(): Promise<void> {
  const [scenarioArg, workspaceArg, resultArg] = process.argv.slice(2);
  if (scenarioArg === undefined || workspaceArg === undefined) {
    throw new Error("usage: explore.js <scenario.js> <workspace folder> [result.json]");
  }
  const scenario = resolve(scenarioArg);
  const workspace = resolve(workspaceArg);
  const result = resolve(resultArg ?? join(dirname(workspace), "result.json"));
  const root = resolve(__dirname, "../../..");
  const work = await mkdtemp(join(tmpdir(), "lingr-explore-"));
  const userData = join(work, "user-data");
  await mkdir(join(userData, "User"), { recursive: true });
  await writeFile(join(userData, "User", "settings.json"), JSON.stringify(SETTINGS, null, 2));
  await rm(result, { force: true });
  try {
    await runTests({
      version: process.env.VSCODE_VERSION ?? "stable",
      extensionDevelopmentPath: root,
      extensionTestsPath: resolve(__dirname, "explore-runner.js"),
      extensionTestsEnv: { LINGR_SCENARIO: scenario, LINGR_RESULT: result },
      launchArgs: [
        workspace,
        `--extensions-dir=${join(work, "extensions")}`,
        `--user-data-dir=${userData}`,
        "--disable-workspace-trust",
      ],
    });
  } finally {
    await rm(work, { recursive: true, force: true });
  }
  console.log(await readFile(result, "utf8"));
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
