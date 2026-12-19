// The status bar's text (AC-11.2), with why the active file shows less than usual (FR-13).
import { MAX_LINES } from "./limits";

/** Why the active file shows less than usual, if it does. */
export type FileNote =
  | { kind: "no-git" }
  | { kind: "git-failed" }
  | { kind: "binary" }
  | { kind: "too-long"; lines: number };

const TURN_OFF = "Click to turn Lingr off.";

const count = (n: number): string => n.toLocaleString("en-US");

export function statusText(enabled: boolean, note?: FileNote): { text: string; tooltip: string } {
  if (!enabled) {
    return { text: "$(circle-slash) Lingr off", tooltip: "Lingr is off. Click to turn it on." };
  }
  switch (note?.kind) {
    case undefined:
      return { text: "$(history) Lingr", tooltip: "Lingr is on. Click to turn it off." };
    case "no-git":
      return {
        text: "$(history) Lingr · No git repo",
        tooltip: `This folder is not a git repository, so Lingr shows session ghosts only. ${TURN_OFF}`,
      };
    case "git-failed":
      return {
        text: "$(warning) Lingr · Git failed",
        tooltip: `Git failed in this folder, so Lingr shows session ghosts only until it works again. ${TURN_OFF}`,
      };
    case "binary":
      return {
        text: "$(history) Lingr · Skipped",
        tooltip: `Lingr skips this file because it is binary. ${TURN_OFF}`,
      };
    case "too-long":
      return {
        text: "$(history) Lingr · Skipped",
        tooltip: `Lingr skips this file: it has ${count(note.lines)} lines, over the limit of ${count(MAX_LINES)}. ${TURN_OFF}`,
      };
  }
}
