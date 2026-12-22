import { createHash } from "node:crypto";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gunzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { MAX_AGE_MS, MAX_BYTES, SnapshotStore } from "../../../src/core/snapshots/store";

const sha256 = (data: string | Uint8Array): string =>
  createHash("sha256").update(data).digest("hex");

let root: string;

/** Windows makes directory links without extra rights only as junctions. */
const DIR_LINK = process.platform === "win32" ? "junction" : "dir";

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "lingr-store-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/** The index lines recorded for one workspace-relative path. */
async function indexOf(path: string): Promise<unknown[]> {
  const text = await readFile(join(root, ".lingr", "index", `${sha256(path)}.jsonl`), "utf8");
  return text
    .split("\n")
    .filter((line) => line !== "")
    .map((line): unknown => JSON.parse(line));
}

/** Snapshot times recorded for one path; none once its index is gone. */
async function timesOf(path: string): Promise<number[]> {
  try {
    return (await indexOf(path)).map((entry) => (entry as { time: number }).time);
  } catch {
    return [];
  }
}

async function objects(): Promise<string[]> {
  return (await readdir(join(root, ".lingr", "objects")).catch(() => [])).sort();
}

/** Total bytes of every file under .lingr/. */
async function storeSize(): Promise<number> {
  const entries = await readdir(join(root, ".lingr"), { recursive: true });
  let total = 0;
  for (const entry of entries) {
    const info = await stat(join(root, ".lingr", entry));
    if (info.isFile()) total += info.size;
  }
  return total;
}

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 19);

describe("FR-12 Snapshot store", () => {
  test("AC-12.1: saving an eligible file writes a snapshot to .lingr/ at the workspace root", async () => {
    const store = new SnapshotStore(root);
    const content = "def charge(amount):\n    return amount\n";

    await store.write("src/payments.py", content, { time: 1_000, source: "you" });

    const hash = sha256(content);
    const object = await readFile(join(root, ".lingr", "objects", `${hash}.gz`));
    expect(gunzipSync(object).toString("utf8")).toBe(content);
    expect(await indexOf("src/payments.py")).toEqual([{ time: 1_000, hash, source: "you" }]);
  });

  test("AC-12.1: each save appends to the file's index and shares objects by content", async () => {
    const store = new SnapshotStore(root);

    await store.write("a.py", "one\n", { time: 1, source: "you" });
    await store.write("a.py", "two\n", { time: 2, source: "external" });
    await store.write("b.py", "one\n", { time: 3, source: "you" });

    expect(await indexOf("a.py")).toEqual([
      { time: 1, hash: sha256("one\n"), source: "you" },
      { time: 2, hash: sha256("two\n"), source: "external" },
    ]);
    expect(await indexOf("b.py")).toEqual([{ time: 3, hash: sha256("one\n"), source: "you" }]);
    expect((await readdir(join(root, ".lingr", "objects"))).sort()).toEqual(
      [`${sha256("one\n")}.gz`, `${sha256("two\n")}.gz`].sort(),
    );
  });

  test("AC-12.1: the bytes are stored exactly, line endings included", async () => {
    const store = new SnapshotStore(root);
    const content = Buffer.from("a\r\nb\rc\n\u00e9", "utf8");

    await store.write("crlf.txt", content, { time: 5, source: "you" });

    const object = await readFile(join(root, ".lingr", "objects", `${sha256(content)}.gz`));
    expect(gunzipSync(object).equals(content)).toBe(true);
  });

  test("AC-12.1: a line cut short by a crash does not hide later snapshots", async () => {
    const indexFile = join(root, ".lingr", "index", `${sha256("a.py")}.jsonl`);
    await mkdir(dirname(indexFile), { recursive: true });
    await writeFile(indexFile, '{"time":1,"hash":"abc');

    await new SnapshotStore(root).write("a.py", "x\n", { time: 2, source: "you" });

    const lines = (await readFile(indexFile, "utf8")).split("\n");
    expect(lines).toEqual([
      '{"time":1,"hash":"abc',
      JSON.stringify({ time: 2, hash: sha256("x\n"), source: "you" }),
      "",
    ]);
  });

  test("AC-12.3: over 100 MB or older than 7 days, the oldest snapshots are pruned until both limits are met", async () => {
    const store = new SnapshotStore(root);
    // Random bytes do not compress, so every snapshot costs about its own size.
    const blob = (): Buffer => randomBytes(4_000);
    await store.write("old.bin", blob(), { time: NOW - 8 * DAY, source: "you" });
    await store.write("a.bin", blob(), { time: NOW - 3 * DAY, source: "you" });
    await store.write("b.bin", blob(), { time: NOW - 2 * DAY, source: "you" });
    await store.write("c.bin", blob(), { time: NOW - 1 * DAY, source: "you" });
    await store.prune({ now: NOW });
    expect(await timesOf("old.bin")).toEqual([]);
    const sizeOfThree = await storeSize();

    // 1,000 bytes less than the three recent snapshots take: more than an index line, less
    // than one snapshot's object, so deleting the oldest of them is exactly enough.
    const limit = sizeOfThree - 1_000;
    await store.prune({ now: NOW, maxBytes: limit });

    expect(await timesOf("old.bin")).toEqual([]);
    expect(await timesOf("a.bin")).toEqual([]);
    expect(await timesOf("b.bin")).toEqual([NOW - 2 * DAY]);
    expect(await timesOf("c.bin")).toEqual([NOW - 1 * DAY]);
    expect(await objects()).toHaveLength(2);
    expect(await storeSize()).toBeLessThanOrEqual(limit);
  });

  test("AC-12.3: index lines count toward the size limit, so one old line can be enough", async () => {
    const store = new SnapshotStore(root);
    for (let i = 0; i < 20; i++) {
      await store.write("a.py", i % 2 === 0 ? "x\n" : "y\n", { time: NOW - 20 + i, source: "you" });
    }

    await store.prune({ now: NOW, maxBytes: (await storeSize()) - 1 });

    expect(await timesOf("a.py")).toHaveLength(19);
    expect(await objects()).toHaveLength(2);
  });

  test("AC-12.3: a snapshot exactly 7 days old is kept and an older one is deleted", async () => {
    const store = new SnapshotStore(root);
    await store.write("a.py", "older\n", { time: NOW - 7 * DAY - 1, source: "you" });
    await store.write("a.py", "edge\n", { time: NOW - 7 * DAY, source: "you" });
    await store.write("a.py", "new\n", { time: NOW, source: "external" });

    await store.prune({ now: NOW });

    expect(await indexOf("a.py")).toEqual([
      { time: NOW - 7 * DAY, hash: sha256("edge\n"), source: "you" },
      { time: NOW, hash: sha256("new\n"), source: "external" },
    ]);
    expect(await objects()).toEqual([`${sha256("edge\n")}.gz`, `${sha256("new\n")}.gz`].sort());
  });

  test("AC-12.3: under both limits, nothing is deleted", async () => {
    const store = new SnapshotStore(root);
    await store.write("a.py", "one\n", { time: NOW - DAY, source: "you" });
    await store.write("b.py", "two\n", { time: NOW, source: "you" });
    const before = await storeSize();

    await store.prune({ now: NOW, maxBytes: before });

    expect(await storeSize()).toBe(before);
    expect(await timesOf("a.py")).toEqual([NOW - DAY]);
  });

  test("AC-12.3: an object still used by a kept snapshot survives pruning", async () => {
    const store = new SnapshotStore(root);
    await store.write("a.py", "shared\n", { time: NOW - 9 * DAY, source: "you" });
    await store.write("b.py", "shared\n", { time: NOW - DAY, source: "you" });

    await store.prune({ now: NOW });

    expect(await timesOf("a.py")).toEqual([]);
    expect(await objects()).toEqual([`${sha256("shared\n")}.gz`]);
    expect(
      gunzipSync(
        await readFile(join(root, ".lingr", "objects", `${sha256("shared\n")}.gz`)),
      ).toString(),
    ).toBe("shared\n");
  });

  test("AC-12.3: files no snapshot uses, such as leftovers from a crash, are deleted", async () => {
    const store = new SnapshotStore(root);
    await store.write("a.py", "kept\n", { time: NOW, source: "you" });
    await writeFile(join(root, ".lingr", "objects", "leftover.gz.1234.tmp"), "partial");
    await writeFile(join(root, ".lingr", "objects", `${sha256("gone")}.gz`), "orphan");
    await writeFile(join(root, ".lingr", "index", "cut.jsonl.5678.tmp"), "partial");

    await store.prune({ now: NOW });

    expect(await objects()).toEqual([`${sha256("kept\n")}.gz`]);
    expect(await readdir(join(root, ".lingr", "index"))).toEqual([`${sha256("a.py")}.jsonl`]);
  });

  test("AC-12.3: a snapshot whose object is missing is dropped from its index", async () => {
    const store = new SnapshotStore(root);
    await store.write("a.py", "lost\n", { time: NOW - DAY, source: "you" });
    await store.write("a.py", "kept\n", { time: NOW, source: "you" });
    await rm(join(root, ".lingr", "objects", `${sha256("lost\n")}.gz`));

    await store.prune({ now: NOW });

    expect(await timesOf("a.py")).toEqual([NOW]);
  });

  test("AC-3.1: the store gives back a file's snapshots, oldest first, with their sources", async () => {
    const store = new SnapshotStore(root);
    await store.write("a.py", "one\ntwo\n", { time: 1, source: "you" });
    await store.write("a.py", "one\n", { time: 2, source: "external" });
    await store.write("b.py", "other\n", { time: 3, source: "you" });

    expect(await store.history("a.py")).toEqual([
      { text: "one\ntwo\n", time: 1, source: "you" },
      { text: "one\n", time: 2, source: "external" },
    ]);
    expect(await store.history("missing.py")).toEqual([]);
  });

  test("AC-3.1: a snapshot whose object is missing is left out of the history", async () => {
    const store = new SnapshotStore(root);
    await store.write("a.py", "lost\n", { time: 1, source: "you" });
    await store.write("a.py", "kept\n", { time: 2, source: "you" });
    await rm(join(root, ".lingr", "objects", `${sha256("lost\n")}.gz`));

    expect(await store.history("a.py")).toEqual([{ text: "kept\n", time: 2, source: "you" }]);
  });

  test("AC-3.1: a file's first snapshot is preceded by its git HEAD version as a baseline", async () => {
    const store = new SnapshotStore(root);
    const baseline = (): Promise<string | undefined> => Promise.resolve("a\nb\n");

    await store.write("a.py", "a\n", { time: 5, source: "external", baseline });
    await store.write("a.py", "a\nc\n", { time: 6, source: "you", baseline });

    expect(await store.history("a.py")).toEqual([
      { text: "a\nb\n", time: 5, source: "baseline" },
      { text: "a\n", time: 5, source: "external" },
      { text: "a\nc\n", time: 6, source: "you" },
    ]);
  });

  test("AC-3.1: a file with no HEAD version, or saved unchanged from it, has one snapshot", async () => {
    const store = new SnapshotStore(root);

    await store.write("new.py", "x\n", {
      time: 1,
      source: "you",
      baseline: () => Promise.resolve(undefined),
    });
    await store.write("same.py", "y\n", {
      time: 2,
      source: "you",
      baseline: () => Promise.resolve("y\n"),
    });

    expect(await store.history("new.py")).toEqual([{ text: "x\n", time: 1, source: "you" }]);
    expect(await store.history("same.py")).toEqual([{ text: "y\n", time: 2, source: "baseline" }]);
  });

  test("AC-12.4: clearing deletes every snapshot", async () => {
    const store = new SnapshotStore(root);
    await store.write("a.py", "one\n", { time: NOW, source: "you" });
    await store.write("b/c.py", "two\n", { time: NOW, source: "external" });

    await store.clear();

    expect(await readdir(join(root, ".lingr"))).toEqual([]);
    await store.write("a.py", "one\n", { time: NOW + 1, source: "you" });
    expect(await timesOf("a.py")).toEqual([NOW + 1]);
  });

  test("AC-12.4: clearing a workspace with no snapshots does nothing", async () => {
    await new SnapshotStore(root).clear();

    expect(await readdir(root)).toEqual([]);
  });

  test("AC-12.3: the limits are 7 days and 100 MB", () => {
    expect(MAX_AGE_MS).toBe(7 * DAY);
    expect(MAX_BYTES).toBe(100_000_000);
  });

  test("AC-12.3: pruning an empty store does nothing", async () => {
    await new SnapshotStore(root).prune({ now: NOW });

    expect(await readdir(root)).toEqual([]);
  });
  test("AC-12.5: two consecutive saves with identical content store one snapshot", async () => {
    const store = new SnapshotStore(root);

    await store.write("a.py", "same\n", { time: 1, source: "you" });
    await store.write("a.py", "same\n", { time: 2, source: "external" });

    expect(await indexOf("a.py")).toEqual([{ time: 1, hash: sha256("same\n"), source: "you" }]);
  });

  test("AC-12.5: content that comes back after a different save is stored again", async () => {
    const store = new SnapshotStore(root);

    await store.write("a.py", "x\n", { time: 1, source: "you" });
    await store.write("a.py", "y\n", { time: 2, source: "you" });
    await store.write("a.py", "x\n", { time: 3, source: "you" });

    expect((await indexOf("a.py")).map((entry) => (entry as { time: number }).time)).toEqual([
      1, 2, 3,
    ]);
  });

  test("AC-12.5: a new store instance still sees the last snapshot on disk", async () => {
    await new SnapshotStore(root).write("a.py", "same\n", { time: 1, source: "you" });
    await new SnapshotStore(root).write("a.py", "same\n", { time: 2, source: "you" });

    expect(await indexOf("a.py")).toHaveLength(1);
  });

  test("AC-12.5: identical saves fired together store one snapshot", async () => {
    const store = new SnapshotStore(root);

    await Promise.all([
      store.write("a.py", "same\n", { time: 1, source: "you" }),
      store.write("a.py", "same\n", { time: 2, source: "external" }),
    ]);

    expect(await indexOf("a.py")).toHaveLength(1);
  });
  test("AC-12.3: the limits hold during a session, not only at the next start", async () => {
    const limit = 40_000;
    const store = new SnapshotStore(root, { maxBytes: limit });
    for (let i = 0; i < 60; i++) {
      // Random text barely compresses, so each snapshot adds about 2 KB.
      const text = `${randomBytes(1_500).toString("base64")}\n`;
      await store.write(`f${String(i % 7)}.py`, text, { time: NOW + i, source: "external" });
    }
    await store.history("f0.py");

    expect(await storeSize()).toBeLessThanOrEqual(limit);
    expect(await timesOf("f3.py")).toContain(NOW + 59 - ((59 - 3) % 7));
  });

  test("AC-12.3: during a session the age limit is applied again at most once an hour", async () => {
    const store = new SnapshotStore(root);
    await store.write("a.py", "one\n", { time: NOW, source: "you" });
    await store.history("a.py");
    // An old snapshot added within the hour stays until the next prune is due.
    await store.write("old.py", "old\n", { time: NOW - 8 * DAY, source: "you" });
    await store.write("a.py", "two\n", { time: NOW + 59 * 60_000, source: "you" });
    await store.history("a.py");
    expect(await timesOf("old.py")).toEqual([NOW - 8 * DAY]);

    await store.write("a.py", "three\n", { time: NOW + 61 * 60_000, source: "you" });
    await store.history("a.py");
    expect(await timesOf("old.py")).toEqual([]);
  });

  test("AC-12.3: snapshots that pass 7 days during a session are deleted", async () => {
    const store = new SnapshotStore(root);
    await store.write("old.py", "old\n", { time: NOW - 8 * DAY, source: "you" });
    await store.write("a.py", "one\n", { time: NOW, source: "you" });
    await store.write("a.py", "two\n", { time: NOW + 2 * 60 * 60_000, source: "you" });
    await store.history("a.py");

    expect(await timesOf("old.py")).toEqual([]);
    expect(await timesOf("a.py")).toEqual([NOW, NOW + 2 * 60 * 60_000]);
  });

  test("AC-3.2: history since a time holds the last snapshot before it and every one after", async () => {
    const store = new SnapshotStore(root);
    for (const [text, minutesAgo] of [
      ["a\n", 300],
      ["b\n", 200],
      ["c\n", 90],
      ["d\n", 30],
      ["e\n", 5],
    ] as const) {
      await store.write("a.py", text, { time: NOW - minutesAgo * 60_000, source: "you" });
    }

    const texts = async (since?: number) =>
      (await store.history("a.py", since === undefined ? {} : { since })).map((s) => s.text);

    expect(await texts()).toEqual(["a\n", "b\n", "c\n", "d\n", "e\n"]);
    expect(await texts(NOW - 60 * 60_000)).toEqual(["c\n", "d\n", "e\n"]);
    expect(await texts(NOW)).toEqual(["e\n"]);
    expect(await texts(NOW - 999 * 60_000)).toEqual(["a\n", "b\n", "c\n", "d\n", "e\n"]);
  });

  describe("a store folder that is a link is never used (AC-12.1, AC-12.3)", () => {
    // A cloned repository can commit .lingr/ links pointing anywhere; Lingr must not write
    // or delete through them.
    let outside: string;
    beforeEach(async () => {
      outside = await mkdtemp(join(tmpdir(), "lingr-outside-"));
      await writeFile(join(outside, "thesis.docx"), "my thesis");
    });
    afterEach(async () => {
      await rm(outside, { recursive: true, force: true });
    });

    for (const linked of ["objects", "index"]) {
      test(`AC-12.3: .lingr/${linked} linked outside: pruning and writing leave the other folder alone`, async () => {
        await mkdir(join(root, ".lingr"));
        await symlink(outside, join(root, ".lingr", linked), DIR_LINK);
        const store = new SnapshotStore(root);

        await store.prune({ now: NOW }).catch(() => undefined);
        await store.write("a.py", "one\n", { time: NOW, source: "you" }).catch(() => undefined);
        await store.clear().catch(() => undefined);

        expect(await readdir(outside)).toEqual(["thesis.docx"]);
        expect(await readFile(join(outside, "thesis.docx"), "utf8")).toBe("my thesis");
        expect(await store.history("a.py")).toEqual([]);
      });
    }

    test("AC-12.1: .lingr itself linked outside: nothing is written or deleted there", async () => {
      await mkdir(join(outside, "index"));
      await writeFile(join(outside, "index", "notes.txt"), "notes");
      await symlink(outside, join(root, ".lingr"), DIR_LINK);
      const store = new SnapshotStore(root);

      await store.prune({ now: NOW }).catch(() => undefined);
      await store.write("a.py", "one\n", { time: NOW, source: "you" }).catch(() => undefined);

      expect((await readdir(outside)).sort()).toEqual(["index", "thesis.docx"]);
      expect(await readdir(join(outside, "index"))).toEqual(["notes.txt"]);
    });

    // Linking a file needs extra rights on Windows; git checks such links out as plain files there.
    test.skipIf(process.platform === "win32")(
      "AC-12.1: an index file linked outside is not appended to",
      async () => {
        await mkdir(join(root, ".lingr", "index"), { recursive: true });
        await symlink(
          join(outside, "thesis.docx"),
          join(root, ".lingr", "index", `${sha256("a.py")}.jsonl`),
        );
        const store = new SnapshotStore(root);

        await store.write("a.py", "one\n", { time: NOW, source: "you" }).catch(() => undefined);

        expect(await readFile(join(outside, "thesis.docx"), "utf8")).toBe("my thesis");
      },
    );
  });
});
