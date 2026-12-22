import * as assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import * as vscode from "vscode";
import { PALETTES } from "../../src/core/palette";
import { headerText } from "../../src/core/view/document";
import type { LingrApi } from "../../src/vscode/extension";
import {
  activateLingr,
  closeAll,
  commit,
  inWorkspace,
  openFile,
  openView,
  resetSettings,
  setSetting,
  setText,
  setTextAndSave,
  sleep,
  until,
  untilSnapshot,
  untilViewText,
  untilWatcherLive,
} from "./workspace";

const LOOKBACK = { sessionLookbackMinutes: 60, commitLookback: 2 };

const top = (editor: vscode.TextEditor): number | undefined => editor.visibleRanges[0]?.start.line;

suite("FR-9 Lingr view", () => {
  let lingr: LingrApi;
  suiteSetup(async () => {
    lingr = await activateLingr();
    await untilWatcherLive();
  });
  teardown(async () => {
    await vscode.commands.executeCommand("workbench.action.closeQuickOpen");
    await closeAll();
    await resetSettings();
  });

  test("AC-9.1: Lingr: Open Lingr View opens the panel beside the active editor", async () => {
    const commands = await vscode.commands.getCommands(true);
    assert.ok(commands.includes("lingr.openView"));
    const clicksBefore = lingr.viewClicks().lookback;

    const { source, view } = await openView("view/open.py");

    assert.equal(source.viewColumn, vscode.ViewColumn.One);
    assert.equal(view.viewColumn, vscode.ViewColumn.Two);
    assert.ok(vscode.window.visibleTextEditors.includes(source), "the file stays open");
    assert.equal(view.document.languageId, source.document.languageId);
    assert.ok(view.document.uri.path.endsWith("open.py · Lingr"));
    await untilViewText(view, (lines) => lines.join("\n") === `${headerText(LOOKBACK)}\no1\no2`);
    // Opening the view is not a click on its header.
    assert.equal(lingr.viewClicks().lookback, clicksBefore);
  });

  test("AC-9.2: a line that only changes kind is painted in its new color", async () => {
    const { view } = await openView("view/restyled.py");
    const before = [headerText(LOOKBACK), "one", "two", "three"];
    await untilViewText(view, (lines) => lines.join("\n") === before.join("\n"));
    await until(() => Promise.resolve(lingr.viewPainted(view.document.uri)?.removing.length === 0));

    // Removing "two" leaves the view's text as it was: only the line's kind changes.
    await writeFile(inWorkspace("view/restyled.py"), "one\nthree\n");
    await until(() =>
      Promise.resolve(lingr.viewLines(view.document.uri)?.[2]?.kind === "removing"),
    );
    assert.deepEqual(view.document.getText().split("\n"), before);

    await until(() =>
      Promise.resolve(lingr.viewPainted(view.document.uri)?.removing.join() === "2"),
    ).catch(() => {
      throw new Error(
        `the view still paints ${JSON.stringify(lingr.viewPainted(view.document.uri))}`,
      );
    });
  });

  test("AC-9.2: the view shows real, incoming, being-removed and ghost lines in palette colors with age labels", async () => {
    await writeFile(inWorkspace("view/shown.py"), "one\nthree\nfour\n");
    await untilSnapshot("view/shown.py", "one\nthree\nfour\n", "external");
    await commit(["view/shown.py"], "Drop two");
    const { source, view } = await openView("view/shown.py");
    await setTextAndSave(source, "one\nfour\nextra\n");
    await untilSnapshot("view/shown.py", "one\nfour\nextra\n", "you");

    await setTextAndSave(source, "one\nfour\nfive\n");

    // Until VS Code reports the commit, HEAD may still be the old one, with two and three both
    // being removed: wait for the view to settle on the new HEAD.
    const expected = [headerText(LOOKBACK), "one", "three", "two", "four", "extra", "five"];
    const lines = await untilViewText(view, (l) => l.join("\n") === expected.join("\n"));
    assert.deepEqual(lines, expected);
    assert.deepEqual(lingr.viewLines(view.document.uri), [
      { kind: "header" },
      { kind: "real" },
      { kind: "removing", weight: 3, bar: "solid" },
      { kind: "ghost", label: "-1", weight: 3, bar: "solid" },
      { kind: "real" },
      { kind: "ghost", label: "0m", weight: 3, bar: "dashed" },
      { kind: "incoming" },
    ]);
    // Invariant 1 (T-6): without the header, being-removed lines and ghosts, the view is the file.
    const kinds = lingr.viewLines(view.document.uri) ?? [];
    assert.deepEqual(
      lines.filter((_, i) => kinds[i]?.kind === "real" || kinds[i]?.kind === "incoming"),
      source.document.getText().split("\n").slice(0, -1),
    );
    const style = lingr.viewStyle();
    assert.ok(style.palette === "light" || style.palette === "dark");
    assert.equal(style.removing, PALETTES[style.palette].removing);
    assert.equal(style.ghost, PALETTES[style.palette].ghost);
  });

  test("AC-9.2: a view follows its file when the file is renamed in the editor", async () => {
    const { source } = await openView("view/before.py");
    const renamed = vscode.Uri.file(inWorkspace("view/after.py"));
    const edit = new vscode.WorkspaceEdit();
    edit.renameFile(source.document.uri, renamed);
    assert.ok(await vscode.workspace.applyEdit(edit));
    try {
      const viewOf = (uri: vscode.Uri) =>
        vscode.window.visibleTextEditors.find(
          (editor) =>
            editor.document.uri.scheme === "lingr" && editor.document.uri.query === uri.toString(),
        );
      await until(() => Promise.resolve(viewOf(renamed) !== undefined)).catch(() => {
        throw new Error(
          `views open: ${vscode.window.visibleTextEditors.map((e) => e.document.uri.toString()).join(", ")}`,
        );
      });
      assert.equal(viewOf(source.document.uri), undefined);

      const editor = await openFile(renamed.fsPath);
      await setTextAndSave(editor, "b1\nb2\nadded\n");
      const view = viewOf(renamed);
      assert.ok(view !== undefined);
      await untilViewText(view, (lines) => lines.includes("added"));
    } finally {
      await closeAll();
      const back = new vscode.WorkspaceEdit();
      back.renameFile(renamed, vscode.Uri.file(inWorkspace("view/before.py")));
      await vscode.workspace.applyEdit(back);
    }
  });

  test("AC-9.3: scroll sync holds through unsaved lines and stays put once both editors stop", async () => {
    const { source, view } = await openView("view/typing.py");
    // Thirty lines typed at the top and not saved: the view still shows the saved file.
    await setText(source, `${"typed\n".repeat(30)}${source.document.getText()}`);
    const rowAt = (editor: vscode.TextEditor): string | undefined => {
      const line = top(editor);
      return line === undefined ? undefined : editor.document.lineAt(line).text;
    };

    source.revealRange(new vscode.Range(165, 0, 165, 0), vscode.TextEditorRevealType.AtTop);
    await until(() =>
      Promise.resolve(rowAt(source)?.startsWith("row_") === true && rowAt(view) === rowAt(source)),
    ).catch(() => {
      throw new Error(`file shows ${String(rowAt(source))}, view ${String(rowAt(view))}`);
    });
    const settled = { file: top(source), view: top(view) };
    await sleep(1_500);
    assert.deepEqual({ file: top(source), view: top(view) }, settled);

    view.revealRange(new vscode.Range(250, 0, 250, 0), vscode.TextEditorRevealType.AtTop);
    await until(() =>
      Promise.resolve((top(view) ?? 0) > 200 && rowAt(view) === rowAt(source)),
    ).catch(() => {
      throw new Error(`view shows ${String(rowAt(view))}, file ${String(rowAt(source))}`);
    });
  });

  test("AC-9.3: scrolling the editor or the view scrolls the other to the matching real line", async () => {
    const { source, view } = await openView("view/long.py");
    const lines = source.document.getText().split("\n");
    // Five being-removed lines after row 9 push later rows down by five in the view.
    await setTextAndSave(source, [...lines.slice(0, 10), ...lines.slice(15)].join("\n"));
    // Before the save the view showed rows 10 to 14 as real lines: wait for them to turn.
    await until(() =>
      Promise.resolve(lingr.viewLines(view.document.uri)?.[11]?.kind === "removing"),
    );
    assert.equal(view.document.lineAt(16).text, "row_15 = 15");

    // Header, then rows 0 to 9, then the five being-removed rows: from row 10 on, a real line's
    // view line is six below its line in the file. VS Code may keep a few lines of context above
    // a line revealed "at top", so the checks go by where the scrolled editor lands.
    const matched = (fileTop: number | undefined, viewTop: number | undefined): boolean =>
      fileTop !== undefined &&
      viewTop === fileTop + 6 &&
      view.document.lineAt(viewTop).text === source.document.lineAt(fileTop).text;

    source.revealRange(new vscode.Range(100, 0, 100, 0), vscode.TextEditorRevealType.AtTop);
    await until(() => {
      const fileTop = top(source);
      return Promise.resolve(fileTop !== undefined && fileTop > 80 && matched(fileTop, top(view)));
    }).catch(() => {
      throw new Error(
        `after scrolling the file: file ${String(top(source))}, view ${String(top(view))}`,
      );
    });

    await sleep(500);
    view.revealRange(new vscode.Range(200, 0, 200, 0), vscode.TextEditorRevealType.AtTop);
    await until(() => {
      const viewTop = top(view);
      return Promise.resolve(
        viewTop !== undefined && viewTop > 180 && matched(top(source), viewTop),
      );
    }).catch(() => {
      throw new Error(
        `after scrolling the view: view ${String(top(view))}, file ${String(top(source))}`,
      );
    });
  });

  test("AC-9.4: the view holds both look-back controls and updates live when they change", async () => {
    await setSetting("lingr", "sessionLookbackMinutes", 0);
    await writeFile(inWorkspace("view/header.py"), "h1\nh3\n");
    await commit(["view/header.py"], "Drop h2");
    const { view } = await openView("view/header.py");
    const off = { sessionLookbackMinutes: 0, commitLookback: 2 };
    await untilViewText(view, (l) => l.join("\n") === `${headerText(off)}\nh1\nh2\nh3`);

    await setSetting("lingr", "commitLookback", 0);

    const none = { sessionLookbackMinutes: 0, commitLookback: 0 };
    await untilViewText(view, (l) => l.join("\n") === `${headerText(none)}\nh1\nh3`);

    // The header is the control: clicking it opens the look-back quick pick.
    const clicks = lingr.viewClicks().lookback;
    view.selection = new vscode.Selection(0, 3, 0, 3);
    await until(() => Promise.resolve(lingr.viewClicks().lookback === clicks + 1));
  });

  test("AC-9.5: clicking a line in the view shows its attribution", async () => {
    const { source, view } = await openView("view/click.py");
    await setTextAndSave(source, "c1\nc3\n");
    await until(() =>
      Promise.resolve(lingr.viewLines(view.document.uri)?.[2]?.kind === "removing"),
    );

    view.selection = new vscode.Selection(2, 1, 2, 1);

    await until(() => Promise.resolve(lingr.viewClicks().attribution.includes(2)));
    const hovers = await vscode.commands.executeCommand<vscode.Hover[]>(
      "vscode.executeHoverProvider",
      view.document.uri,
      new vscode.Position(2, 1),
    );
    const text = hovers
      .flatMap((hover) => hover.contents)
      .map((content) => {
        const value = (content as { value?: unknown }).value;
        return typeof value === "string" ? value : "";
      })
      .join("\n")
      // Plain text in a hover comes back as markdown: spaces as &nbsp;, punctuation escaped.
      .replaceAll("&nbsp;", " ")
      .replaceAll(/\\(.)/g, "$1");
    assert.match(text, /Being removed, not committed yet · You or in-editor tool · just now/);
  });

  test("AC-9.2: the view follows changes on disk while its source's tab is hidden", async () => {
    await untilWatcherLive();
    const { view } = await openView("view/hidden.py");
    const body = (lines: string[]): string => lines.slice(1).join("\n");
    await untilViewText(view, (lines) => body(lines) === "v1\nv2\nv3");
    // Another file takes the source's place in its column; the view stays visible.
    await vscode.window.showTextDocument(
      await vscode.workspace.openTextDocument(inWorkspace("view/open.py")),
      { viewColumn: vscode.ViewColumn.One },
    );

    await writeFile(inWorkspace("view/hidden.py"), "v1\nv3\nv4\n");

    await untilViewText(view, (lines) => body(lines) === "v1\nv2\nv3\nv4");
  });

  test("AC-9.6: the view is read-only", async () => {
    const { view } = await openView("view/readonly.py");
    const before = await untilViewText(view, (lines) => lines.slice(1).join("\n") === "r1\nr2");
    const unchanged = (): Promise<boolean> =>
      Promise.resolve(view.document.getText() === before.join("\n") && !view.document.isDirty);

    // What a user can do: type, delete and paste in the focused view.
    await vscode.window.showTextDocument(view.document, view.viewColumn);
    view.selection = new vscode.Selection(1, 1, 1, 1);
    await vscode.commands.executeCommand("type", { text: "typed" });
    await vscode.commands.executeCommand("deleteLeft");
    await vscode.commands.executeCommand("editor.action.deleteLines");
    await vscode.env.clipboard.writeText("pasted");
    await vscode.commands.executeCommand("editor.action.clipboardPasteAction");
    await sleep(300);
    assert.ok(await unchanged(), `the view changed: ${JSON.stringify(view.document.getText())}`);

    // What another extension can do: edit through the API. Lingr serves its text again.
    const edit = new vscode.WorkspaceEdit();
    edit.insert(view.document.uri, new vscode.Position(1, 0), "typed\n");
    await vscode.workspace.applyEdit(edit).then(undefined, () => false);
    await view
      .edit((builder) => {
        builder.insert(new vscode.Position(2, 0), "typed\n");
      })
      .then(undefined, () => false);
    await until(unchanged).catch(() => {
      throw new Error(`the view kept an edit: ${JSON.stringify(view.document.getText())}`);
    });
  });
});
