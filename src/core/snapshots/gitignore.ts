// S-6, AC-12.2: .lingr/ is listed in the workspace's .gitignore so snapshots are never committed.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { STORE_DIR } from "./store";

const RULE = `${STORE_DIR}/`;
const SAME_RULES = new Set([STORE_DIR, `${STORE_DIR}/`, `/${STORE_DIR}`, `/${STORE_DIR}/`]);

/**
 * Adds `.lingr/` to the .gitignore at `root`, creating the file if it is missing, unless
 * the file's last rule about `.lingr` already ignores it. Says whether the file changed.
 */
export async function ensureStoreIgnored(root: string): Promise<boolean> {
  const path = join(root, ".gitignore");
  const text = await readFile(path, "utf8").catch(() => "");
  const lines = text.split(/\r?\n/).map((line) => line.trim());
  const last = lines.filter((line) => SAME_RULES.has(line.replace(/^!/, ""))).at(-1);
  if (last !== undefined && !last.startsWith("!")) return false;
  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  const separator = text === "" || text.endsWith("\n") ? "" : newline;
  await writeFile(path, `${text}${separator}${RULE}${newline}`);
  return true;
}
