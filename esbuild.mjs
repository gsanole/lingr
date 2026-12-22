// Builds the extension bundle (dist/extension.js) and, with --tests, the VS Code
// integration tests (out/test/). Usage: node esbuild.mjs [--production] [--tests]
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import * as esbuild from "esbuild";

const production = process.argv.includes("--production");
const tests = process.argv.includes("--tests");

/**
 * Files that need a real VS Code: everything in test/integration/ and test/demo/ (the README's
 * recording), and any *.vscode.test.ts.
 */
async function integrationEntryPoints() {
  const files = await readdir("test", { recursive: true });
  return files
    .map((file) => join("test", file).split("\\").join("/"))
    .filter(
      (file) =>
        ((file.startsWith("test/integration/") || file.startsWith("test/demo/")) &&
          file.endsWith(".ts")) ||
        file.endsWith(".vscode.test.ts"),
    );
}

const shared = {
  bundle: true,
  platform: "node",
  format: "cjs",
  // VS Code 1.95, the oldest supported engine, runs extensions on Node 20.
  target: "node20",
  sourcemap: !production,
  logLevel: "warning",
};

if (tests) {
  await esbuild.build({
    ...shared,
    entryPoints: await integrationEntryPoints(),
    outbase: "test",
    outdir: "out/test",
    packages: "external",
    external: ["vscode"],
  });
} else {
  await esbuild.build({
    ...shared,
    entryPoints: ["src/vscode/extension.ts"],
    outfile: "dist/extension.js",
    external: ["vscode"],
    minify: production,
  });
}
