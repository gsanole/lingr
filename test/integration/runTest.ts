// Launches VS Code with the extension under development and runs the Mocha suite in
// out/test/integration/index.js. VSCODE_VERSION selects the VS Code build (default: stable).
// VS Code opens a new, empty workspace folder, deleted after the run.
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runTests } from "@vscode/test-electron";

async function main(): Promise<void> {
  const extensionDevelopmentPath = resolve(__dirname, "../../..");
  const extensionTestsPath = resolve(__dirname, "index.js");
  const extensionTestsEnv: Record<string, string> = {};
  if (process.env.LINGR_PERF_LOG) extensionTestsEnv.LINGR_PERF_LOG = process.env.LINGR_PERF_LOG;
  const workspace = await realpath(await mkdtemp(join(tmpdir(), "lingr-workspace-")));
  try {
    await runTests({
      version: process.env.VSCODE_VERSION ?? "stable",
      extensionDevelopmentPath,
      extensionTestsPath,
      extensionTestsEnv,
      launchArgs: [workspace, "--disable-extensions", "--disable-workspace-trust"],
    });
  } finally {
    await rm(workspace, { recursive: true, force: true, maxRetries: 5 });
  }
}

main().catch((error: unknown) => {
  console.error("Integration tests failed:", error);
  process.exit(1);
});
