import { describe, expect, test } from "vitest";
import { DEFAULT_SETTINGS, readSettings } from "../../src/core/settings";

const read = (values: Record<string, unknown>) => readSettings((key) => values[key]);

describe("FR-6 Look-back settings (core)", () => {
  test("AC-6.1: lingr.sessionLookbackMinutes defaults to 60", () => {
    expect(read({}).settings.sessionLookbackMinutes).toBe(60);
  });

  test.each([
    [0, 0],
    [1440, 1440],
    [-5, 0],
    [5000, 1440],
    [30.7, 30],
  ])("AC-6.1: lingr.sessionLookbackMinutes %s is read as %s", (value, expected) => {
    expect(read({ sessionLookbackMinutes: value }).settings.sessionLookbackMinutes).toBe(expected);
  });

  test("AC-6.2: lingr.commitLookback defaults to 2", () => {
    expect(read({}).settings.commitLookback).toBe(2);
  });

  test.each([
    [0, 0, []],
    [10, 10, []],
    [11, 10, ["commitLookback"]],
    [-1, 0, ["commitLookback"]],
    [2.9, 2, []],
  ])("AC-6.2: lingr.commitLookback %s is read as %s, clamped: %j", (value, expected, clamped) => {
    const result = read({ commitLookback: value });

    expect(result.settings.commitLookback).toBe(expected);
    expect(result.clamped).toEqual(clamped);
  });

  test("AC-6.1: an out-of-range session look-back is reported as clamped too", () => {
    expect(read({ sessionLookbackMinutes: 2000 }).clamped).toEqual(["sessionLookbackMinutes"]);
  });

  test("AC-6.2: a look-back that is not a number falls back to its default", () => {
    const result = read({ commitLookback: "lots", sessionLookbackMinutes: null });

    expect(result.settings.commitLookback).toBe(2);
    expect(result.settings.sessionLookbackMinutes).toBe(60);
    expect(result.clamped).toEqual([]);
  });
});

describe("FR-10, FR-11 Theme and toggle settings (core)", () => {
  test("AC-11.1: lingr.enabled defaults to true", () => {
    expect(read({}).settings.enabled).toBe(true);
    expect(read({ enabled: false }).settings.enabled).toBe(false);
  });

  test.each(["auto", "light", "dark", "time"])("AC-10.1: lingr.theme accepts %s", (theme) => {
    expect(read({ theme }).settings.theme).toBe(theme);
  });

  test("AC-10.1: lingr.theme defaults to auto, also for an unknown value", () => {
    expect(read({}).settings.theme).toBe("auto");
    expect(read({ theme: "neon" }).settings.theme).toBe("auto");
  });

  test("AC-10.3: lingr.dayStart and lingr.nightStart default to 07:00 and 19:00, in minutes", () => {
    expect(read({}).settings).toMatchObject({ dayStart: 7 * 60, nightStart: 19 * 60 });
  });

  test("AC-10.3: day and night starts are read as HH:MM, and invalid times use the defaults", () => {
    expect(read({ dayStart: "6:30", nightStart: "21:05" }).settings).toMatchObject({
      dayStart: 6 * 60 + 30,
      nightStart: 21 * 60 + 5,
    });
    expect(read({ dayStart: "25:00", nightStart: "noon" }).settings).toMatchObject({
      dayStart: 7 * 60,
      nightStart: 19 * 60,
    });
    expect(read({ dayStart: "07:60", nightStart: 7 }).settings).toMatchObject({
      dayStart: 7 * 60,
      nightStart: 19 * 60,
    });
  });

  test("S-4: lingr.exclude is a list of strings; other entries are dropped", () => {
    expect(read({}).settings.exclude).toEqual([]);
    expect(read({ exclude: ["*.log", 3, "tmp/**"] }).settings.exclude).toEqual(["*.log", "tmp/**"]);
    expect(read({ exclude: "*.log" }).settings.exclude).toEqual([]);
  });

  test("AC-6.1: the defaults of every setting, the look-backs included", () => {
    expect(DEFAULT_SETTINGS).toEqual({
      enabled: true,
      sessionLookbackMinutes: 60,
      commitLookback: 2,
      theme: "auto",
      dayStart: 420,
      nightStart: 1140,
      exclude: [],
      colors: {},
    });
  });
});

describe("D-7 Color settings (core)", () => {
  test("D-7: lingr.colors.incoming, beingRemoved and ghost are unset by default", () => {
    expect(readSettings(() => undefined).settings.colors).toEqual({});
    expect(DEFAULT_SETTINGS.colors).toEqual({});
  });

  test("D-7: a color is a #RRGGBB hex value", () => {
    const values: Record<string, unknown> = {
      "colors.incoming": "#0A0B0C",
      "colors.beingRemoved": "#abcdef",
      "colors.ghost": "",
    };
    const read = readSettings((key) => values[key]);
    expect(read.settings.colors).toEqual({ incoming: "#0A0B0C", removing: "#abcdef" });
    expect(read.invalidColors).toEqual([]);
  });

  test("D-7: a value that is not a #RRGGBB color is ignored and reported", () => {
    const values: Record<string, unknown> = {
      "colors.incoming": "blue",
      "colors.beingRemoved": "#abc",
      "colors.ghost": 7,
    };
    const read = readSettings((key) => values[key]);
    expect(read.settings.colors).toEqual({});
    expect(read.invalidColors).toEqual(["colors.incoming", "colors.beingRemoved", "colors.ghost"]);
  });
});
