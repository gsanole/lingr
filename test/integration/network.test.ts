import * as assert from "node:assert/strict";
import https from "node:https";
import net from "node:net";
import { runInThisContext } from "node:vm";
import { networkTrap } from "./networkTrap";
import { activateLingr, open, setTextAndSave, untilIncoming } from "./workspace";

/** Runs `body` as if it were code of `file`: its stack frames name that file. */
function runAs(file: string, body: string, ...args: unknown[]): unknown {
  const fn = runInThisContext(`(function (args) { ${body} })`, { filename: file }) as (
    a: unknown[],
  ) => unknown;
  return fn(args);
}

suite("S-1 No network at runtime (T-5)", () => {
  test("S-1: network modules throw when Lingr's code calls them, and the run records it", () => {
    const trap = networkTrap();
    assert.ok(trap, "the test runner installed the network trap");
    const bundle = trap.lingr[0] ?? "";
    assert.match(bundle, /dist[\\/]extension\.js$/);
    const before = trap.calls.length;

    assert.throws(
      () => runAs(bundle, "return args[0].request('https://example.invalid/');", https),
      /S-1: Lingr may not use the network \(https\.request\)/,
    );
    assert.throws(
      () => runAs(bundle, "return args[0].connect(9, 'localhost');", net),
      /S-1: Lingr may not use the network \(net\.connect\)/,
    );
    assert.throws(
      () => runAs(bundle, "return globalThis.fetch('https://example.invalid/');"),
      /S-1: Lingr may not use the network \(globalThis\.fetch\)/,
    );
    // These calls were this test's own: take them off the record the run is judged by.
    assert.deepEqual(trap.calls.splice(before), [
      "https.request",
      "net.connect",
      "globalThis.fetch",
    ]);
  });

  test("S-1: while Lingr works on a file, its code makes no network call", async () => {
    const trap = networkTrap();
    assert.ok(trap);
    const lingr = await activateLingr();
    const editor = await open("palette/colors.py");
    await setTextAndSave(editor, "c1\nnet\nc2\n");
    await untilIncoming(lingr, editor.document.uri, [1]);
    assert.deepEqual(trap.calls, []);
  });
});
