import * as assert from "node:assert/strict";
import { createRequire } from "node:module";
import { join } from "node:path";
import { promisify } from "node:util";
import * as vscode from "vscode";
import type { RefreshEvent } from "../../src/vscode/surface";
import {
  activateLingr,
  closeAll,
  history,
  lenses,
  open,
  sleep,
  until,
  untilSnapshot,
} from "../integration/workspace";
import { recordTiming } from "../helpers/perf";

type Spawner = "execFile" | "spawn" | "exec" | "fork";
const SPAWNERS: readonly Spawner[] = ["execFile", "spawn", "exec", "fork"];

/**
 * Counts processes started from Lingr's bundle while `body` runs. Lingr reads execFile from
 * the child_process module each time it runs git, so wrapping the module's functions sees
 * every call; the caller's stack tells Lingr's calls from VS Code's own.
 */
async function countLingrSpawns(body: () => Promise<void>): Promise<number> {
  const childProcess = createRequire(__filename)("node:child_process") as Record<
    Spawner,
    (...args: unknown[]) => unknown
  >;
  const bundle = join("dist", "extension.js");
  const originals = SPAWNERS.map((name) => [name, childProcess[name]] as const);
  let count = 0;
  type Fn = (...args: unknown[]) => unknown;
  const counted =
    (original: Fn): Fn =>
    (...args) => {
      if (new Error().stack?.includes(bundle)) count += 1;
      return original(...args);
    };
  for (const [name, original] of originals) {
    // promisify(execFile) uses execFile's own promise form: keep it, and count it too.
    const custom: unknown = Reflect.get(original, promisify.custom);
    const extra = typeof custom === "function" ? { [promisify.custom]: counted(custom as Fn) } : {};
    childProcess[name] = Object.assign(counted(original), extra);
  }
  try {
    await body();
  } finally {
    for (const [name, original] of originals) childProcess[name] = original;
  }
  return count;
}

suite("P-1, P-2 Editor path", () => {
  suiteSetup(activateLingr);
  teardown(closeAll);

  test("P-1: typing spawns no process and does no git or snapshot work", async () => {
    const editor = await open("typing/typing.py");
    // Earlier tests' saves may still be checked against their disk writes: wait until Lingr
    // has started no process for a whole second, so only typing is measured.
    await until(async () => (await countLingrSpawns(() => sleep(1_000))) === 0, 30_000);
    const before = await history("typing/typing.py");

    const spawnsWhileTyping = await countLingrSpawns(async () => {
      for (const char of "def typed_here():\n    return 42\n") {
        await vscode.commands.executeCommand("type", { text: char });
      }
      // Longer than the 300 ms batch, so any work typing had started would have run.
      await sleep(1_000);
    });

    assert.equal(spawnsWhileTyping, 0);
    assert.deepEqual(await history("typing/typing.py"), before);

    // The same counter sees the git work a save does, so zero above is not a blind spot.
    const spawnsOnSave = await countLingrSpawns(async () => {
      assert.ok(await editor.document.save());
      await untilSnapshot("typing/typing.py", editor.document.getText(), "you");
    });
    assert.ok(spawnsOnSave > 0, "a save runs git through the counted functions");
  });

  test("P-2: highlights and CodeLens update within 200 ms of a save for files under 5,000 lines", async () => {
    const lingr = await activateLingr();
    const editor = await open("perf/large.py");
    const uri = editor.document.uri;
    assert.equal(editor.document.lineCount, 5_001, "5,000 lines and the empty one after the last");
    const timings: number[] = [];

    for (let run = 0; run < 20; run++) {
      // Each run changes one line and deletes another, so both highlights and lenses change.
      const changed = 100 + run * 200;
      await editor.edit((edit) => {
        edit.replace(editor.document.lineAt(changed).range, `changed_${String(run)} = True`);
        edit.delete(editor.document.lineAt(changed + 50).rangeIncludingLineBreak);
      });
      const refreshed = new Promise<void>((done) => {
        const listener = lingr.onDidRefresh((event: RefreshEvent) => {
          if (event.uri !== uri.toString() || event.reason !== "save") return;
          listener.dispose();
          done();
        });
      });
      const started = performance.now();
      assert.ok(await editor.document.save());
      await refreshed;
      timings.push(performance.now() - started);
      assert.ok(lingr.decorated(uri)?.includes(changed), "the changed line is highlighted");
    }

    const lensCount = (await lenses(uri)).length;
    assert.ok(lensCount >= 20, `a lens marks each removal (${String(lensCount)})`);
    const middle = await recordTiming("P-2", timings);
    assert.ok(middle <= 200, `median save-to-update time ${middle.toFixed(1)} ms is over 200 ms`);
  });
});
