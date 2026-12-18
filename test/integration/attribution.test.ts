suite("FR-7 Attribution: sources", () => {
  test("AC-7.2: a change that arrived through editor edit events is labeled You or in-editor tool");
  test(
    "AC-7.3: a change written to disk with no matching editor edit is labeled External (agent or tool)",
  );
  test(
    "AC-7.4: an external write over unsaved edits snapshots both versions, each labeled by source",
  );
});
