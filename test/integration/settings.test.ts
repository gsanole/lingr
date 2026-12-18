suite("FR-6 Look-back settings", () => {
  test(
    "AC-6.1: lingr.sessionLookbackMinutes is an integer, default 60, range 0 to 1440, and 0 hides session ghosts",
  );
  test(
    "AC-6.2: lingr.commitLookback is an integer, default 2, range 0 to 10, clamped with one warning",
  );
  test(
    "AC-6.3: changing either look-back updates open editors and the Lingr view without a reload",
  );
  test("AC-6.4: Lingr: Set Look-back opens a quick pick for both values");
});
