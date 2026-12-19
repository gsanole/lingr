// Launches VS Code with the extension under development and runs the Mocha suite in
// out/test/integration/index.js. VSCODE_VERSION selects the VS Code build (default: stable).
// VS Code opens a fresh fixture git repository (WORKSPACE_FILES), deleted after the run.
import { resolve } from "node:path";
import { runTests } from "@vscode/test-electron";
import { fixture } from "../helpers/fixture";
import { WORKSPACE_FILES } from "./workspace-files";

async function main(): Promise<void> {
  const extensionDevelopmentPath = resolve(__dirname, "../../..");
  const extensionTestsPath = resolve(__dirname, "index.js");
  const extensionTestsEnv: Record<string, string> = {};
  if (process.env.LINGR_PERF_LOG) extensionTestsEnv.LINGR_PERF_LOG = process.env.LINGR_PERF_LOG;
  let builder = fixture();
  for (const [path, content] of Object.entries(WORKSPACE_FILES)) {
    builder = builder.commit(path, content);
  }
  const workspace = await builder.build();
  try {
    await runTests({
      version: process.env.VSCODE_VERSION ?? "stable",
      extensionDevelopmentPath,
      extensionTestsPath,
      extensionTestsEnv,
      launchArgs: [workspace.dir, "--disable-extensions", "--disable-workspace-trust"],
    });
  } finally {
    await workspace.cleanup();
  }
}

main().catch((error: unknown) => {
  console.error("Integration tests failed:", error);
  process.exit(1);
});
