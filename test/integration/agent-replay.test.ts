// T-7 agent replay: an agent's bursts of disk writes, to several files at once and to files
// never opened in the editor, are recorded as External, batched per file, without editor lag.
import * as assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { median } from "../helpers/perf";
import {
  activateLingr,
  closeAll,
  history,
  inWorkspace,
  open,
  setText,
  sleep,
  until,
  untilSnapshot,
  untilWatcherLive,
} from "./workspace";

/** Writes each text in turn to the file, `gapMs` apart, as an agent streaming edits does. */
async function burst(path: string, texts: readonly string[], gapMs: number): Promise<void> {
  for (const text of texts) {
    await writeFile(inWorkspace(path), text);
    await sleep(gapMs);
  }
}

suite("T-7 Agent replay", () => {
  suiteSetup(async () => {
    await activateLingr();
    await untilWatcherLive();
  });
  teardown(closeAll);

  test("T-7: a burst of writes to a file never opened is one External snapshot, after 300 ms of quiet", async () => {
    const texts = Array.from({ length: 10 }, (_, i) => `start\nstep ${String(i)}\n`);
    await burst("replay/burst.py", texts, 30);

    await untilSnapshot("replay/burst.py", texts.at(-1) ?? "", "external");
    await sleep(1_000);

    assert.deepEqual(
      (await history("replay/burst.py")).map(({ text, source }) => ({ text, source })),
      [
        { text: "start\n", source: "baseline" },
        { text: texts.at(-1), source: "external" },
      ],
    );
  });

  test("T-7: new files an agent writes at the same time each get an External snapshot", async () => {
    const paths = Array.from({ length: 5 }, (_, i) => `replay/new/file-${String(i)}.py`);
    await mkdir(inWorkspace("replay/new"), { recursive: true });

    await Promise.all(paths.map((path) => writeFile(inWorkspace(path), `generated ${path}\n`)));

    for (const path of paths) {
      await untilSnapshot(path, `generated ${path}\n`, "external");
      assert.equal((await history(path)).length, 1, `${path} has one snapshot`);
    }
  });

  test("T-7: the editor stays responsive while an agent writes", async () => {
    const editor = await open("replay/editor.py");
    const agent = Promise.all(
      [0, 1, 2].map((n) =>
        burst(
          "replay/burst.py",
          Array.from({ length: 15 }, (_, i) => `agent ${String(n)} write ${String(i)}\n`),
          20,
        ),
      ),
    );

    const samples: number[] = [];
    for (let i = 0; i < 20; i++) {
      const start = performance.now();
      await setText(editor, `editor\nedit ${String(i)}\n`);
      samples.push(performance.now() - start);
    }
    await agent;
    await until(async () => (await history("replay/burst.py")).at(-1)?.source === "external");

    assert.ok(median(samples) <= 50, `median edit took ${median(samples).toFixed(1)} ms`);
  });
});
