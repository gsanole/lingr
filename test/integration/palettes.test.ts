import * as assert from "node:assert/strict";
import * as vscode from "vscode";
import { hue, PALETTES } from "../../src/core/palette";
import { HIGH_CONTRAST } from "../../src/vscode/decorations";
import type { LingrApi } from "../../src/vscode/extension";
import {
  activateLingr,
  closeAll,
  EXTENSION_ID,
  open,
  resetSettings,
  setSetting,
  setTextAndSave,
  until,
  untilIncoming,
} from "./workspace";

const hhmm = (minute: number): string => {
  const m = ((minute % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};

suite("FR-10 Palettes", () => {
  let lingr: LingrApi;
  const untilPalette = (palette: string) =>
    until(() => Promise.resolve(lingr.incomingStyle().palette === palette));

  suiteSetup(async () => {
    lingr = await activateLingr();
    const editor = await open("palette/colors.py");
    await setTextAndSave(editor, "c1\nnew\nc2\n");
    await untilIncoming(lingr, editor.document.uri, [1]);
  });
  teardown(resetSettings);
  suiteTeardown(closeAll);

  test("AC-10.1: lingr.theme accepts auto (default), light, dark or time", async () => {
    const json = vscode.extensions.getExtension(EXTENSION_ID)?.packageJSON as {
      contributes: {
        configuration: { properties: Record<string, { enum?: string[]; default?: string }> };
      };
    };
    const theme = json.contributes.configuration.properties["lingr.theme"];
    assert.deepEqual(theme?.enum, ["auto", "light", "dark", "time"]);
    assert.equal(theme.default, "auto");

    await setSetting("lingr", "theme", "light");
    await untilPalette("light");
    await setSetting("lingr", "theme", "dark");
    await untilPalette("dark");
  });

  test("AC-10.2: with auto, a VS Code theme change switches Lingr's colors without a reload", async () => {
    await setSetting("workbench", "colorTheme", "Default Light Modern");
    await untilPalette("light");

    await setSetting("workbench", "colorTheme", "Default Dark Modern");
    await untilPalette("dark");
  });

  test("AC-10.3: with time, the light palette is used between lingr.dayStart and lingr.nightStart, dark otherwise", async () => {
    const now = new Date();
    const minute = now.getHours() * 60 + now.getMinutes();
    await setSetting("workbench", "colorTheme", "Default Dark Modern");

    await setSetting("lingr", "dayStart", hhmm(minute - 60));
    await setSetting("lingr", "nightStart", hhmm(minute + 60));
    await setSetting("lingr", "theme", "time");
    await untilPalette("light");

    await setSetting("lingr", "dayStart", hhmm(minute + 60));
    await setSetting("lingr", "nightStart", hhmm(minute - 60));
    await untilPalette("dark");
  });

  test("AC-10.4: both palettes use blue incoming, orange being-removed and a distinct ghost hue, never red versus green alone", async () => {
    for (const palette of ["light", "dark"] as const) {
      await setSetting("lingr", "theme", palette);
      await untilPalette(palette);
      const style = lingr.incomingStyle();
      assert.equal(style.bar, PALETTES[palette].incoming);
      assert.ok(hue(style.bar) >= 200 && hue(style.bar) <= 240, "incoming is blue");
      assert.ok(hue(PALETTES[palette].removing) <= 40, "being removed is orange");
      assert.ok(hue(PALETTES[palette].ghost) >= 260, "ghosts are purple");
    }
  });

  test("AC-10.6: high-contrast themes use the editor's own high-contrast colors", async () => {
    await setSetting("lingr", "theme", "light");
    await setSetting("workbench", "colorTheme", "Default High Contrast");

    await untilPalette("highContrast");
    const style = lingr.incomingStyle();
    assert.equal(style.bar, HIGH_CONTRAST.incoming);
    assert.equal(style.tint, undefined);
  });

  test("D-7: lingr.colors.* override the palette's colors without a reload, and a bad value is ignored with a warning", async () => {
    await setSetting("lingr", "theme", "light");
    await untilPalette("light");

    await setSetting("lingr", "colors.incoming", "#112233");
    await setSetting("lingr", "colors.ghost", "#445566");
    await until(() => Promise.resolve(lingr.incomingStyle().bar === "#112233"));
    assert.equal(lingr.incomingStyle().tint, "#11223314");
    await until(() => Promise.resolve(lingr.viewStyle().ghost === "#445566"));
    assert.equal(lingr.viewStyle().removing, PALETTES.light.removing);

    const before = lingr.warnings().length;
    await setSetting("lingr", "colors.beingRemoved", "orange");
    await until(() => Promise.resolve(lingr.warnings().length > before));
    assert.deepEqual(lingr.warnings().slice(before), [
      "Lingr: lingr.colors.beingRemoved must be a color like #6639BA; using Lingr's own color.",
    ]);
    assert.equal(lingr.viewStyle().removing, PALETTES.light.removing);

    // Cleared, the palette's own colors come back.
    await setSetting("lingr", "colors.incoming", undefined);
    await until(() => Promise.resolve(lingr.incomingStyle().bar === PALETTES.light.incoming));
  });
});
