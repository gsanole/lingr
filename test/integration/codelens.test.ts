suite("FR-8 CodeLens markers", () => {
  test("AC-8.1: ghost or being-removed lines at an anchor get one CodeLens above the next line");
  test(
    "AC-8.2: ghosts of mixed ages at one anchor are summarized by count and the most recent source and time",
  );
  test("AC-8.3: clicking the CodeLens opens a peek with the removed lines and their attribution");
  test("AC-8.4: CodeLens never edits the document or shifts real line numbers");
});
