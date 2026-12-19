import { describe, expect, test } from "vitest";
import {
  choosePalette,
  colorsFor,
  contrastRatio,
  hue,
  PALETTES,
  REFERENCE_BACKGROUNDS,
} from "../../src/core/palette";

const at = (hours: number, minutes = 0): number => hours * 60 + minutes;
const DAY = { dayStart: at(7), nightStart: at(19) };

describe("FR-10 Palettes (core)", () => {
  test("AC-10.1: auto follows VS Code's theme kind", () => {
    expect(choosePalette({ theme: "auto", kind: "light", minute: at(23), ...DAY })).toBe("light");
    expect(choosePalette({ theme: "auto", kind: "dark", minute: at(12), ...DAY })).toBe("dark");
  });

  test("AC-10.1: light and dark are used whatever the theme kind", () => {
    expect(choosePalette({ theme: "light", kind: "dark", minute: at(23), ...DAY })).toBe("light");
    expect(choosePalette({ theme: "dark", kind: "light", minute: at(12), ...DAY })).toBe("dark");
  });

  test.each([
    [at(6, 59), "dark"],
    [at(7), "light"],
    [at(12), "light"],
    [at(18, 59), "light"],
    [at(19), "dark"],
    [at(23, 59), "dark"],
  ])("AC-10.3: with time, minute %i of the day uses %s", (minute, palette) => {
    expect(choosePalette({ theme: "time", kind: "dark", minute, ...DAY })).toBe(palette);
  });

  test("AC-10.3: a day that starts after the night start wraps past midnight", () => {
    const owl = {
      theme: "time" as const,
      kind: "light" as const,
      dayStart: at(20),
      nightStart: at(4),
    };

    expect(choosePalette({ ...owl, minute: at(22) })).toBe("light");
    expect(choosePalette({ ...owl, minute: at(2) })).toBe("light");
    expect(choosePalette({ ...owl, minute: at(12) })).toBe("dark");
  });

  test("AC-10.3: equal day and night starts mean light all day", () => {
    const same = {
      theme: "time" as const,
      kind: "dark" as const,
      dayStart: at(8),
      nightStart: at(8),
    };

    expect(choosePalette({ ...same, minute: at(3) })).toBe("light");
    expect(choosePalette({ ...same, minute: at(15) })).toBe("light");
  });

  test.each(["highContrast", "highContrastLight"] as const)(
    "AC-10.6: a %s theme uses the editor's own high-contrast colors, whatever lingr.theme says",
    (kind) => {
      for (const theme of ["auto", "light", "dark", "time"] as const) {
        expect(choosePalette({ theme, kind, minute: at(12), ...DAY })).toBe("highContrast");
      }
    },
  );

  test("AC-10.4: the palettes are the ones in the requirements", () => {
    expect(PALETTES).toEqual({
      light: { incoming: "#0969DA", removing: "#953800", ghost: "#6639BA" },
      dark: { incoming: "#58A6FF", removing: "#FFA657", ghost: "#D2A8FF" },
    });
  });

  test.each(["light", "dark"] as const)(
    "AC-10.4: the %s palette uses blue incoming, orange being-removed and a distinct ghost hue, never red versus green",
    (name) => {
      const { incoming, removing, ghost } = PALETTES[name];

      expect(hue(incoming)).toBeGreaterThanOrEqual(200);
      expect(hue(incoming)).toBeLessThanOrEqual(240);
      expect(hue(removing)).toBeGreaterThanOrEqual(20);
      expect(hue(removing)).toBeLessThanOrEqual(40);
      expect(hue(ghost)).toBeGreaterThanOrEqual(260);
      expect(hue(ghost)).toBeLessThanOrEqual(290);
      for (const color of [incoming, removing, ghost]) {
        const h = hue(color);
        const red = h < 15 || h > 345;
        const green = h >= 90 && h <= 150;
        expect(red || green).toBe(false);
      }
    },
  );

  test.each(["light", "dark"] as const)(
    "AC-10.5: ghost and being-removed text in the %s palette reach 4.5:1 on the editor background",
    (name) => {
      const { removing, ghost, incoming } = PALETTES[name];
      for (const background of REFERENCE_BACKGROUNDS[name]) {
        expect(contrastRatio(ghost, background)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(removing, background)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(incoming, background)).toBeGreaterThanOrEqual(4.5);
      }
    },
  );

  test("AC-10.5: the reference backgrounds are those of VS Code's default themes", () => {
    expect(REFERENCE_BACKGROUNDS).toEqual({
      light: ["#FFFFFF"],
      dark: ["#1E1E1E", "#1F1F1F"],
    });
  });

  test("AC-10.5: contrast ratios match the requirements' palette table", () => {
    expect(contrastRatio("#6639BA", "#FFFFFF")).toBeCloseTo(7.3, 1);
    expect(contrastRatio("#D2A8FF", "#1E1E1E")).toBeCloseTo(8.6, 1);
    expect(contrastRatio("#953800", "#FFFFFF")).toBeCloseTo(7.4, 1);
    expect(contrastRatio("#0969DA", "#FFFFFF")).toBeCloseTo(5.2, 1);
    expect(contrastRatio("#FFFFFF", "#000000")).toBe(21);
    expect(contrastRatio("#000000", "#FFFFFF")).toBe(21);
    expect(contrastRatio("#777777", "#777777")).toBe(1);
  });

  test("AC-10.4: hue of the primary colors", () => {
    expect(hue("#FF0000")).toBe(0);
    expect(hue("#00FF00")).toBe(120);
    expect(hue("#0000FF")).toBe(240);
    expect(hue("#FF00FF")).toBe(300);
    expect(hue("#808080")).toBe(0);
  });
});

describe("D-7 Color overrides (core)", () => {
  test("D-7: lingr.colors.* replace a palette's colors, and only the ones set", () => {
    expect(colorsFor("light", {})).toEqual(PALETTES.light);
    expect(colorsFor("dark", { ghost: "#123456" })).toEqual({ ...PALETTES.dark, ghost: "#123456" });
    expect(
      colorsFor("light", { incoming: "#000001", removing: "#000002", ghost: "#000003" }),
    ).toEqual({ incoming: "#000001", removing: "#000002", ghost: "#000003" });
  });
});
