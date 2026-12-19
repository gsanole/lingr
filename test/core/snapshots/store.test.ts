import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gunzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { SnapshotStore } from "../../../src/core/snapshots/store";

const sha256 = (data: string | Uint8Array): string =>
  createHash("sha256").update(data).digest("hex");

let root: string;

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

  test.todo(
    "AC-12.3: over 100 MB or older than 7 days, the oldest snapshots are pruned until both limits are met",
  );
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
});
