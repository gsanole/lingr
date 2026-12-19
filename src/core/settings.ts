// Lingr's settings, read and checked (FR-6, FR-10, FR-11, S-4, D-7).
import type { ColorOverrides } from "./palette";

export type Theme = "auto" | "light" | "dark" | "time";

export interface Settings {
  /** `lingr.enabled` (AC-11.1). */
  enabled: boolean;
  /** `lingr.sessionLookbackMinutes`, 0 to 1440 (AC-6.1). */
  sessionLookbackMinutes: number;
  /** `lingr.commitLookback`, 0 to 10 (AC-6.2). */
  commitLookback: number;
  /** `lingr.theme` (AC-10.1). */
  theme: Theme;
  /** `lingr.dayStart` and `lingr.nightStart`, as minutes after midnight (AC-10.3). */
  dayStart: number;
  nightStart: number;
  /** `lingr.exclude` (S-4). */
  exclude: string[];
  /** `lingr.colors.incoming`, `lingr.colors.beingRemoved`, `lingr.colors.ghost` (D-7). */
  colors: ColorOverrides;
}

export const DEFAULT_SETTINGS: Settings = {
  enabled: true,
  sessionLookbackMinutes: 60,
  commitLookback: 2,
  theme: "auto",
  dayStart: 7 * 60,
  nightStart: 19 * 60,
  exclude: [],
  colors: {},
};

/** D-7: each `lingr.colors.*` key and the palette color it replaces. */
export const COLOR_KEYS = {
  "colors.incoming": "incoming",
  "colors.beingRemoved": "removing",
  "colors.ghost": "ghost",
} as const;

type ColorKey = keyof typeof COLOR_KEYS;

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

const RANGES = {
  sessionLookbackMinutes: { min: 0, max: 1440 },
  commitLookback: { min: 0, max: 10 },
} as const;

const THEMES: readonly Theme[] = ["auto", "light", "dark", "time"];

export interface ReadSettings {
  settings: Settings;
  /** The look-back settings whose value was outside its range and was clamped. */
  clamped: (keyof typeof RANGES)[];
  /** The `lingr.colors.*` settings set to something other than a #RRGGBB color (D-7). */
  invalidColors: ColorKey[];
}

/** Reads the settings through `get` (the value of `lingr.<key>`), checking each value. */
export function readSettings(get: (key: string) => unknown): ReadSettings {
  const clamped: ReadSettings["clamped"] = [];
  const lookback = (key: keyof typeof RANGES): number => {
    const value = get(key);
    if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_SETTINGS[key];
    const { min, max } = RANGES[key];
    const whole = Math.floor(value);
    if (whole < min || whole > max) clamped.push(key);
    return Math.min(max, Math.max(min, whole));
  };
  const theme = get("theme");
  const exclude = get("exclude");
  const settings: Settings = {
    enabled: get("enabled") !== false,
    sessionLookbackMinutes: lookback("sessionLookbackMinutes"),
    commitLookback: lookback("commitLookback"),
    theme: THEMES.find((t) => t === theme) ?? DEFAULT_SETTINGS.theme,
    dayStart: minutes(get("dayStart")) ?? DEFAULT_SETTINGS.dayStart,
    nightStart: minutes(get("nightStart")) ?? DEFAULT_SETTINGS.nightStart,
    exclude: Array.isArray(exclude)
      ? exclude.filter((p): p is string => typeof p === "string")
      : [],
    colors: {},
  };
  const invalidColors: ColorKey[] = [];
  for (const key of Object.keys(COLOR_KEYS) as ColorKey[]) {
    const value = get(key);
    // Unset, or set to the empty default: the palette's own color.
    if (value === undefined || value === null || value === "") continue;
    if (typeof value === "string" && HEX_COLOR.test(value)) {
      settings.colors[COLOR_KEYS[key]] = value;
    } else {
      invalidColors.push(key);
    }
  }
  return { settings, clamped, invalidColors };
}

/** `HH:MM` as minutes after midnight; undefined when it is not a time of day. */
function minutes(value: unknown): number | undefined {
  if (typeof value !== "string") return undefined;
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (match === null) return undefined;
  const hours = Number(match[1]);
  const mins = Number(match[2]);
  if (hours > 23 || mins > 59) return undefined;
  return hours * 60 + mins;
}
