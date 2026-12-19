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

/** Where a session change came from (D-5): the editor's own edits, or a write to disk. */
export type Source = "you" | "external";

/** A commit that touched a file, as read from git. */
export interface CommitInfo {
  /** Full hash, in the repository's own object format (SHA-1 or SHA-256). */
  hash: string;
  /** Short hash, as git abbreviates it for this repository. */
  shortHash: string;
  author: string;
  /** Commit date, in milliseconds since the epoch. */
  date: number;
  /** The full commit message. */
  message: string;
}

/** Who or what removed a ghost's line. */
export type Attribution =
  | { kind: "session"; source: Source }
  /** `age` counts commits touching the file: 1 is the most recent. */
  | { kind: "commit"; commit: CommitInfo; age: number };

/** A removed line shown where it used to be. */
export interface Ghost {
  /** The removed line, as it was written. */
  text: string;
  /** Index of the current-file line the ghost appears after; -1 means the top of the file. */
  anchor: number;
  /** When the line was removed, in milliseconds since the epoch. */
  removedAt: number;
  attribution: Attribution;
}
