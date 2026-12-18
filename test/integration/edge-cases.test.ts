suite("FR-13 Edge cases", () => {
  test(
    "AC-13.1: outside a git repository, git features are off, session ghosts work and the status bar says No git repo",
  );
  test("AC-13.3: a file over 10,000 lines is skipped and the status bar explains why");
  test(
    "AC-13.4: when git is missing or fails, Lingr shows one error, falls back to session ghosts and never crashes",
  );
});
