// Palettes (FR-10, D-7): blue incoming, orange being removed, purple ghosts, chosen by
// lingr.theme, VS Code's theme kind and, for `time`, the time of day.
import type { Theme } from "./settings";

export interface Palette {
  incoming: string;
  removing: string;
  ghost: string;
}

/** D-7. Every text color reaches 4.5:1 on the reference backgrounds below (AC-10.5). */
export const PALETTES: Record<"light" | "dark", Palette> = {
  light: { incoming: "#0969DA", removing: "#953800", ghost: "#6639BA" },
  dark: { incoming: "#58A6FF", removing: "#FFA657", ghost: "#D2A8FF" },
};

/** D-7: colors the user set through `lingr.colors.*`, each replacing the palette's own. */
export type ColorOverrides = Partial<Palette>;

/** A light or dark palette with the user's overrides applied (D-7). */
export function colorsFor(name: "light" | "dark", overrides: ColorOverrides): Palette {
  return {
    incoming: overrides.incoming ?? PALETTES[name].incoming,
    removing: overrides.removing ?? PALETTES[name].removing,
    ghost: overrides.ghost ?? PALETTES[name].ghost,
  };
}

/** Editor backgrounds of VS Code's default light and dark themes (Light+, Dark+, Dark Modern). */
export const REFERENCE_BACKGROUNDS: Record<"light" | "dark", string[]> = {
  light: ["#FFFFFF"],
  dark: ["#1E1E1E", "#1F1F1F"],
};

/** VS Code's color theme kinds. */
export type ThemeKind = "light" | "dark" | "highContrast" | "highContrastLight";

/** A palette above, or the editor's own high-contrast colors (AC-10.6). */
export type PaletteName = "light" | "dark" | "highContrast";

export interface PaletteChoice {
  theme: Theme;
  kind: ThemeKind;
  /** The local time of day, in minutes after midnight. */
  minute: number;
  dayStart: number;
  nightStart: number;
}

export function choosePalette({
  theme,
  kind,
  minute,
  dayStart,
  nightStart,
}: PaletteChoice): PaletteName {
  // AC-10.6: a high-contrast theme's own colors win over any palette.
  if (kind === "highContrast" || kind === "highContrastLight") return "highContrast";
  if (theme === "light" || theme === "dark") return theme;
  if (theme === "auto") return kind;
  // AC-10.3: a day that starts after the night start runs past midnight.
  const day =
    dayStart <= nightStart
      ? dayStart === nightStart || (minute >= dayStart && minute < nightStart)
      : minute >= dayStart || minute < nightStart;
  return day ? "light" : "dark";
}

const channels = (hex: string): [number, number, number] => [
  parseInt(hex.slice(1, 3), 16) / 255,
  parseInt(hex.slice(3, 5), 16) / 255,
  parseInt(hex.slice(5, 7), 16) / 255,
];

/** WCAG 2 relative luminance of a `#RRGGBB` color. */
function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((c) =>
    c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
  ) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2 contrast ratio between two `#RRGGBB` colors, from 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

/** Hue of a `#RRGGBB` color, in degrees from 0 to 360; 0 for a gray. */
export function hue(hex: string): number {
  const [r, g, b] = channels(hex);
  const max = Math.max(r, g, b);
  const range = max - Math.min(r, g, b);
  if (range === 0) return 0;
  const sector =
    max === r ? (g - b) / range : max === g ? (b - r) / range + 2 : (r - g) / range + 4;
  return (sector * 60 + 360) % 360;
}
