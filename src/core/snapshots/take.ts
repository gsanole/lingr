// Taking one snapshot: the file goes through eligibility.ts before anything is stored.
import { type Ineligible, readEligible, type Workspace } from "../eligibility";
import type { SnapshotStore, WriteOptions } from "./store";

/** Stores a snapshot of `file` if it may be snapshotted; otherwise says why not. */
export async function snapshotFile(
  store: SnapshotStore,
  workspace: Workspace,
  file: string,
  options: WriteOptions,
): Promise<"stored" | Ineligible> {
  const eligible = await readEligible(workspace, file);
  if (!eligible.ok) return eligible.reason;
  await store.write(eligible.path, eligible.content, options);
  return "stored";
}
