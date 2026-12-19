import * as assert from "node:assert/strict";
import { createRequire } from "node:module";
import { join } from "node:path";
import * as vscode from "vscode";
import { recordTiming } from "../helpers/perf";

const EXTENSION_ID = "gsanole.lingr";
const RUNS = 20;
const BUDGET_MS = 300;

interface ExtensionModule {
  activate: (context: vscode.ExtensionContext) => unknown;
  deactivate?: () => unknown;
}

suite("P-7 Activation", () => {
  test("P-7: the extension activates in at most 300 ms (median of 20 cold loads)", async () => {
    const extension = vscode.extensions.getExtension(EXTENSION_ID);
    assert.ok(extension, `${EXTENSION_ID} is not installed in the test instance`);
    await extension.activate();
    assert.equal(extension.isActive, true);

    // Each run loads the bundle afresh, as VS Code does on startup, and activates it.
    const bundle = join(extension.extensionPath, "dist", "extension.js");
    const load = createRequire(__filename);
    const samples: number[] = [];
    // The extension activated above holds Lingr's command IDs, so each reload registers its
    // commands under IDs of its own: the same work, without "command already exists".
    const registerCommand = vscode.commands.registerCommand;
    let suffix = "";
    vscode.commands.registerCommand = (id, ...rest) => registerCommand(`${id}${suffix}`, ...rest);
    try {
      for (let run = 0; run < RUNS; run += 1) {
        suffix = `.p7-run-${String(run)}`;
        Reflect.deleteProperty(load.cache, load.resolve(bundle));
        const subscriptions: vscode.Disposable[] = [];
        const context = { subscriptions } as unknown as vscode.ExtensionContext;
        const start = performance.now();
        const loaded = load(bundle) as ExtensionModule;
        await loaded.activate(context);
        samples.push(performance.now() - start);
        for (const subscription of subscriptions) subscription.dispose();
        await loaded.deactivate?.();
      }
    } finally {
      vscode.commands.registerCommand = registerCommand;
    }

    const medianMs = await recordTiming("P-7", samples);
    assert.ok(
      medianMs <= BUDGET_MS,
      `median activation ${medianMs.toFixed(1)} ms exceeds the ${String(BUDGET_MS)} ms budget`,
    );
  });
});
