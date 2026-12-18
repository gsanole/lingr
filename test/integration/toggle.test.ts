suite("FR-11 Toggle", () => {
  test("AC-11.1: lingr.enabled defaults to true and Lingr: Toggle flips it");
  test("AC-11.2: a status bar item shows Lingr's state and toggles it on click");
  test(
    "AC-11.3: when disabled, all decorations and CodeLens are removed and no snapshots are taken",
  );
});
