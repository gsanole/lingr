// Mocha entry point, loaded by VS Code inside the extension host. Runs every compiled
// integration test under out/test/ (test/integration/** and *.vscode.test.ts).
import { readdir } from "node:fs/promises";
import { join, resolve } from "node:path";

export async function run(): Promise<void> {
  const { default: Mocha } = await import("mocha");
  const mocha = new Mocha({ ui: "tdd", color: true, timeout: 60_000 });
  const testRoot = resolve(__dirname, "..");
  const files = (await readdir(testRoot, { recursive: true }))
    .filter((file) => file.endsWith(".test.js"))
    .sort();
  for (const file of files) mocha.addFile(join(testRoot, file));
  await mocha.loadFilesAsync();
  const failures = await new Promise<number>((done) => mocha.run(done));
  if (failures > 0) throw new Error(`${String(failures)} integration test(s) failed`);
}
