import * as assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import * as vscode from "vscode";
import { PALETTES } from "../../src/core/palette";
import type { LingrApi } from "../../src/vscode/extension";
import type { RefreshEvent } from "../../src/vscode/surface";
import { timeline, traceProcesses } from "./gitTrace";
import {
  activateLingr,
  closeAll,
  commit,
  inWorkspace,
  open,
  setText,
  setTextAndSave,
  sleep,
  untilIncoming,
} from "./workspace";

suite("FR-1 Incoming lines", () => {
  let lingr: LingrApi;
  suiteSetup(async () => {
    lingr = await activateLingr();
  });
  teardown(closeAll);

  test("AC-1.1: a line added since HEAD shows the incoming highlight (gutter bar and tint)", async () => {
    const editor = await open("incoming/added.py");
    await setTextAndSave(editor, "a\nb\nc\n");

    await untilIncoming(lingr, editor.document.uri, [1]);

    const style = lingr.incomingStyle();
    assert.ok(style.palette === "light" || style.palette === "dark");
    assert.equal(style.bar, PALETTES[style.palette].incoming);
    assert.equal(style.tint, `${PALETTES[style.palette].incoming}14`);
  });

  test("AC-1.2: committing an incoming line removes its highlight within budget", async () => {
    const editor = await open("incoming/commit.py");
    await setTextAndSave(editor, "a\nb\nc\n");
    await untilIncoming(lingr, editor.document.uri, [1]);
    const refreshes: (RefreshEvent & { end: number })[] = [];
    const listener = lingr.onDidRefresh((event) => {
      if (event.uri === editor.document.uri.toString()) {
        refreshes.push({ ...event, end: performance.now() });
      }
    });
    const trace = traceProcesses();

    try {
      await commit(["incoming/commit.py"], "Add b");
      await untilIncoming(lingr, editor.document.uri, []);
    } finally {
      listener.dispose();
      trace.stop();
    }

    const last = refreshes.at(-1);
    assert.ok(last, "the commit made Lingr work the file out again");
    // The processes running while Lingr worked the file out, logged for the timing trend.
    const processes = timeline(trace.processes, last.end - last.ms, last.end);
    console.log(`AC-1.2 timing: ${last.ms.toFixed(1)} ms; ${processes}`);
    assert.ok(
      last.ms <= 200,
      `updating after the commit took ${last.ms.toFixed(1)} ms; processes: ${processes}`,
    );
  });

  test("AC-1.2: a commit made while the file is in a background tab shows when it comes back", async () => {
    const editor = await open("incoming/background.py");
    await setTextAndSave(editor, "a\nb\nc\n");
    await untilIncoming(lingr, editor.document.uri, [1]);
    await open("incoming/front.py");

    await commit(["incoming/background.py"], "Add b in the background");
    await sleep(500);
    await open("incoming/background.py");

    await untilIncoming(lingr, editor.document.uri, []);
  });

  test("AC-1.1, AC-2.1: discarding unsaved edits clears what Lingr showed for them", async () => {
    const editor = await open("incoming/revert.py");
    await setText(editor, "a\nnew\n");
    // Coming back to the file works out its unsaved text.
    await open("incoming/front.py");
    await open("incoming/revert.py");
    await untilIncoming(lingr, editor.document.uri, [1]);

    await vscode.commands.executeCommand("workbench.action.files.revert");

    await untilIncoming(lingr, editor.document.uri, []);
    assert.deepEqual(lingr.shown(editor.document.uri)?.marks, []);
  });

  test("AC-1.3: every line of an untracked new file shows as incoming", async () => {
    await writeFile(inWorkspace("incoming/new.py"), "x\ny\nz\n");

    const editor = await open("incoming/new.py");

    await untilIncoming(lingr, editor.document.uri, [0, 1, 2]);
  });

  test("AC-1.3: a file git ignores shows nothing as incoming", async () => {
    await writeFile(inWorkspace(".git/info/exclude"), "*.log\n");
    await writeFile(inWorkspace("incoming/build.log"), "built\n");

    const editor = await open("incoming/build.log");

    // Painted with no lines: Lingr worked the file out and found nothing incoming.
    await untilIncoming(lingr, editor.document.uri, []);
  });
});
