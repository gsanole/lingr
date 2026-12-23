import { describe, expect, test } from "vitest";
import { learnedRevealOffset } from "../../../src/core/view/scroll";

describe("AC-9.3 Where a revealed line lands", () => {
  test("AC-9.3: an editor that landed off its target teaches how far reveals land from the top", () => {
    expect(learnedRevealOffset(0, { target: 100, top: 97, bottom: 140, lastLine: 299 })).toBe(3);
    expect(learnedRevealOffset(3, { target: 100, top: 100, bottom: 140, lastLine: 299 })).toBe(3);
  });

  test("AC-9.3: an editor at its first or last line could not go further, and teaches nothing", () => {
    expect(learnedRevealOffset(0, { target: 5, top: 0, bottom: 2, lastLine: 2 })).toBe(0);
    expect(learnedRevealOffset(0, { target: 290, top: 260, bottom: 299, lastLine: 299 })).toBe(0);
  });
});
