// Removal markers (FR-8): one CodeLens above the line after each place lines were removed,
// a hover with their attribution (FR-7), and a peek window listing them (AC-8.3). None of
// them edit the document or shift its lines (AC-8.4). Everything shown comes from what the
// last refresh found, so VS Code asking again while the user types runs no git (P-1).
import { basename } from "node:path";
import * as vscode from "vscode";
import { describeMark, lensTitle } from "../core/attribution/describe";
import { lensGroups, type LensGroup, type Mark } from "../core/surface/marks";

export const SHOW_REMOVED = "lingr.showRemoved";
export const PEEK_SCHEME = "lingr-removed";

export interface MarkSource {
  /** The removed lines last found for a document; undefined when Lingr shows nothing. */
  marks(uri: vscode.Uri): readonly Mark[] | undefined;
}

export class RemovedLines
  implements vscode.CodeLensProvider, vscode.HoverProvider, vscode.TextDocumentContentProvider
{
  readonly #source: MarkSource;
  readonly #now: () => number;
  readonly #changed = new vscode.EventEmitter<void>();
  readonly onDidChangeCodeLenses = this.#changed.event;
  readonly #peeks = new Map<string, string>();
  #peekCount = 0;

  constructor(source: MarkSource, now: () => number = Date.now) {
    this.#source = source;
    this.#now = now;
  }

  /** The marks changed: VS Code asks for the lenses again. */
  changed(): void {
    this.#changed.fire();
  }

  #groups(document: vscode.TextDocument): LensGroup[] {
    const marks = this.#source.marks(document.uri);
    return marks === undefined ? [] : lensGroups(marks, document.lineCount);
  }

  provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
    const now = this.#now();
    return this.#groups(document).map(
      ({ line, marks }) =>
        new vscode.CodeLens(new vscode.Range(line, 0, line, 0), {
          title: lensTitle(marks, now),
          tooltip: details(marks, now).join("\n"),
          command: SHOW_REMOVED,
          arguments: [document.uri, line],
        }),
    );
  }

  /** Hovering the line under a marker shows the removed lines and who removed them. */
  provideHover(document: vscode.TextDocument, position: vscode.Position): vscode.Hover | undefined {
    const group = this.#groups(document).find((g) => g.line === position.line);
    if (group === undefined) return undefined;
    const now = this.#now();
    const markdown = new vscode.MarkdownString();
    markdown.appendText(`${lensTitle(group.marks, now)}\n`);
    for (const mark of group.marks) {
      markdown.appendCodeblock(mark.text);
      markdown.appendText(`${describeMark(mark, now).join("\n")}\n`);
    }
    return new vscode.Hover(markdown, new vscode.Range(position.line, 0, position.line, 0));
  }

  /** AC-8.3: opens a peek window under the marker with the removed lines and attribution. */
  async show(uri: vscode.Uri, line: number): Promise<void> {
    const document = await vscode.workspace.openTextDocument(uri);
    const group = this.#groups(document).find((g) => g.line === line);
    if (group === undefined) return;
    this.#peekCount += 1;
    const peek = vscode.Uri.from({
      scheme: PEEK_SCHEME,
      path: `/${basename(uri.fsPath)} removed lines`,
      query: `line=${String(line)}&n=${String(this.#peekCount)}`,
    });
    this.#peeks.set(peek.toString(), peekText(group, basename(uri.fsPath), this.#now()));
    const editor = await vscode.window.showTextDocument(document, { preserveFocus: false });
    const position = new vscode.Position(line, 0);
    editor.selection = new vscode.Selection(position, position);
    await vscode.commands.executeCommand(
      "editor.action.peekLocations",
      uri,
      position,
      [new vscode.Location(peek, new vscode.Position(0, 0))],
      "peek",
    );
  }

  provideTextDocumentContent(uri: vscode.Uri): string {
    return this.#peeks.get(uri.toString()) ?? "";
  }

  dispose(): void {
    this.#changed.dispose();
    this.#peeks.clear();
  }
}

function details(marks: readonly Mark[], now: number): string[] {
  return marks.flatMap((mark) => [mark.text, ...describeMark(mark, now).map((l) => `  ${l}`)]);
}

/** The peek's text: a heading, then each removed line followed by its attribution. */
export function peekText(group: LensGroup, file: string, now: number): string {
  const count = group.marks.length;
  const heading = `${String(count)} line${count === 1 ? "" : "s"} removed above line ${String(group.line + 1)} of ${file}`;
  return [heading, "", ...details(group.marks, now), ""].join("\n");
}
