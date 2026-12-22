# Lingr

_Code that lingers._

Lingr shows what is being added to a file, what is being removed, and what was removed recently, right where it lived. It is built for working with AI coding agents such as Claude Code, Copilot, Cursor and Cline. These agents make large edits and silent removals easy to miss. Lingr keeps them in view.

![An agent edits a file: new lines turn blue, and a CodeLens marks where lines were removed](media/demo.gif)

**Your code never leaves your machine.** Lingr makes no network calls and collects no telemetry. Everything it keeps stays in a `.lingr/` folder in your workspace.

> Lingr 0.9 is a pre-release. Please report anything that gets in your way as a [GitHub issue](https://github.com/gsanole/lingr/issues).

## What you see

| Lines                                                   | How they look                                               | Where                                         |
| ------------------------------------------------------- | ----------------------------------------------------------- | --------------------------------------------- |
| **Incoming:** added since the last commit               | Blue gutter bar and a light blue tint                       | Editor and Lingr view                         |
| **Being removed:** deleted since the last commit        | A CodeLens marker where they were; struck through in orange | Marker in the editor, lines in the Lingr view |
| **Ghosts:** removed between saves, or by recent commits | A CodeLens marker where they were; purple italic            | Marker in the editor, lines in the Lingr view |

VS Code extensions cannot insert lines between the real lines of a file. So in the editor, removed lines show as one CodeLens marker above the place they were removed, such as:

```text
⟲ 2 lines removed · External · 14 min ago
```

Click the marker to see the removed lines and who removed them. The Lingr view shows the whole file with every removed line back in place.

### Session ghosts and commit ghosts

- **Session ghosts** are lines removed between two saves of the file within the last 60 minutes.
- **Commit ghosts** are lines removed by the last 2 commits that touched the file, followed across renames. They are labeled by age: `-1` for the latest commit, `-2` for the one before.

Both look-backs can be changed, or set to `0` to hide that kind of ghost.

### Who changed it

Every removal says who made it:

- **You or in-editor tool:** the change was saved from the editor, including by an extension working inside it.
- **External (agent or tool):** something else wrote the file to disk, such as an agent in a terminal.
- **A commit:** its author, date, short hash and message.

## The Lingr view

Run **Lingr: Open Lingr View** to open a read-only copy of the file beside it. It shows:

- the file's own lines;
- incoming lines in blue;
- being-removed lines struck through in orange;
- ghosts in purple italics, with their age in the gutter (`-1`, `12m`, `3h`).

Scrolling one scrolls the other. Click a changed line to see who changed it. The first line shows the current look-back; click it to change it.

## Commands

| Command                          | What it does                                                                   |
| -------------------------------- | ------------------------------------------------------------------------------ |
| `Lingr: Toggle`                  | Turns Lingr on or off. The status bar item does the same.                      |
| `Lingr: Open Lingr View`         | Opens the Lingr view beside the active editor.                                 |
| `Lingr: Set Look-back`           | Sets how far back session ghosts (minutes) and commit ghosts (commits) go.     |
| `Lingr: Clear Session Snapshots` | Deletes every snapshot in `.lingr/`, after asking.                             |
| `Lingr: Show Removed Lines`      | Shows the lines removed at a CodeLens marker; the marker runs it when clicked. |

## Settings

| Setting                        | Default   | What it does                                                                                        |
| ------------------------------ | --------- | --------------------------------------------------------------------------------------------------- |
| `lingr.enabled`                | `true`    | Shows highlights, markers and ghosts, and takes session snapshots.                                  |
| `lingr.sessionLookbackMinutes` | `60`      | Session ghosts from the last this many minutes (0 to 1440). `0` hides them.                         |
| `lingr.commitLookback`         | `2`       | Commit ghosts from the last this many commits that touched the file (0 to 10). `0` hides them.      |
| `lingr.theme`                  | `auto`    | `auto` follows VS Code's theme; `light` and `dark` fix the palette; `time` switches by time of day. |
| `lingr.dayStart`               | `07:00`   | With `time`, when the light palette starts.                                                         |
| `lingr.nightStart`             | `19:00`   | With `time`, when the dark palette starts.                                                          |
| `lingr.exclude`                | `[]`      | Extra glob patterns of files never snapshotted.                                                     |
| `lingr.colors.incoming`        | (palette) | Your own `#RRGGBB` color for incoming lines.                                                        |
| `lingr.colors.beingRemoved`    | (palette) | Your own `#RRGGBB` color for being-removed lines.                                                   |
| `lingr.colors.ghost`           | (palette) | Your own `#RRGGBB` color for ghosts.                                                                |

The palettes are colorblind-safe and meet contrast requirements on VS Code's default themes. High-contrast themes always use the editor's own colors.

## What Lingr stores

Each time you save, or something writes a file, Lingr may store a compressed snapshot of it in `.lingr/` at the workspace root. Lingr adds `.lingr/` to your `.gitignore` the first time it runs, so snapshots are never committed.

Lingr never stores:

- files that git ignores;
- likely secrets: `.env*`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, `id_rsa*`, `id_ed25519*`, `credentials*`, `*.keystore`, `.npmrc`, `.pypirc`;
- anything matching `lingr.exclude`;
- binary files, files over 1 MB, and files over 10,000 lines.

Snapshots older than 7 days are deleted, and the oldest go first whenever `.lingr/` grows past 100 MB.

## Requirements

- VS Code 1.95 or newer, or a fork that installs from Open VSX, such as Cursor, Windsurf or VSCodium.
- git 2.20 or newer for incoming lines, being-removed lines and commit ghosts. Lingr uses the git that VS Code's git extension uses, or `git` on your PATH. Without git, or outside a repository, Lingr shows session ghosts only, and the status bar says why.

Lingr works on Windows, macOS and Linux, for any text file in any language.

## License

[MIT](LICENSE)
