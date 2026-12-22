import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { Workspace } from "../../../src/core/eligibility";
import { gitRunner } from "../../../src/core/git/runner";
import {
  BATCH_MS,
  Recorder,
  type RecorderOptions,
  SAVE_WAIT_MS,
} from "../../../src/core/snapshots/recorder";
import { SnapshotStore } from "../../../src/core/snapshots/store";
import { fixture, type FixtureRepo } from "../../helpers/fixture";

let repo: FixtureRepo;
let store: SnapshotStore;
let workspace: Workspace;
let clock: number;

/** A scheduler the test fires by hand, recording every delay asked for. */
function manualScheduler() {
  const pending = new Set<() => void>();
  const delays: number[] = [];
  const schedule = (action: () => void, ms: number): (() => void) => {
    delays.push(ms);
    pending.add(action);
    return () => pending.delete(action);
  };
  const fire = (): void => {
    const actions = [...pending];
    pending.clear();
    for (const action of actions) action();
  };
  return { schedule, fire, pending, delays };
}

beforeEach(async () => {
  repo = await fixture()
    .commit("a.py", "a\nb\nc\n")
    .commit(".gitignore", "*.log\n")
    .write("notes.md", "notes\n")
    .build();
  store = new SnapshotStore(repo.dir);
  workspace = {
    root: repo.dir,
    repository: { kind: "git", git: gitRunner({ gitPath: "git", cwd: repo.dir }) },
    exclude: [],
  };
  clock = 1_000;
});

afterEach(async () => {
  await repo.cleanup();
});

function recorder(extra: Partial<RecorderOptions> = {}) {
  const scheduler = manualScheduler();
  const errors: unknown[] = [];
  const instance = new Recorder({
    store,
    workspace,
    baseline: () => Promise.resolve(undefined),
    now: () => clock,
    schedule: scheduler.schedule,
    report: (error) => errors.push(error),
    ...extra,
  });
  return { recorder: instance, scheduler, errors };
}

const file = (path: string): string => join(repo.dir, path);
const sources = async (path: string) =>
  (await store.history(path)).map(({ text, source }) => ({ text, source }));

describe("D-5 Recording saves and disk changes", () => {
  test("AC-7.2: a save made in the editor is snapshotted as You or in-editor tool", async () => {
    const { recorder: r } = recorder();
    await writeFile(file("a.py"), "a\nc\n");

    void r.saved(file("a.py"));
    await r.idle();

    expect(await sources("a.py")).toEqual([{ text: "a\nc\n", source: "you" }]);
  });

  test("AC-7.3: a disk change with no matching editor save is snapshotted as External", async () => {
    const { recorder: r, scheduler } = recorder();
    await writeFile(file("a.py"), "a\n");

    r.changed(file("a.py"));
    expect(await sources("a.py")).toEqual([]);
    scheduler.fire();
    await r.idle();

    expect(await sources("a.py")).toEqual([{ text: "a\n", source: "external" }]);
  });

  test("AC-3.1: a file git rewrites to the text of a HEAD that moved is a new baseline, not External", async () => {
    const heads: Record<string, string> = { main: "a\nb\nc\n", feature: "a\nfeature\n" };
    let head = "main";
    const { recorder: r, scheduler } = recorder({
      head: () => Promise.resolve(head),
      baseline: () => Promise.resolve(heads[head]),
    });
    const external = async (text: string): Promise<void> => {
      await writeFile(file("a.py"), text);
      r.changed(file("a.py"));
      scheduler.fire();
      await r.idle();
    };

    await external("a\nb\nc\nagent\n");
    // git checkout feature: the file now holds the new HEAD's text.
    head = "feature";
    await external("a\nfeature\n");
    // The agent restores HEAD's text itself, with HEAD unchanged: that is still External.
    await external("a\nfeature\nmore\n");
    await external("a\nfeature\n");

    expect(await sources("a.py")).toEqual([
      { text: "a\nb\nc\n", source: "baseline" },
      { text: "a\nb\nc\nagent\n", source: "external" },
      { text: "a\nfeature\n", source: "baseline" },
      { text: "a\nfeature\nmore\n", source: "external" },
      { text: "a\nfeature\n", source: "external" },
    ]);
  });

  test("AC-3.1: a checkout is compared with the text of the HEAD it moved to, not an older one", async () => {
    const heads: Record<string, string> = { main: "a\nb\nc\n", feature: "a\nfeature\n" };
    let head = "main";
    const { recorder: r, scheduler } = recorder({
      head: () => Promise.resolve(head),
      // Asked for no HEAD in particular, the editor may still answer for the one before.
      baseline: (_path, at) => Promise.resolve(heads[at ?? "main"]),
    });
    for (const [text, now] of [
      ["a\nb\nc\nagent\n", "main"],
      ["a\nfeature\n", "feature"],
    ]) {
      head = now ?? head;
      await writeFile(file("a.py"), text ?? "");
      r.changed(file("a.py"));
      scheduler.fire();
      await r.idle();
    }

    expect((await sources("a.py")).map((s) => s.source)).toEqual([
      "baseline",
      "external",
      "baseline",
    ]);
  });

  test("AC-3.1: without a HEAD, a disk change that matches nothing in git stays External", async () => {
    const { recorder: r, scheduler } = recorder({ head: () => Promise.resolve(undefined) });
    await writeFile(file("a.py"), "a\n");
    r.changed(file("a.py"));
    scheduler.fire();
    await r.idle();

    expect(await sources("a.py")).toEqual([{ text: "a\n", source: "external" }]);
  });

  test("T-7: external writes to one file are batched until it is quiet for 300 ms", async () => {
    const { recorder: r, scheduler } = recorder();
    for (const text of ["one\n", "two\n", "three\n"]) {
      await writeFile(file("a.py"), text);
      r.changed(file("a.py"));
    }

    expect(scheduler.delays).toEqual([BATCH_MS, BATCH_MS, BATCH_MS]);
    expect(scheduler.pending.size).toBe(1);
    scheduler.fire();
    await r.idle();

    expect(BATCH_MS).toBe(300);
    expect(await sources("a.py")).toEqual([{ text: "three\n", source: "external" }]);
  });

  test("T-7: a write the watcher has not reported yet keeps the batch open until the file is quiet for 300 ms", async () => {
    let modified = 0;
    const { recorder: r, scheduler } = recorder({ modified: () => Promise.resolve(modified) });
    await writeFile(file("a.py"), "one\n");
    modified = clock;
    r.changed(file("a.py"));

    // The watcher is slow: when the batch is due, a later write it has not reported is 100 ms old.
    clock += BATCH_MS;
    await writeFile(file("a.py"), "two\n");
    modified = clock - 100;
    scheduler.fire();
    await r.idle();
    expect(await sources("a.py")).toEqual([]);
    expect(scheduler.delays).toEqual([BATCH_MS, BATCH_MS - 100]);

    clock += BATCH_MS - 100;
    scheduler.fire();
    await r.idle();
    expect(await sources("a.py")).toEqual([{ text: "two\n", source: "external" }]);
  });

  test("T-7: a late watcher event does not hold back a batch already waiting for its file to be quiet", async () => {
    // An agent writing every 350 ms: the watcher reports each write about 120 ms late. Were
    // each late report to restart the batch, nothing would be recorded until the agent stops.
    let modified = 0;
    const { recorder: r, scheduler } = recorder({ modified: () => Promise.resolve(modified) });
    await writeFile(file("a.py"), "one\n");
    modified = clock - 120;
    r.changed(file("a.py"));
    clock += BATCH_MS;
    await writeFile(file("a.py"), "two\n");
    modified = clock - 70;
    scheduler.fire();
    await r.idle();

    // The report of the write of "two" arrives while the batch waits for 230 ms of quiet.
    clock += 50;
    r.changed(file("a.py"));
    expect(scheduler.delays).toEqual([BATCH_MS, BATCH_MS - 70]);
    clock += 180;
    scheduler.fire();
    await r.idle();

    expect(await sources("a.py")).toEqual([{ text: "two\n", source: "external" }]);
  });

  test("T-7: a write made while a batch waits for quiet is still caught by its modified time", async () => {
    let modified = 0;
    const { recorder: r, scheduler } = recorder({ modified: () => Promise.resolve(modified) });
    await writeFile(file("a.py"), "one\n");
    modified = clock - 120;
    r.changed(file("a.py"));
    clock += BATCH_MS;
    await writeFile(file("a.py"), "two\n");
    modified = clock - 70;
    scheduler.fire();
    await r.idle();

    // A third write lands just before the batch is due again; its report comes later.
    clock += 200;
    await writeFile(file("a.py"), "three\n");
    modified = clock;
    r.changed(file("a.py"));
    clock += 30;
    scheduler.fire();
    await r.idle();
    expect(await sources("a.py")).toEqual([]);

    clock += BATCH_MS;
    scheduler.fire();
    await r.idle();
    expect(await sources("a.py")).toEqual([{ text: "three\n", source: "external" }]);
  });

  test("T-7: a file whose modified time is unknown or ahead of the clock is recorded when its batch is due", async () => {
    for (const modified of [undefined, clock + 10_000]) {
      const { recorder: r, scheduler } = recorder({ modified: () => Promise.resolve(modified) });
      await writeFile(file("a.py"), `at ${String(modified)}\n`);
      r.changed(file("a.py"));
      scheduler.fire();
      await r.idle();
      expect(scheduler.delays).toEqual([BATCH_MS]);
      expect((await sources("a.py")).at(-1)).toEqual({
        text: `at ${String(modified)}\n`,
        source: "external",
      });
    }
  });

  test("T-7: each file has its own batch", async () => {
    const { recorder: r, scheduler } = recorder();
    await writeFile(file("a.py"), "new a\n");
    await writeFile(file("notes.md"), "new notes\n");

    r.changed(file("a.py"));
    r.changed(file("notes.md"));
    expect(scheduler.pending.size).toBe(2);
    scheduler.fire();
    await r.idle();

    expect(await sources("a.py")).toEqual([{ text: "new a\n", source: "external" }]);
    expect(await sources("notes.md")).toEqual([{ text: "new notes\n", source: "external" }]);
  });

  test("AC-7.3: each External snapshot is announced once written, so open editors can update", async () => {
    const announced: string[] = [];
    const storedWhenAnnounced: Promise<unknown>[] = [];
    const { recorder: r, scheduler } = recorder({
      recorded: (path) => {
        announced.push(path);
        storedWhenAnnounced.push(sources("a.py"));
      },
    });
    await writeFile(file("a.py"), "agent\n");
    r.changed(file("a.py"));
    scheduler.fire();
    await r.idle();
    await writeFile(file("secret.log"), "ignored\n");
    r.changed(file("secret.log"));
    scheduler.fire();
    await r.idle();

    expect(announced).toEqual([file("a.py")]);
    expect(await Promise.all(storedWhenAnnounced)).toEqual([
      [{ text: "agent\n", source: "external" }],
    ]);
  });

  test("AC-13.3: a disk change too long, large or binary to snapshot is still announced, so open editors can update", async () => {
    const announced: string[] = [];
    const { recorder: r, scheduler } = recorder({ recorded: (path) => announced.push(path) });
    for (const text of ["x\n".repeat(10_001), "y".repeat(1_000_001), "bin\u0000ary\n"]) {
      await writeFile(file("a.py"), text);
      r.changed(file("a.py"));
      scheduler.fire();
      await r.idle();
    }

    expect(announced).toEqual([file("a.py"), file("a.py"), file("a.py")]);
    expect(await sources("a.py")).toEqual([]);
  });

  test("AC-7.2: a save resolves once its snapshot is written", async () => {
    const announced: string[] = [];
    const { recorder: r } = recorder({ recorded: (path) => announced.push(path) });
    await writeFile(file("a.py"), "mine\n");

    await r.saved(file("a.py"));

    expect(await sources("a.py")).toEqual([{ text: "mine\n", source: "you" }]);
    expect(announced).toEqual([]);
  });

  test("T-7: a save that fails still resolves, and the error is reported", async () => {
    const failing = { write: () => Promise.reject(new Error("disk full")) };
    const { recorder: r, errors } = recorder({ store: failing });
    await writeFile(file("a.py"), "mine\n");

    await r.saved(file("a.py"));

    expect(errors).toHaveLength(1);
  });

  test("AC-7.2: a disk change seen before its save event arrives waits for the save and is not External", async () => {
    const { recorder: r, scheduler } = recorder();
    r.saving(file("a.py"));
    await writeFile(file("a.py"), "mine\n");

    // The watcher's batch fires before VS Code reports the save.
    r.changed(file("a.py"));
    scheduler.fire();
    await r.idle();
    expect(await sources("a.py")).toEqual([]);
    expect(scheduler.pending.size).toBe(1);

    await r.saved(file("a.py"));
    scheduler.fire();
    await r.idle();

    expect(await sources("a.py")).toEqual([{ text: "mine\n", source: "you" }]);
  });

  test("AC-7.2: a save that starts while an earlier disk change is being read is not External", async () => {
    // The watcher reports an agent's write late. While the recorder reads the file, the
    // editor starts a save and writes it: what the recorder reads is the save, not the agent.
    let saveStarted = false;
    const { recorder: r, scheduler } = recorder({
      modified: async () => {
        if (!saveStarted) {
          saveStarted = true;
          r.saving(file("a.py"));
          await writeFile(file("a.py"), "mine\n");
        }
        return undefined;
      },
    });
    await writeFile(file("a.py"), "agent\n");
    r.changed(file("a.py"));
    scheduler.fire();
    await r.idle();

    await r.saved(file("a.py"));
    scheduler.fire();
    await r.idle();

    expect(await sources("a.py")).toEqual([{ text: "mine\n", source: "you" }]);
  });

  test("AC-7.3: a write from before a save began is recorded at once, so a refused save holds nothing back", async () => {
    let modified = 0;
    const { recorder: r, scheduler } = recorder({ modified: () => Promise.resolve(modified) });
    // The agent writes; 10 ms later the user saves, and VS Code refuses: the disk is newer.
    await writeFile(file("a.py"), "agent\n");
    modified = clock;
    r.changed(file("a.py"));
    clock += 10;
    r.saving(file("a.py"), "mine\n");
    clock += BATCH_MS - 10;
    scheduler.fire();
    await r.idle();
    expect(await sources("a.py")).toEqual([{ text: "agent\n", source: "external" }]);

    // The save's own text is the save's, whatever its modified time says (coarse clocks).
    r.saving(file("a.py"), "saved\n");
    await writeFile(file("a.py"), "saved\n");
    modified = clock - 1_000;
    r.changed(file("a.py"));
    clock += BATCH_MS;
    scheduler.fire();
    await r.idle();
    expect(await sources("a.py")).toHaveLength(1);
  });

  test("AC-7.3: a write made after a save began still waits for that save, which it may be part of", async () => {
    let modified = 0;
    const { recorder: r, scheduler } = recorder({ modified: () => Promise.resolve(modified) });
    r.saving(file("a.py"), "mine\n");
    // Half of the save's write, or another tool's write, seen while the save runs.
    await writeFile(file("a.py"), "mi");
    clock += 10;
    modified = clock;
    r.changed(file("a.py"));
    clock += BATCH_MS;
    scheduler.fire();
    await r.idle();
    expect(await sources("a.py")).toEqual([]);

    await writeFile(file("a.py"), "mine\n");
    await r.saved(file("a.py"));
    expect(await sources("a.py")).toEqual([{ text: "mine\n", source: "you" }]);
  });

  test("AC-7.3: a save that never completes holds back disk changes for at most 5 s", async () => {
    const { recorder: r, scheduler } = recorder();
    r.saving("a.py");
    await writeFile(file("a.py"), "agent\n");
    r.changed(file("a.py"));
    scheduler.fire();
    await r.idle();
    expect(await sources("a.py")).toEqual([]);

    clock += SAVE_WAIT_MS + 1;
    scheduler.fire();
    await r.idle();

    expect(SAVE_WAIT_MS).toBe(5_000);
    expect(await sources("a.py")).toEqual([{ text: "agent\n", source: "external" }]);
  });

  test("AC-11.3: while Lingr is off nothing is recorded, not even a batch already waiting", async () => {
    let active = true;
    const { recorder: r, scheduler } = recorder({ active: () => active });
    await writeFile(file("a.py"), "before\n");
    r.changed(file("a.py"));

    active = false;
    scheduler.fire();
    await r.idle();
    r.saving(file("a.py"));
    await r.saved(file("a.py"));
    r.changed(file("a.py"));

    expect(scheduler.pending.size).toBe(0);
    expect(await sources("a.py")).toEqual([]);

    active = true;
    await r.saved(file("a.py"));
    expect(await sources("a.py")).toEqual([{ text: "before\n", source: "you" }]);
  });

  test("AC-7.2: the disk change caused by an editor save matches its hash and is not External", async () => {
    // Typing goes on after the save: the save's own write must not snapshot that text.
    const { recorder: r, scheduler } = recorder({ unsaved: () => "saved\nstill typing\n" });
    await writeFile(file("a.py"), "saved\n");
    void r.saved(file("a.py"));
    r.changed(file("a.py"));
    scheduler.fire();
    await r.idle();

    expect(await sources("a.py")).toEqual([{ text: "saved\n", source: "you" }]);
  });

  test("AC-7.3: an agent writing back content the editor saved earlier is still External", async () => {
    const { recorder: r, scheduler } = recorder();
    const step = async (text: string, how: "saved" | "changed"): Promise<void> => {
      clock += 1;
      await writeFile(file("a.py"), text);
      if (how === "saved") void r.saved(file("a.py"));
      r.changed(file("a.py"));
      scheduler.fire();
      await r.idle();
    };

    await step("mine\n", "saved");
    await step("agent\n", "changed");
    await step("mine\n", "changed");

    expect(await sources("a.py")).toEqual([
      { text: "mine\n", source: "you" },
      { text: "agent\n", source: "external" },
      { text: "mine\n", source: "external" },
    ]);
  });

  test("AC-7.4: an external write over unsaved edits snapshots both versions, each labeled by source", async () => {
    const { recorder: r, scheduler } = recorder({
      unsaved: (path) => (path === file("a.py") ? "a\nb\nc\nmy edit\n" : undefined),
    });
    await writeFile(file("a.py"), "agent\n");

    r.changed(file("a.py"));
    scheduler.fire();
    await r.idle();

    expect(await sources("a.py")).toEqual([
      { text: "a\nb\nc\nmy edit\n", source: "you" },
      { text: "agent\n", source: "external" },
    ]);
  });

  test("AC-7.4: unsaved edits are snapshotted again only once they change, so the agent's lines stay its own", async () => {
    let buffer = "a\nb\nc\nmine\n";
    const { recorder: r, scheduler } = recorder({ unsaved: () => buffer });
    const external = async (text: string): Promise<void> => {
      await writeFile(file("a.py"), text);
      r.changed(file("a.py"));
      scheduler.fire();
      await r.idle();
    };

    await external("a\nb\nc\nfirst pass\n");
    await external("a\nb\nc\nsecond pass\n");
    buffer = "a\nb\nc\nmine, edited\n";
    await external("a\nb\nc\nthird pass\n");

    expect(await sources("a.py")).toEqual([
      { text: "a\nb\nc\nmine\n", source: "you" },
      { text: "a\nb\nc\nfirst pass\n", source: "external" },
      { text: "a\nb\nc\nsecond pass\n", source: "external" },
      { text: "a\nb\nc\nmine, edited\n", source: "you" },
      { text: "a\nb\nc\nthird pass\n", source: "external" },
    ]);
  });

  test("AC-7.4: unsaved edits that may not be snapshotted are left out", async () => {
    const { recorder: r, scheduler } = recorder({ unsaved: () => "binary\u0000text\n" });
    await writeFile(file("a.py"), "agent\n");

    r.changed(file("a.py"));
    scheduler.fire();
    await r.idle();

    expect(await sources("a.py")).toEqual([{ text: "agent\n", source: "external" }]);
  });

  test("AC-3.1: a file seen for the first time starts from its git HEAD version", async () => {
    const asked: string[] = [];
    const { recorder: r } = recorder({
      baseline: (path) => {
        asked.push(path);
        return Promise.resolve("a\nb\nc\n");
      },
    });
    await writeFile(file("a.py"), "a\nc\n");

    void r.saved(file("a.py"));
    await r.idle();

    expect(asked).toEqual(["a.py"]);
    expect(await sources("a.py")).toEqual([
      { text: "a\nb\nc\n", source: "baseline" },
      { text: "a\nc\n", source: "you" },
    ]);
  });

  test("S-2: files that may not be snapshotted are skipped, and Lingr's and git's folders are not watched", async () => {
    const { recorder: r, scheduler } = recorder();
    await writeFile(file("debug.log"), "ignored\n");
    await writeFile(file(".env"), "SECRET=1\n");

    void r.saved(file("debug.log"));
    r.changed(file(".env"));
    r.changed(file(join(".lingr", "index", "x.jsonl")));
    r.changed(file(join(".git", "index")));
    r.changed(file(join(".GIT", "HEAD")));
    expect(scheduler.pending.size).toBe(1);
    scheduler.fire();
    await r.idle();

    expect(await sources("debug.log")).toEqual([]);
    expect(await sources(".env")).toEqual([]);
  });

  test("T-7: a failing step is reported and later events are still recorded", async () => {
    const { recorder: r, errors } = recorder({
      baseline: (path) =>
        path === "a.py" ? Promise.reject(new Error("git failed")) : Promise.resolve(undefined),
    });
    await writeFile(file("notes.md"), "later\n");

    void r.saved(file("a.py"));
    void r.saved(file("notes.md"));
    await r.idle();

    expect(errors).toHaveLength(1);
    expect(await sources("notes.md")).toEqual([{ text: "later\n", source: "you" }]);
  });

  test("AC-7.3: the default scheduler waits 300 ms of real time", async () => {
    const r = new Recorder({ store, workspace, baseline: () => Promise.resolve(undefined) });
    await writeFile(file("a.py"), "timed\n");

    r.changed(file("a.py"));
    r.changed(file("a.py"));
    await new Promise((done) => setTimeout(done, 100));
    await r.idle();
    expect(await sources("a.py")).toEqual([]);
    await new Promise((done) => setTimeout(done, 400));
    await r.idle();

    expect(await sources("a.py")).toEqual([{ text: "timed\n", source: "external" }]);
  });
});
