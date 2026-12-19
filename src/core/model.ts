// Shared types: FileVersion, Ghost, Change, Source, Attribution.

/** One step of a line diff between an old and a new version of a file. */
export interface Change {
  kind: "equal" | "added" | "removed";
  /** Index of the first old line this step covers, or where it sits in the old version. */
  oldStart: number;
  /** Index of the first new line this step covers, or where it sits in the new version. */
  newStart: number;
  /** Number of lines in this step. */
  count: number;
}
