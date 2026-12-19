// Content-addressed snapshot store (D-4): gzipped full copies in .lingr/objects/<sha256>.gz
// and one index per source file in .lingr/index/<path hash>.jsonl, one line per snapshot.
// Paths given to the store are workspace-relative and already checked by eligibility.ts.
import { createHash, randomBytes } from "node:crypto";
import { appendFile, mkdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { gzip as gzipCallback } from "node:zlib";
import type { Source } from "../model";

const gzip = promisify(gzipCallback);

export const STORE_DIR = ".lingr";

/** One line of a file's index. */
export interface IndexEntry {
  /** When the snapshot was taken, in milliseconds since the epoch. */
  time: number;
  /** SHA-256 of the snapshot's bytes, which names its object. */
  hash: string;
  source: Source;
}

export interface WriteOptions {
  time: number;
  source: Source;
}

const sha256 = (data: string | Uint8Array): string =>
  createHash("sha256").update(data).digest("hex");

const exists = async (path: string): Promise<boolean> =>
  stat(path).then(
    () => true,
    () => false,
  );

export class SnapshotStore {
  readonly #dir: string;
  /** Operations run one at a time, so concurrent saves cannot interleave their writes. */
  #queue: Promise<unknown> = Promise.resolve();

  /** @param root the workspace folder that holds `.lingr/`. */
  constructor(root: string) {
    this.#dir = join(root, STORE_DIR);
  }

  /** Stores a snapshot of `path` (workspace-relative, `/`-separated). */
  write(path: string, content: string | Uint8Array, options: WriteOptions): Promise<void> {
    return this.#serial(async () => {
      const bytes = typeof content === "string" ? Buffer.from(content, "utf8") : content;
      const hash = sha256(bytes);
      await this.#writeObject(hash, bytes);
      const entry: IndexEntry = { time: options.time, hash, source: options.source };
      await mkdir(join(this.#dir, "index"), { recursive: true });
      await appendFile(this.#indexPath(path), `${JSON.stringify(entry)}\n`);
    });
  }

  #indexPath(path: string): string {
    return join(this.#dir, "index", `${sha256(path)}.jsonl`);
  }

  async #writeObject(hash: string, bytes: Uint8Array): Promise<void> {
    const objects = join(this.#dir, "objects");
    const target = join(objects, `${hash}.gz`);
    if (await exists(target)) return;
    await mkdir(objects, { recursive: true });
    // Write beside the target and rename, so a crash never leaves a truncated object.
    const temporary = `${target}.${randomBytes(6).toString("hex")}.tmp`;
    try {
      await writeFile(temporary, await gzip(bytes));
      await rename(temporary, target);
    } finally {
      await rm(temporary, { force: true });
    }
  }

  #serial<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.#queue.then(operation);
    this.#queue = result.catch(() => undefined);
    return result;
  }
}
