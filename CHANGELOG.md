# Changelog

All notable changes to Lingr are listed here. Lingr follows [semantic versioning](https://semver.org/).

## [0.9.1] - Pre-release

Fixes for the bugs that ten testing agents found in 0.9.0.

### Fixed

- **Agent writes:** an agent writing a file every few hundred milliseconds is recorded as it goes, not only once it stops. Repeated agent writes over unsaved edits keep their External label. A save that VS Code refuses no longer holds back an agent's write for 5 seconds.
- **Undo and revert:** undoing or reverting back to the saved text clears the marks for the discarded edit.
- **Branch switches:** switching branches no longer shows the other branch's lines as removals, and is noticed even before git reports it.
- **Renames:** a file renamed and not yet committed keeps its ghosts and removed lines. A Lingr view follows its file when the file is renamed in the editor.
- **Session ghosts:** a session ghost goes away by itself once it is older than the look-back, without waiting for another edit.
- **Background tabs:** files off screen, and hidden Lingr views, are brought up to date when shown.
- **Scroll sync:** the Lingr view stays in step with the editor through unsaved lines, and no longer bounces between the two.
- **Text files:** a byte-order mark is no longer shown as a change to line 1. A UTF-16 file is skipped as binary instead of showing every line as new.
- **Large changes:** a change on disk too long, too large or binary to snapshot still updates open editors, and the status bar says why it was skipped.
- **Git:** an empty or stray `.git` folder is treated as no repository, not as a git failure. Git that fails at start is noticed once it works again.
- **Snapshot store:** `.lingr/` keeps to its size and age limits during a session, not only at start, and a refresh reads only the snapshots that can still show a ghost.

## [0.9.0] - Pre-release

The first public pre-release, for two weeks of testing before 1.0.

### Added

- **Incoming lines:** lines added since the last commit get a blue gutter bar and a light tint.
- **Being-removed lines:** lines deleted since the last commit get a CodeLens marker where they were, and show struck through in the Lingr view.
- **Session ghosts:** lines removed between saves in the last 60 minutes (`lingr.sessionLookbackMinutes`).
- **Commit ghosts:** lines removed by the last 2 commits that touched the file (`lingr.commitLookback`), followed across renames.
- **Attribution:** each removal says who made it. In the editor, that is "You or in-editor tool". Written to disk by something else, that is "External (agent or tool)". For a commit, it is the commit's author, date, short hash and message.
- **CodeLens markers:** one marker wherever lines were removed, such as `⟲ 2 lines removed · External · 14 min ago`. Click it to see the removed lines.
- **Lingr view:** `Lingr: Open Lingr View` shows the file read-only, with ghost lines in place, age labels in the gutter, and scrolling kept in step with the editor.
- **Palettes:** colorblind-safe light and dark palettes that follow the VS Code theme, a time-of-day option, and `lingr.colors.*` overrides.
- **Toggle:** `Lingr: Toggle` and a status bar item. The status bar also says when Lingr skips a file, or when git is missing or failing.
- **Local snapshot store:** `.lingr/` at the workspace root, added to `.gitignore`. Secrets and ignored files are never stored. Snapshots are pruned at 7 days or 100 MB.
- **Edge cases:** works without git (session ghosts only), skips binary files and files over 10,000 lines, and keeps working when git fails.
