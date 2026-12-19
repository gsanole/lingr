// Mocha entry point, loaded by VS Code inside the extension host. Runs every compiled
// integration test under out/test/ (test/integration/** and *.vscode.test.ts).
import { readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { installNetworkTrap } from "./networkTrap";

export async function run(): Promise<void> {
  // T-5, S-1: network modules throw for Lingr's code (its bundle, or its sources when stack
  // traces are source-mapped) for the whole run.
  const root = resolve(__dirname, "../../..");
  const trap = installNetworkTrap([join(root, "dist", "extension.js"), join(root, "src", "")]);
  const { default: Mocha } = await import("mocha");
  // LINGR_TEST_GREP runs only the tests whose names match, for local debugging.
  const grep = process.env.LINGR_TEST_GREP;
  const mocha = new Mocha({
    ui: "tdd",
    color: true,
    timeout: 60_000,
    ...(grep === undefined ? {} : { grep }),
  });
  const testRoot = resolve(__dirname, "..");
  const files = (await readdir(testRoot, { recursive: true }))
    .filter((file) => file.endsWith(".test.js"))
    .sort();
  for (const file of files) mocha.addFile(join(testRoot, file));
  await mocha.loadFilesAsync();
  const failures = await new Promise<number>((done) => mocha.run(done));
  if (failures > 0) throw new Error(`${String(failures)} integration test(s) failed`);
  if (trap.calls.length > 0) {
    throw new Error(`S-1: Lingr used the network: ${trap.calls.join(", ")}`);
  }
}
