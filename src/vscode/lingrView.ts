// The Lingr view (FR-9, D-2): a read-only `lingr:` document beside the editor, holding the
// file with its being-removed lines and ghosts written in place, colored by decorations.
import * as vscode from "vscode";
import { describeMark } from "../core/attribution/describe";
import { splitLines } from "../core/diff/diff";
import { renamedPath } from "../core/view/rename";
import { learnedRevealOffset } from "../core/view/scroll";
import { colorsFor, type PaletteName } from "../core/palette";
import type { Settings } from "../core/settings";
import {
  ageLabel,
  barWeight,
  lineMapping,
  realLineOf,
  renderLingrView,
  type ViewDocument,
  viewLineOf,
} from "../core/view/document";
import { decorationType, HIGH_CONTRAST, incomingStyle, type Look, sameLook } from "./decorations";
import type { Surface } from "./surface";

export const VIEW_SCHEME = "lingr";
export const OPEN_VIEW = "lingr.openView";

/**
 * After Lingr scrolls an editor to follow the other, its own scroll events are its echo until
 * none has come for this long; then Lingr checks where it landed (AC-9.3).
 */
const ECHO_MS = 250;

/** What one view line looks like, for the tests: its kind and gutter label. */
export interface ViewLineReport {
  kind: "header" | "real" | "incoming" | "removing" | "ghost";
  label?: string;
  weight?: number;
  bar?: "solid" | "dashed";
}

/** The text colors the view uses: hex colors, or theme color IDs in high contrast. */
export interface ViewStyle {
  palette: PaletteName;
  removing: string;
  /** Being-removed lines are struck through (AC-2.1). */
  removingDecoration: "line-through";
  ghost: string;
}

export function viewStyle({ palette, colors }: Look): ViewStyle {
  const text =
    palette === "highContrast"
      ? { removing: HIGH_CONTRAST.text, ghost: HIGH_CONTRAST.text }
      : (({ removing, ghost }) => ({ removing, ghost }))(colorsFor(palette, colors));
  return { palette, ...text, removingDecoration: "line-through" };
}

export interface LingrViewOptions {
  surface: Surface;
  settings: () => Settings;
  look: () => Look;
  /** Opens the look-back quick pick (the header line's control). */
  setLookback: () => Promise<void>;
  report: (error: unknown) => void;
  now?: () => number;
}

/** The view's URI for a source file: same folder, tab titled "name · Lingr". */
export function viewUriFor(source: vscode.Uri): vscode.Uri {
  return vscode.Uri.from({
    scheme: VIEW_SCHEME,
    path: `${source.path} · Lingr`,
    query: source.toString(),
  });
}

export function sourceOf(view: vscode.Uri): vscode.Uri {
  return vscode.Uri.parse(view.query);
}

/** Where `source` is after `oldUri`, the file or a folder holding it, became `newUri`. */
function renamedTo(
  source: vscode.Uri,
  oldUri: vscode.Uri,
  newUri: vscode.Uri,
): vscode.Uri | undefined {
  if (source.scheme !== oldUri.scheme || source.authority !== oldUri.authority) return undefined;
  const path = renamedPath(source.path, oldUri.path, newUri.path);
  return path === undefined ? undefined : newUri.with({ path });
}

export class LingrView
  implements vscode.TextDocumentContentProvider, vscode.HoverProvider, vscode.Disposable
{
  readonly #options: LingrViewOptions;
  readonly #changed = new vscode.EventEmitter<vscode.Uri>();
  readonly onDidChange = this.#changed.event;
  /** The last rendering of each view, by view URI. */
  readonly #docs = new Map<string, ViewDocument>();
  readonly #styles: ViewStyles;
  /**
   * Editors Lingr just scrolled: the line it scrolled them to, and the check of where they
   * landed, which waits until their scroll events stop.
   */
  readonly #scrolling = new Map<
    vscode.TextEditor,
    { line: number; retried: boolean; settle: ReturnType<typeof setTimeout> }
  >();
  /** Per view: its source's unsaved lines mapped to the lines the view shows, and back. */
  readonly #mappings = new Map<
    string,
    { doc: ViewDocument; version: number; toShown: number[]; toLive: number[] }
  >();
  /**
   * How far below the top a reveal "at top" leaves its line: VS Code may keep a few lines of
   * context above it. Learned from where scrolled editors land.
   */
  #revealOffset = 0;
  readonly #disposables: { dispose(): unknown }[] = [];
  /** For the tests: the lines each kind of line was last painted on, by view URI. */
  readonly #painted = new Map<string, Painted>();
  /** For the tests: lines whose attribution a click showed, and header clicks. */
  readonly clicks: { attribution: number[]; lookback: number } = { attribution: [], lookback: 0 };

  constructor(options: LingrViewOptions) {
    this.#options = options;
    this.#styles = new ViewStyles(options.look());
    this.#disposables.push(
      this.#styles,
      vscode.workspace.onDidChangeTextDocument((event) => {
        if (event.document.uri.scheme !== VIEW_SCHEME) return;
        // AC-9.6: VS Code keeps users from typing in the view, but an extension can still edit
        // it through the API. Such an edit is undone by serving the view's text again.
        const rendered = this.#docs.get(event.document.uri.toString())?.text;
        if (rendered !== undefined && event.document.getText() !== rendered) {
          this.#changed.fire(event.document.uri);
          return;
        }
        this.#paintDocument(event.document);
      }),
      vscode.window.onDidChangeVisibleTextEditors(() => {
        this.#paintAll();
      }),
      vscode.window.onDidChangeTextEditorSelection((event) => {
        this.#selected(event);
      }),
      vscode.window.onDidChangeTextEditorVisibleRanges((event) => {
        this.#scrolled(event.textEditor);
      }),
      vscode.workspace.onDidRenameFiles((event) => {
        void this.#renamed(event.files).catch(options.report);
      }),
    );
  }

  /** AC-9.1: opens the view of the active file beside it. */
  async open(): Promise<void> {
    const source = vscode.window.activeTextEditor;
    if (source?.document.uri.scheme !== "file") {
      void vscode.window.showInformationMessage("Lingr: open a file to see its Lingr view.");
      return;
    }
    await this.#show(source.document, vscode.ViewColumn.Beside);
  }

  /** Shows the view of `source` in `column`, without taking the focus. */
  async #show(source: vscode.TextDocument, column: vscode.ViewColumn): Promise<void> {
    if (this.#options.surface.shown(source.uri) === undefined) {
      await this.#options.surface.refresh(source, "open");
    }
    let document = await vscode.workspace.openTextDocument(viewUriFor(source.uri));
    if (document.languageId !== source.languageId) {
      document = await vscode.languages.setTextDocumentLanguage(document, source.languageId);
    }
    await vscode.window.showTextDocument(document, {
      viewColumn: column,
      preview: false,
      preserveFocus: true,
    });
    this.#paintDocument(document);
  }

  /**
   * AC-9.2: a file renamed in the editor, or inside a renamed folder, takes its open views
   * with it: each is replaced, in its place, by the view of the file's new name.
   */
  async #renamed(files: readonly { oldUri: vscode.Uri; newUri: vscode.Uri }[]): Promise<void> {
    for (const group of vscode.window.tabGroups.all) {
      for (const tab of group.tabs) {
        const view = tab.input instanceof vscode.TabInputText ? tab.input.uri : undefined;
        if (view?.scheme !== VIEW_SCHEME) continue;
        const source = sourceOf(view);
        const moved = files
          .map(({ oldUri, newUri }) => renamedTo(source, oldUri, newUri))
          .find((uri) => uri !== undefined);
        if (moved === undefined) continue;
        await vscode.window.tabGroups.close(tab, true);
        const document = await vscode.workspace.openTextDocument(moved).then(
          (opened) => opened,
          () => undefined,
        );
        if (document !== undefined) await this.#show(document, group.viewColumn);
      }
    }
  }

  provideTextDocumentContent(uri: vscode.Uri): string {
    const source = sourceOf(uri);
    const settings = this.#options.settings();
    const shown = this.#options.surface.shown(source);
    const sourceDocument = vscode.workspace.textDocuments.find(
      (d) => d.uri.toString() === source.toString(),
    );
    const doc = renderLingrView({
      lines: shown?.lines ?? sourceDocument?.getText().split(/\r?\n/) ?? [],
      incoming: shown?.incoming ?? [],
      marks: shown?.marks ?? [],
      sessionLookbackMinutes: settings.sessionLookbackMinutes,
      commitLookback: settings.commitLookback,
    });
    const previous = this.#docs.get(uri.toString());
    this.#docs.set(uri.toString(), doc);
    // VS Code reports a change only when the text changes. A line can change kind and keep
    // its text, as when a line in the file starts being removed: such a view is painted now.
    if (previous?.text === doc.text) {
      for (const editor of this.#editorsOf(uri)) this.#paint(editor);
    }
    return doc.text;
  }

  /** The source file was worked out again (or settings changed): its views follow. */
  sourceChanged(source: vscode.Uri): void {
    const view = viewUriFor(source).toString();
    if (vscode.workspace.textDocuments.some((d) => d.uri.toString() === view)) {
      this.#changed.fire(viewUriFor(source));
    }
  }

  /** Every open view is rendered again, as after a look-back change (AC-9.4). */
  allChanged(): void {
    for (const document of vscode.workspace.textDocuments) {
      if (document.uri.scheme === VIEW_SCHEME) this.#changed.fire(document.uri);
    }
  }

  setLook(look: Look): void {
    if (this.#styles.setLook(look)) this.#paintAll();
  }

  get style(): ViewStyle {
    return this.#styles.style;
  }

  /** What each line of a view shows, for the tests. */
  report(uri: vscode.Uri): ViewLineReport[] | undefined {
    const doc = this.#docs.get(uri.toString());
    if (doc === undefined) return undefined;
    const now = this.#now();
    const lookback = this.#options.settings().sessionLookbackMinutes;
    return doc.lines.map((line): ViewLineReport => {
      if (line.kind === "header") return { kind: "header" };
      if (line.kind === "real") return { kind: line.incoming ? "incoming" : "real" };
      const label = ageLabel(line.mark, now);
      return {
        kind: line.kind,
        ...(label === undefined ? {} : { label }),
        weight: barWeight(line.mark, now, lookback),
        bar: barKind(line),
      };
    });
  }

  /** AC-9.5: the attribution of a view line. */
  provideHover(document: vscode.TextDocument, position: vscode.Position): vscode.Hover | undefined {
    const text = this.#attribution(document.uri, position.line);
    if (text === undefined) return undefined;
    const markdown = new vscode.MarkdownString();
    markdown.appendText(text.join("\n"));
    return new vscode.Hover(markdown, new vscode.Range(position.line, 0, position.line, 0));
  }

  #attribution(uri: vscode.Uri, line: number): string[] | undefined {
    const entry = this.#docs.get(uri.toString())?.lines[line];
    if (entry === undefined) return undefined;
    if (entry.kind === "header") return ["Click to change how far back Lingr shows ghosts."];
    if (entry.kind === "real") {
      return entry.incoming
        ? ["Incoming: added since the last commit, not committed yet"]
        : undefined;
    }
    return describeMark(entry.mark, this.#now());
  }

  /** A click on the header opens the look-back controls; on a marked line, its attribution. */
  #selected(event: vscode.TextEditorSelectionChangeEvent): void {
    const editor = event.textEditor;
    if (editor.document.uri.scheme !== VIEW_SCHEME) return;
    if (event.kind === vscode.TextEditorSelectionChangeKind.Keyboard) return;
    if (event.kind === undefined) return;
    const [selection] = event.selections;
    if (selection === undefined || !selection.isEmpty || event.selections.length > 1) return;
    const line = selection.active.line;
    if (line === 0) {
      this.clicks.lookback += 1;
      void this.#options.setLookback().catch(this.#options.report);
      return;
    }
    if (this.#attribution(editor.document.uri, line) === undefined) return;
    this.clicks.attribution.push(line);
    void vscode.commands.executeCommand("editor.action.showHover");
  }

  /** AC-9.3: a scroll in a source or its view brings the other to the same real line. */
  #scrolled(editor: vscode.TextEditor): void {
    const scrolling = this.#scrolling.get(editor);
    if (scrolling !== undefined) {
      // Lingr's own scroll, still moving: look once it stops (AC-9.3).
      clearTimeout(scrolling.settle);
      scrolling.settle = setTimeout(() => {
        this.#landed(editor);
      }, ECHO_MS);
      return;
    }
    const top = editor.visibleRanges[0]?.start.line;
    if (top === undefined) return;
    const uri = editor.document.uri;
    if (uri.scheme === VIEW_SCHEME) {
      const doc = this.#docs.get(uri.toString());
      if (doc === undefined) return;
      const shown = realLineOf(doc, top);
      for (const other of this.#editorsOf(sourceOf(uri))) {
        const mapping = this.#mapping(uri, doc, other.document);
        this.#scrollTo(other, mapping?.toLive[shown] ?? shown);
      }
    } else if (uri.scheme === "file") {
      const view = viewUriFor(uri);
      const doc = this.#docs.get(view.toString());
      if (doc === undefined) return;
      const shown = this.#mapping(view, doc, editor.document)?.toShown[top] ?? top;
      for (const other of this.#editorsOf(view)) this.#scrollTo(other, viewLineOf(doc, shown));
    }
  }

  /**
   * AC-9.3: the view shows the file as last worked out, the source editor may hold unsaved
   * edits: lines are mapped between the two, once per edit. Undefined when they are the same.
   */
  #mapping(
    view: vscode.Uri,
    doc: ViewDocument,
    source: vscode.TextDocument,
  ): { toShown: number[]; toLive: number[] } | undefined {
    const key = view.toString();
    const cached = this.#mappings.get(key);
    if (cached?.doc === doc && cached.version === source.version) return cached;
    const viewText = splitLines(doc.text);
    const shown = doc.lines.flatMap((line, index) =>
      line.kind === "real" ? [viewText[index] ?? ""] : [],
    );
    const live = splitLines(source.getText());
    const same = shown.length === live.length && shown.every((line, i) => line === live[i]);
    const mapping = {
      doc,
      version: source.version,
      toShown: same ? live.map((_, i) => i) : lineMapping(live, shown),
      toLive: same ? shown.map((_, i) => i) : lineMapping(shown, live),
    };
    this.#mappings.set(key, mapping);
    return mapping;
  }

  #scrollTo(editor: vscode.TextEditor, line: number, retried = false): void {
    const pending = this.#scrolling.get(editor);
    if (editor.visibleRanges[0]?.start.line === line) {
      // Already there, but still settling from an earlier target: this one replaces it.
      if (pending !== undefined) Object.assign(pending, { line, retried });
      return;
    }
    clearTimeout(pending?.settle);
    this.#scrolling.set(editor, {
      line,
      retried,
      settle: setTimeout(() => {
        this.#landed(editor);
      }, ECHO_MS),
    });
    const reveal = Math.max(0, line + this.#revealOffset);
    editor.revealRange(new vscode.Range(reveal, 0, reveal, 0), vscode.TextEditorRevealType.AtTop);
  }

  /** Lingr's scroll has stopped: corrects it once if the editor landed elsewhere. */
  #landed(editor: vscode.TextEditor): void {
    const target = this.#scrolling.get(editor);
    if (target === undefined) return;
    this.#scrolling.delete(editor);
    const top = editor.visibleRanges[0]?.start.line;
    if (top === undefined || top === target.line || target.retried) return;
    const learned = learnedRevealOffset(this.#revealOffset, {
      target: target.line,
      top,
      bottom: editor.visibleRanges.at(-1)?.end.line ?? 0,
      lastLine: editor.document.lineCount - 1,
    });
    // An editor at its first or last line could not go further: it is left where it is.
    if (learned === this.#revealOffset) return;
    this.#revealOffset = learned;
    this.#scrollTo(editor, target.line, true);
  }

  #editorsOf(uri: vscode.Uri): vscode.TextEditor[] {
    return vscode.window.visibleTextEditors.filter(
      (editor) => editor.document.uri.toString() === uri.toString(),
    );
  }

  #paintAll(): void {
    for (const editor of vscode.window.visibleTextEditors) {
      if (editor.document.uri.scheme === VIEW_SCHEME) this.#paint(editor);
    }
  }

  #paintDocument(document: vscode.TextDocument): void {
    for (const editor of this.#editorsOf(document.uri)) this.#paint(editor);
  }

  #paint(editor: vscode.TextEditor): void {
    const doc = this.#docs.get(editor.document.uri.toString());
    if (doc === undefined) return;
    const painted = this.#styles.paint(
      editor,
      doc,
      this.#now(),
      this.#options.settings().sessionLookbackMinutes,
    );
    this.#painted.set(editor.document.uri.toString(), painted);
  }

  /** The lines each kind of line was last painted on in a view, for the tests. */
  painted(uri: vscode.Uri): Painted | undefined {
    return this.#painted.get(uri.toString());
  }

  #now(): number {
    return (this.#options.now ?? Date.now)();
  }

  dispose(): void {
    for (const disposable of this.#disposables.splice(0)) disposable.dispose();
    for (const { settle } of this.#scrolling.values()) clearTimeout(settle);
    this.#scrolling.clear();
    this.#mappings.clear();
    this.#changed.dispose();
    this.#docs.clear();
    this.#painted.clear();
  }
}

function barKind(line: { kind: "removing" | "ghost"; mark: { attribution?: { kind: string } } }) {
  return line.kind === "ghost" && line.mark.attribution?.kind === "session" ? "dashed" : "solid";
}

type Kinds = "header" | "incoming" | "removing" | "ghost";

/** The lines each kind of line is painted on. */
export type Painted = Readonly<Record<Kinds, readonly number[]>>;

/** The view's decoration types for one palette; gutter labels are made as they are needed. */
class ViewStyles implements vscode.Disposable {
  #look: Look;
  #fixed: Record<Kinds, vscode.TextEditorDecorationType>;
  readonly #gutters = new Map<string, vscode.TextEditorDecorationType>();

  constructor(look: Look) {
    this.#look = look;
    this.#fixed = this.#create();
  }

  get style(): ViewStyle {
    return viewStyle(this.#look);
  }

  /** Returns whether the palette or colors changed. */
  setLook(look: Look): boolean {
    if (sameLook(look, this.#look)) return false;
    this.#disposeTypes();
    this.#look = look;
    this.#fixed = this.#create();
    return true;
  }

  paint(editor: vscode.TextEditor, doc: ViewDocument, now: number, lookback: number): Painted {
    const ranges: Record<Kinds, vscode.Range[]> = {
      header: [],
      incoming: [],
      removing: [],
      ghost: [],
    };
    const gutters = new Map<vscode.TextEditorDecorationType, vscode.Range[]>();
    for (const type of this.#gutters.values()) gutters.set(type, []);
    doc.lines.forEach((line, index) => {
      const range = new vscode.Range(index, 0, index, 0);
      if (line.kind === "header") ranges.header.push(range);
      else if (line.kind === "real") {
        if (line.incoming) ranges.incoming.push(range);
      } else {
        ranges[line.kind].push(range);
        const gutter = this.#gutter(
          line.kind === "removing" ? "removing" : barKind(line),
          ageLabel(line.mark, now) ?? "",
          barWeight(line.mark, now, lookback),
        );
        const list = gutters.get(gutter) ?? [];
        list.push(range);
        gutters.set(gutter, list);
      }
    });
    for (const [key, type] of Object.entries(this.#fixed) as [
      Kinds,
      vscode.TextEditorDecorationType,
    ][]) {
      editor.setDecorations(type, ranges[key]);
    }
    for (const [type, list] of gutters) editor.setDecorations(type, list);
    const lines = (list: vscode.Range[]) => list.map((range) => range.start.line);
    return {
      header: lines(ranges.header),
      incoming: lines(ranges.incoming),
      removing: lines(ranges.removing),
      ghost: lines(ranges.ghost),
    };
  }

  #create(): Record<Kinds, vscode.TextEditorDecorationType> {
    const style = viewStyle(this.#look);
    const color = (value: string): string | vscode.ThemeColor =>
      this.#look.palette === "highContrast" ? new vscode.ThemeColor(value) : value;
    return {
      header: vscode.window.createTextEditorDecorationType({
        isWholeLine: true,
        fontWeight: "bold",
        color: new vscode.ThemeColor("textLink.foreground"),
        borderStyle: "solid",
        borderWidth: "0 0 1px 0",
        borderColor: new vscode.ThemeColor("editorWidget.border"),
      }),
      // Incoming lines look as they do in the editor: a solid bar and a tint.
      incoming: decorationType(incomingStyle(this.#look)),
      removing: vscode.window.createTextEditorDecorationType({
        isWholeLine: true,
        color: color(style.removing),
        textDecoration: style.removingDecoration,
      }),
      ghost: vscode.window.createTextEditorDecorationType({
        isWholeLine: true,
        color: color(style.ghost),
        fontStyle: "italic",
      }),
    };
  }

  /** A gutter bar (solid or dashed, 1 to 3 px, lighter when thinner) with the age label. */
  #gutter(bar: "solid" | "dashed" | "removing", label: string, weight: number) {
    const key = `${bar}|${label}|${String(weight)}`;
    let type = this.#gutters.get(key);
    if (type !== undefined) return type;
    const fill = this.#gutterColor(bar === "removing" ? "removing" : "ghost");
    const opacity = weight === 3 ? 1 : weight === 2 ? 0.7 : 0.45;
    const rects =
      bar === "dashed"
        ? [0, 5, 10, 15].map(
            (y) => `<rect x="0" y="${String(y)}" width="${String(weight)}" height="3"/>`,
          )
        : [`<rect x="0" y="0" width="${String(weight)}" height="18"/>`];
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="26" height="18" fill="${fill}">` +
      `<g opacity="${String(opacity)}">${rects.join("")}</g>` +
      `<text x="5" y="13" font-family="sans-serif" font-size="10">${escapeXml(label)}</text></svg>`;
    type = vscode.window.createTextEditorDecorationType({
      gutterIconPath: vscode.Uri.parse(`data:image/svg+xml;utf8,${encodeURIComponent(svg)}`),
      gutterIconSize: "contain",
    });
    this.#gutters.set(key, type);
    return type;
  }

  #gutterColor(kind: "removing" | "ghost"): string {
    const { palette, colors } = this.#look;
    if (palette !== "highContrast") return colorsFor(palette, colors)[kind];
    // A gutter image cannot use theme colors: white on dark high contrast, black on light.
    return vscode.window.activeColorTheme.kind === vscode.ColorThemeKind.HighContrastLight
      ? "#000000"
      : "#FFFFFF";
  }

  #disposeTypes(): void {
    for (const type of Object.values(this.#fixed)) type.dispose();
    for (const type of this.#gutters.values()) type.dispose();
    this.#gutters.clear();
  }

  dispose(): void {
    this.#disposeTypes();
  }
}

function escapeXml(text: string): string {
  return text.replace(/[<>&"]/g, (c) => `&#${String(c.charCodeAt(0))};`);
}
