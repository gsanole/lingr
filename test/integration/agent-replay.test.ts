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

/**
 * Writes each text in turn to the file, `gapMs` apart, as an agent streaming edits does.
 * Resolves with the longest time that actually passed between two writes: the tests run in
 * the extension host, so a busy host (as at startup) can stretch the gaps.
 */
async function burst(path: string, texts: readonly string[], gapMs: number): Promise<number> {
  let longest = 0;
  let last: number | undefined;
  for (const text of texts) {
    const now = performance.now();
    if (last !== undefined) longest = Math.max(longest, now - last);
    last = now;
    await writeFile(inWorkspace(path), text);
    await sleep(gapMs);
  }
  return longest;
}

/** Below the 300 ms of quiet that ends a batch (D-5), with room for timer jitter. */
const BURST_GAP_LIMIT_MS = 200;

suite("T-7 Agent replay", () => {
  suiteSetup(async () => {
    await activateLingr();
    await untilWatcherLive();
  });
  teardown(closeAll);

  test("T-7: a burst of writes to a file never opened is one External snapshot, after 300 ms of quiet", async () => {
    const path = "replay/burst.py";
    const gaps: number[] = [];
    // A burst whose writes the host spread more than 200 ms apart is not a burst: it is
    // written again, up to three times. The first full burst must give exactly one snapshot.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const before = (await history(path)).length;
      const texts = Array.from(
        { length: 10 },
        (_, i) => `start\nattempt ${String(attempt)} step ${String(i)}\n`,
      );
      const longest = await burst(path, texts, 30);
      gaps.push(Math.round(longest));
      await untilSnapshot(path, texts.at(-1) ?? "", "external");
      await sleep(1_000);
      if (longest >= BURST_GAP_LIMIT_MS) continue;

      const recorded = (await history(path)).map(({ text, source }) => ({ text, source }));
      // The file's first snapshot is its HEAD version (D-5), stored with the burst's.
      const baseline = before === 0 ? [{ text: "start\n", source: "baseline" }] : [];
      assert.deepEqual(recorded.slice(before), [
        ...baseline,
        { text: texts.at(-1), source: "external" },
      ]);
      return;
    }
    assert.fail(
      `no burst kept its writes under ${String(BURST_GAP_LIMIT_MS)} ms apart: ${gaps.join(", ")} ms`,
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
