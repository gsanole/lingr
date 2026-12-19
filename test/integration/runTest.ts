// Launches VS Code with the extension under development and runs the Mocha suite in
// out/test/integration/index.js. VSCODE_VERSION selects the VS Code build (default: stable).
// VS Code opens a multi-root workspace, deleted after the run: first a fresh fixture git
// repository (WORKSPACE_FILES), then a folder outside git (AC-13.1) and a second repository
// that the tests break and mend (AC-13.4).
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { runTests } from "@vscode/test-electron";
import { fixture } from "../helpers/fixture";
import { BROKEN_FILES, PLAIN_FILES, WORKSPACE_FILES } from "./workspace-files";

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
  let brokenBuilder = fixture();
  for (const [path, content] of Object.entries(BROKEN_FILES)) {
    brokenBuilder = brokenBuilder.commit(path, content);
  }
  const broken = await brokenBuilder.build();
  const plain = await mkdtemp(join(tmpdir(), "lingr-plain-"));
  for (const [path, content] of Object.entries(PLAIN_FILES)) {
    await mkdir(dirname(join(plain, path)), { recursive: true });
    await writeFile(join(plain, path), content);
  }
  const holder = await mkdtemp(join(tmpdir(), "lingr-workspace-"));
  const workspaceFile = join(holder, "lingr.code-workspace");
  await writeFile(
    workspaceFile,
    JSON.stringify({
      folders: [
        { name: "repo", path: workspace.dir },
        { name: "plain", path: plain },
        { name: "broken", path: broken.dir },
      ],
    }),
  );
  try {
    await runTests({
      version: process.env.VSCODE_VERSION ?? "stable",
      extensionDevelopmentPath,
      extensionTestsPath,
      extensionTestsEnv,
      launchArgs: [workspaceFile, "--disable-extensions", "--disable-workspace-trust"],
    });
  } finally {
    await workspace.cleanup();
    await broken.cleanup();
    await rm(plain, { recursive: true, force: true });
    await rm(holder, { recursive: true, force: true });
  }
}

main().catch((error: unknown) => {
  console.error("Integration tests failed:", error);
  process.exit(1);
});
