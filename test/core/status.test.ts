import { describe, expect, test } from "vitest";
import { statusText } from "../../src/core/status";

const TURN_OFF = "Click to turn Lingr off.";

describe("FR-11 and FR-13 Status bar text", () => {
  test("AC-11.2: the status bar shows whether Lingr is on", () => {
    expect(statusText(true)).toEqual({
      text: "$(history) Lingr",
      tooltip: "Lingr is on. Click to turn it off.",
    });
    expect(statusText(false, { kind: "no-git" })).toEqual({
      text: "$(circle-slash) Lingr off",
      tooltip: "Lingr is off. Click to turn it on.",
    });
  });

  test("AC-13.1: outside a git repository, the status bar says No git repo", () => {
    expect(statusText(true, { kind: "no-git" })).toEqual({
      text: "$(history) Lingr · No git repo",
      tooltip: `This folder is not a git repository, so Lingr shows session ghosts only. ${TURN_OFF}`,
    });
  });

  test("AC-13.3: for a file over 10,000 lines, the status bar explains why it is skipped", () => {
    expect(statusText(true, { kind: "too-long", lines: 12_345 })).toEqual({
      text: "$(history) Lingr · Skipped",
      tooltip: `Lingr skips this file: it has 12,345 lines, over the limit of 10,000. ${TURN_OFF}`,
    });
  });

  test("AC-13.2: for a binary file, the status bar says it is skipped", () => {
    expect(statusText(true, { kind: "binary" })).toEqual({
      text: "$(history) Lingr · Skipped",
      tooltip: `Lingr skips this file because it is binary. ${TURN_OFF}`,
    });
  });

  test("AC-13.4: when git fails, the status bar says so", () => {
    expect(statusText(true, { kind: "git-failed" })).toEqual({
      text: "$(warning) Lingr · Git failed",
      tooltip: `Git failed in this folder, so Lingr shows session ghosts only until it works again. ${TURN_OFF}`,
    });
  });
});
