suite("FR-10 Palettes", () => {
  test("AC-10.1: lingr.theme accepts auto (default), light, dark or time");
  test("AC-10.2: with auto, a VS Code theme change switches Lingr's colors without a reload");
  test(
    "AC-10.3: with time, the light palette is used between lingr.dayStart and lingr.nightStart, dark otherwise",
  );
  test(
    "AC-10.4: both palettes use blue incoming, orange being-removed and a distinct ghost hue, never red versus green alone",
  );
  test(
    "AC-10.5: ghost text contrast is at least 4.5:1 against the editor background in both palettes",
  );
  test("AC-10.6: high-contrast themes use the editor's own high-contrast colors");
});
