import * as assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { sourceLabel } from "../../src/core/attribution/labels";
import {
  activateLingr,
  closeAll,
  history,
  inWorkspace,
  open,
  setText,
  setTextAndSave,
  sleep,
  untilSnapshot,
} from "./workspace";

const texts = async (path: string) =>
  (await history(path)).map(({ text, source }) => ({ text, source }));

suite("FR-7 Attribution: sources", () => {
  suiteSetup(activateLingr);
  teardown(closeAll);

  test("AC-7.2: a change that arrived through editor edit events is labeled You or in-editor tool", async () => {
    const editor = await open("attribution/you.py");
    await setTextAndSave(editor, "one\n");

    await untilSnapshot("attribution/you.py", "one\n", "you");
    // The save's own disk write must not come back as an External snapshot.
    await sleep(1_000);

    assert.deepEqual(await texts("attribution/you.py"), [
      { text: "one\ntwo\n", source: "baseline" },
      { text: "one\n", source: "you" },
    ]);
    assert.equal(sourceLabel("you"), "You or in-editor tool");
  });

  test("AC-7.3: a change written to disk with no matching editor edit is labeled External (agent or tool)", async () => {
    await writeFile(inWorkspace("attribution/external.py"), "alpha\n");

    await untilSnapshot("attribution/external.py", "alpha\n", "external");

    assert.deepEqual(await texts("attribution/external.py"), [
      { text: "alpha\nbeta\n", source: "baseline" },
      { text: "alpha\n", source: "external" },
    ]);
    assert.equal(sourceLabel("external"), "External (agent or tool)");
  });

  test("AC-7.4: an external write over unsaved edits snapshots both versions, each labeled by source", async () => {
    const editor = await open("attribution/dirty.py");
    await setText(editor, "first\nsecond\nmine\n");

    await writeFile(inWorkspace("attribution/dirty.py"), "agent\n");
    await untilSnapshot("attribution/dirty.py", "agent\n", "external");

    assert.deepEqual(await texts("attribution/dirty.py"), [
      { text: "first\nsecond\n", source: "baseline" },
      { text: "first\nsecond\nmine\n", source: "you" },
      { text: "agent\n", source: "external" },
    ]);
  });
});
