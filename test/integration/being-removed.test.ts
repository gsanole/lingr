import * as assert from "node:assert/strict";
import { PALETTES } from "../../src/core/palette";
import type { LingrApi } from "../../src/vscode/extension";
import {
  activateLingr,
  closeAll,
  commit,
  open,
  openView,
  setTextAndSave,
  until,
  untilLenses,
} from "./workspace";

suite("FR-2 Being-removed lines", () => {
  let lingr: LingrApi;
  suiteSetup(async () => {
    lingr = await activateLingr();
  });
  teardown(closeAll);

  test("AC-2.1: a line deleted since HEAD gets a CodeLens marker at the deletion point", async () => {
    const editor = await open("removing/deleted.py");
    await setTextAndSave(editor, "a\nc\n");

    await untilLenses(editor.document.uri, [
      { line: 1, title: "⟲ 1 line removed · You · just now" },
    ]);
    assert.deepEqual(
      lingr.shown(editor.document.uri)?.marks.map(({ state, text, anchor }) => ({
        state,
        text,
        anchor,
      })),
      [{ state: "removing", text: "b", anchor: 0 }],
    );
  });

  test("AC-2.1: a line deleted since HEAD shows struck through in the being-removed color in the Lingr view", async () => {
    const { source, view } = await openView("view/removing.py");
    await setTextAndSave(source, "x\nz\n");

    // The view showed x, y, z before the save too: wait for y to turn into a being-removed line.
    await until(() =>
      Promise.resolve(lingr.viewLines(view.document.uri)?.[2]?.kind === "removing"),
    );
    assert.deepEqual(view.document.getText().split("\n").slice(1), ["x", "y", "z"]);
    const style = lingr.viewStyle();
    assert.ok(style.palette === "light" || style.palette === "dark");
    assert.equal(style.removing, PALETTES[style.palette].removing);
    assert.equal(style.removingDecoration, "line-through");
  });

  test("AC-2.2: committing a being-removed line turns it into a commit ghost of age 1", async () => {
    const editor = await open("removing/commit.py");
    await setTextAndSave(editor, "a\nc\n");
    await untilLenses(editor.document.uri, [
      { line: 1, title: "⟲ 1 line removed · You · just now" },
    ]);

    await commit(["removing/commit.py"], "Drop b");

    await untilLenses(editor.document.uri, [
      { line: 1, title: "⟲ 1 line removed · Dana, commit -1 · just now" },
    ]);
    await until(() => Promise.resolve(lingr.shown(editor.document.uri)?.marks.length === 1));
    const [mark] = lingr.shown(editor.document.uri)?.marks ?? [];
    assert.ok(mark?.state === "ghost", "the line is now a ghost");
    assert.equal(mark.text, "b");
    assert.deepEqual(
      mark.attribution.kind === "commit"
        ? [mark.attribution.commit.author, mark.attribution.age]
        : [],
      ["Dana", 1],
    );
  });
});
