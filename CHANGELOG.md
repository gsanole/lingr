# Changelog

All notable changes to Lingr are listed here. Lingr follows [semantic versioning](https://semver.org/).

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
