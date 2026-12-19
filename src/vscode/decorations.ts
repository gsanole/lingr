// Incoming-line decorations (FR-1) in the chosen palette (FR-10): a solid gutter bar and an
// 8% background tint, or the editor's own colors in high-contrast themes (AC-10.6).
import * as vscode from "vscode";
import { type ColorOverrides, colorsFor, type PaletteName } from "../core/palette";

/** The palette in use and the user's `lingr.colors.*` overrides (FR-10, D-7). */
export interface Look {
  palette: PaletteName;
  colors: ColorOverrides;
}

/** Whether two looks paint the same. */
export const sameLook = (a: Look, b: Look): boolean =>
  a.palette === b.palette && JSON.stringify(a.colors) === JSON.stringify(b.colors);

/** 8% opacity, as two hex digits (D-7). */
const TINT = "14";

/** The editor's own colors used in high-contrast themes (AC-10.6). */
export const HIGH_CONTRAST = {
  incoming: "editorGutter.addedBackground",
  overview: "editorOverviewRuler.addedForeground",
  /** Ghost and being-removed text in the Lingr view: italics and strikethrough tell them apart. */
  text: "editor.foreground",
} as const;

/** What the incoming decoration looks like: hex colors, or theme color IDs in high contrast. */
export interface IncomingStyle {
  palette: PaletteName;
  bar: string;
  tint: string | undefined;
}

/** High contrast keeps the editor's own colors, overrides or not (AC-10.6). */
export function incomingStyle({ palette, colors }: Look): IncomingStyle {
  if (palette === "highContrast") {
    return { palette, bar: HIGH_CONTRAST.incoming, tint: undefined };
  }
  const color = colorsFor(palette, colors).incoming;
  return { palette, bar: color, tint: `${color}${TINT}` };
}

export function decorationType(style: IncomingStyle): vscode.TextEditorDecorationType {
  if (style.tint === undefined) {
    return vscode.window.createTextEditorDecorationType({
      isWholeLine: true,
      borderStyle: "solid",
      borderWidth: "0 0 0 3px",
      borderColor: new vscode.ThemeColor(style.bar),
      overviewRulerColor: new vscode.ThemeColor(HIGH_CONTRAST.overview),
      overviewRulerLane: vscode.OverviewRulerLane.Left,
    });
  }
  const bar =
    `<svg xmlns="http://www.w3.org/2000/svg" width="6" height="18">` +
    `<rect x="1" width="3" height="18" fill="${style.bar}"/></svg>`;
  return vscode.window.createTextEditorDecorationType({
    isWholeLine: true,
    backgroundColor: style.tint,
    gutterIconPath: vscode.Uri.parse(`data:image/svg+xml;utf8,${encodeURIComponent(bar)}`),
    gutterIconSize: "contain",
    overviewRulerColor: style.bar,
    overviewRulerLane: vscode.OverviewRulerLane.Left,
  });
}

export class Decorations implements vscode.Disposable {
  #look: Look;
  #style: IncomingStyle;
  #type: vscode.TextEditorDecorationType;
  /** The incoming lines last set on each editor. */
  readonly #applied = new Map<vscode.TextEditor, readonly number[]>();

  constructor(look: Look) {
    this.#look = look;
    this.#style = incomingStyle(look);
    this.#type = decorationType(this.#style);
  }

  get style(): IncomingStyle {
    return this.#style;
  }

  /** Switches palette or colors without a reload, repainting every visible editor (AC-10.2). */
  setLook(look: Look): void {
    if (sameLook(look, this.#look)) return;
    this.#look = look;
    this.#type.dispose();
    this.#style = incomingStyle(look);
    this.#type = decorationType(this.#style);
    for (const [editor, lines] of this.#visible()) this.apply(editor, lines);
  }

  apply(editor: vscode.TextEditor, lines: readonly number[]): void {
    const last = editor.document.lineCount - 1;
    const ranges = lines
      .filter((line) => line <= last)
      .map((line) => new vscode.Range(line, 0, line, 0));
    editor.setDecorations(this.#type, ranges);
    this.#applied.set(editor, lines);
  }

  /** The incoming lines set on a visible editor of `uri`, if any. */
  applied(uri: vscode.Uri): readonly number[] | undefined {
    for (const [editor, lines] of this.#visible()) {
      if (editor.document.uri.toString() === uri.toString()) return lines;
    }
    return undefined;
  }

  /** Forgets editors that are no longer visible. */
  prune(): void {
    const visible = new Set(vscode.window.visibleTextEditors);
    for (const editor of this.#applied.keys()) {
      if (!visible.has(editor)) this.#applied.delete(editor);
    }
  }

  #visible(): [vscode.TextEditor, readonly number[]][] {
    this.prune();
    return [...this.#applied];
  }

  dispose(): void {
    this.#type.dispose();
    this.#applied.clear();
  }
}
