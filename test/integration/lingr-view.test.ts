suite("FR-9 Lingr view", () => {
  test("AC-9.1: Lingr: Open Lingr View opens the panel beside the active editor");
  test(
    "AC-9.2: the view shows real, incoming, being-removed and ghost lines in palette colors with age labels",
  );
  test("AC-9.3: scrolling the editor or the view scrolls the other to the matching real line");
  test("AC-9.4: the view holds both look-back controls and updates live when they change");
  test("AC-9.5: clicking a line in the view shows its attribution");
  test("AC-9.6: the view is read-only");
});
