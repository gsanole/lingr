# Lingr v1 requirements

Dec 18, 2026 · @Gustavo

*Code that lingers.*

## Overview

Lingr is a free, open-source VS Code extension that shows code being added, code being removed, and code removed in recent history, right where it lived, so developers stay aware of what they are building.

- **Mission:** help developers stay aware of what they are building, so they do not lose track of where the code is going.
- **Product:** a VS Code extension. Tagline: *Code that lingers.*
- **Primary audience:** developers working with AI coding agents (Claude Code, Copilot, Cursor, Cline), where large unreviewed edits and silent removals are common. Solo developers are covered by the same features.
- **Model:** fully free and open source under the MIT license. No paid tier. AI features in later versions use the developer’s own API key.
- **Process:** test-driven development with a shift-left approach. Every requirement below is written as acceptance criteria that become automated tests before the code that satisfies them is written.
- **Privacy promise:** your code never leaves your machine. v1 makes no network calls.

## Scope

v1 is the history view only: highlights, ghost lines, attribution, and the Lingr view, with no AI and no network access.

**In v1**

1. Incoming lines: added, not yet committed.
2. Being-removed lines: deleted, not yet committed.
3. Ghost lines: code removed earlier, from this session’s saves and from recent commits.
4. Look-back settings: minutes for session saves, count for commits.
5. Attribution: who or what made each change, when, and the commit message where one exists.
6. CodeLens markers in the normal editor wherever code was removed.
7. Lingr view: a read-only side panel showing the file with ghost lines inline.
8. Light and dark palettes that follow the VS Code theme, colorblind-safe.
9. On/off toggle via command and status bar.
10. Local snapshot store with secret protection and automatic pruning.

**Not in v1**

- AI explanations of changes (v2).
- Agent-specific attribution through integrations such as Claude Code hooks (v2).
- History-aware suggestions (v3).
- Goal-drift detection (candidate, v2 or v3).
- Multi-file or project-wide history views.
- Telemetry of any kind.
- Editors other than VS Code and its forks.

## Decision log

Every decision below is final for v1. Coding agents must not reopen them without a change to this doc.

| # | Decision | Choice | Why |
| --- | --- | --- | --- |
| 1 | What counts as a change | Save snapshots for the current session plus git commits further back | Agents edit for long stretches without committing; commits alone miss exactly that |
| 2 | How look-back is measured | Session saves by minutes (default 60), commits by count (default 2) | Save frequency varies wildly; “the last hour” is how people think during a session |
| 3 | Attribution between commits | “You or in-editor tool” vs “External (agent or tool)”, based on whether the edit came through the editor or was written to disk | Works with every agent and needs nothing from them; exact agent names come in v2 |
| 4 | How ghosts appear | CodeLens marker above removal points in the editor, plus a separate read-only Lingr view showing ghosts inline | VS Code extensions cannot insert virtual lines between real lines |
| 5 | Files and retention | Git-tracked files only, plus a secrets blocklist and a custom exclude setting; prune at 7 days or 100 MB | Snapshots must never collect secrets or eat disk |
| 6 | Distribution | VS Code Marketplace and Open VSX, standard VS Code API only | Covers VS Code, Cursor, Windsurf, VSCodium, where agent users are |
| 7 | Performance | Explicit budgets enforced by automated tests in CI | A slow extension gets uninstalled; shift-left applies to speed too |
| 8 | Telemetry | None | Open source, and the code never leaves the machine |
| 9 | License | MIT | Most common for VS Code extensions; easiest to adopt |
| 10 | Name | Lingr, tagline “Code that lingers” | No conflicting dev tool found; Ghostline and BLine were rejected for collisions |

## Functional requirements

Each requirement lists its acceptance criteria as Given / When / Then. Each criterion becomes at least one automated test, written before the code.

### FR-1 Incoming lines

Lines added in the working tree and not yet committed are highlighted as incoming.

- **AC-1.1** Given a tracked file with a line added since HEAD, when the file is open, then that line shows the incoming highlight (gutter bar plus light background tint).
- **AC-1.2** Given an incoming line, when the change is committed, then the highlight is removed within the performance budget.
- **AC-1.3** Given an untracked new file, when it is opened, then every line shows as incoming.

### FR-2 Being-removed lines

Lines deleted in the working tree and not yet committed appear at their old position as being removed.

- **AC-2.1** Given a line deleted since HEAD, when the file is open, then a CodeLens marker appears at the deletion point and the Lingr view shows the line struck through in the being-removed color.
- **AC-2.2** Given a being-removed line, when the change is committed, then it becomes a commit ghost of age 1 (FR-4).

### FR-3 Session ghosts

Lines removed between save snapshots in the last N minutes appear as session ghosts.

- **AC-3.1** Given snapshot A contains line L and the next snapshot B does not, and B was taken within `lingr.sessionLookbackMinutes`, then L is a session ghost.
- **AC-3.2** Given a session ghost whose removing snapshot is older than the setting, then it is not shown.
- **AC-3.3** Given a line removed in one snapshot and restored with identical text at the same anchor in a later snapshot, then no ghost is shown for it.
- **AC-3.4** Given a removal that appears both in snapshots and in a commit, then only the commit ghost is shown (it carries the author and message).

### FR-4 Commit ghosts

Lines removed by the last N commits that touched the file appear as commit ghosts, labeled with their age.

- **AC-4.1** Given `lingr.commitLookback` = 2 and a line removed in the most recent commit touching the file, then it shows as a ghost labeled `-1`.
- **AC-4.2** Given a line removed 3 commits back and a look-back of 2, then it is not shown; raising the look-back to 3 shows it labeled `-3`.
- **AC-4.3** Given a look-back of 0, then no commit ghosts are shown.
- **AC-4.4** Given a file renamed within the look-back window, then ghosts from before the rename are still shown.
- **AC-4.5** Given a repository created with `git init --object-format=sha256` (64-character commit hashes), then commit ghosts, attribution and short hashes work exactly as in a SHA-1 repository. No code assumes a 40-character hash; the hash format is read from the repository, never inferred from length.

### FR-5 Ghost placement

A ghost appears directly after the nearest surviving line that preceded it when it was removed.

- **AC-5.1** Given a ghost whose anchor line still exists after later edits moved it, then the ghost follows the anchor to its new position.
- **AC-5.2** Given a ghost whose anchor line was itself later removed, then the ghost attaches to the next surviving line above it.
- **AC-5.3** Given no surviving line above it, then the ghost appears at the top of the file.
- **AC-5.4** Given several ghosts with the same anchor, then they appear in their original order, oldest removal last.

### FR-6 Look-back settings

- **AC-6.1** `lingr.sessionLookbackMinutes`: integer, default 60, range 0 to 1440. 0 hides session ghosts.
- **AC-6.2** `lingr.commitLookback`: integer, default 2, range 0 to 10. Values outside the range are clamped and a warning is shown once.
- **AC-6.3** Given either setting changes, then open editors and the Lingr view update without a reload.
- **AC-6.4** The command `Lingr: Set Look-back` opens a quick pick for both values.

### FR-7 Attribution

Hovering any highlighted line, ghost, or CodeLens marker shows who or what made the change and when.

- **AC-7.1** Commit ghosts show author name, relative and absolute date, short hash, and the commit message’s first line.
- **AC-7.2** Given a change that arrived through the editor’s own edit events, then the label is “You or in-editor tool”.
- **AC-7.3** Given a change written to disk while no matching editor edit event occurred, then the label is “External (agent or tool)”.
- **AC-7.4** Given a file changed externally while it has unsaved edits in the editor, then Lingr snapshots both versions and labels each by source.

### FR-8 CodeLens markers

- **AC-8.1** Given one or more ghost or being-removed lines at an anchor, then one CodeLens appears above the next line, e.g. `⟲ 2 lines removed · External · 14 min ago`.
- **AC-8.2** Given ghosts of mixed ages at one anchor, then the CodeLens summarizes the count and the most recent source and time.
- **AC-8.3** Given the CodeLens is clicked, then a peek window shows the removed lines with their attribution.
- **AC-8.4** CodeLens never edits the document and never shifts real line numbers.

### FR-9 Lingr view

A read-only panel shows the current file with every in-window ghost inline.

- **AC-9.1** The command `Lingr: Open Lingr View` opens the panel beside the active editor.
- **AC-9.2** The view shows real lines, incoming lines, being-removed lines, and ghost lines in their palette colors, with a gutter label for each ghost’s age (`-2`, `14m`).
- **AC-9.3** Given the user scrolls either the editor or the view, then the other scrolls to the matching real line.
- **AC-9.4** The view contains both look-back controls and updates live when they change.
- **AC-9.5** Clicking a line in the view shows its attribution (FR-7).
- **AC-9.6** The view is read-only; no text in it can be edited.

### FR-10 Palettes

- **AC-10.1** `lingr.theme`: `auto` (default, follows VS Code’s theme kind), `light`, `dark`, or `time`.
- **AC-10.2** Given `auto` and the VS Code theme changes, then Lingr’s colors switch without a reload.
- **AC-10.3** Given `time`, then the light palette is used between `lingr.dayStart` (default `07:00`) and `lingr.nightStart` (default `19:00`) local time, dark otherwise.
- **AC-10.4** Both palettes use blue for incoming, orange for being removed, and a distinct readable hue for ghosts; no state is shown by red versus green alone.
- **AC-10.5** Ghost text meets a contrast ratio of at least 4.5:1 against the editor background in both palettes; age is shown by label and bar weight, never by fading text below that ratio.
- **AC-10.6** High-contrast VS Code themes use the editor’s own high-contrast colors.

### FR-11 Toggle

- **AC-11.1** `lingr.enabled`, default true. The command `Lingr: Toggle` flips it.
- **AC-11.2** A status bar item shows Lingr’s state and toggles it on click.
- **AC-11.3** Given Lingr is disabled, then all decorations and CodeLens are removed and no snapshots are taken.

### FR-12 Snapshot store

- **AC-12.1** Given a save of an eligible file (NFR-S), then a snapshot is written to `.lingr/` at the workspace root.
- **AC-12.2** Given the first activation in a workspace, then `.lingr/` is added to `.gitignore` (created if missing) and the user is told once.
- **AC-12.3** Given `.lingr/` exceeds 100 MB or holds snapshots older than 7 days, then the oldest snapshots are deleted until both limits are met.
- **AC-12.4** The command `Lingr: Clear Session Snapshots` deletes all snapshots after a confirmation.
- **AC-12.5** Given two consecutive saves with identical content, then only one snapshot is stored.

### FR-13 Edge cases

- **AC-13.1** Given a workspace that is not a git repository, then incoming and being-removed highlights and commit ghosts are off, session ghosts still work, and the status bar says “No git repo”.
- **AC-13.2** Given a binary file, then Lingr does nothing for it.
- **AC-13.3** Given a file over 10,000 lines, then Lingr skips it and the status bar explains why.
- **AC-13.4** Given git is not installed or fails, then Lingr shows one error message, falls back to session ghosts, and never crashes the extension host.
- **AC-13.5** Given line-ending-only or trailing-whitespace-only changes, then they are not shown as changes.

## Non-functional requirements

Each budget and rule here is enforced by an automated test in CI; a violation fails the build.

### NFR-P Performance

| ID | Requirement | Budget |
| --- | --- | --- |
| P-1 | Typing is never blocked; all git and snapshot work runs asynchronously | 0 ms on the typing path |
| P-2 | Highlights and CodeLens update after a save, files under 5,000 lines | ≤ 200 ms |
| P-3 | Writing one snapshot | ≤ 50 ms |
| P-4 | Git history per commit is read once and cached; never re-read on save | 1 read per commit |
| P-5 | Only the commits needed for the current look-back are read | ≤ `commitLookback` commits per file |
| P-6 | Files over the size limit are skipped | > 10,000 lines |
| P-7 | Extension activation time | ≤ 300 ms |

### NFR-S Security and privacy

- **S-1** Lingr makes no network requests in v1. A test fails the build if any network module is imported by extension code.
- **S-2** Only files tracked by git, or untracked but not ignored, are snapshotted. Anything `.gitignore` ignores, Lingr ignores.
- **S-3** These patterns are never snapshotted, even if not gitignored: `.env*`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, `id_rsa*`, `id_ed25519*`, `credentials*`, `*.keystore`, `.npmrc`, `.pypirc`.
- **S-4** `lingr.exclude` accepts extra glob patterns; they are applied on top of S-2 and S-3, never instead of them.
- **S-5** Binary files and files over 1 MB are never snapshotted.
- **S-6** `.lingr/` is gitignored on first activation (AC-12.2) so snapshots are never committed.
- **S-7** No telemetry, analytics, or crash reporting of any kind.
- **S-8** Dependencies are scanned for known vulnerabilities in CI; a high or critical finding fails the build.

### NFR-C Compatibility

- **C-1** Uses only the stable, public VS Code extension API. No proposed APIs.
- **C-2** Published to the VS Code Marketplace and Open VSX from the same build on each release.
- **C-3** Runs on Windows, macOS, and Linux; CI tests all three.
- **C-4** Works in VS Code and its forks that install from Open VSX (Cursor, Windsurf, VSCodium).
- **C-5** Requires git 2.20 or newer on the PATH for git features; works without git per AC-13.1.
- **C-6** Works for any text file regardless of programming language; no language-specific logic in v1.

### NFR-Q Quality and process

- **Q-1** Test-first: every acceptance criterion has a failing test before its implementation is merged.
- **Q-2** The core engine (history reading, diffing, ghost placement, attribution) has no `vscode` imports and holds at least 80% of all tests.
- **Q-3** Line coverage of the core engine is at least 90%.
- **Q-4** CI runs on every push: type check, lint, unit tests, integration tests, performance tests, dependency scan.
- **Q-5** Every bug fix starts with a failing test that reproduces it.

## Design decisions

All Design-phase decisions are final for v1.

| # | Area | Choice | Detail |
| --- | --- | --- | --- |
| D-1 | Git access | git command-line tool | Path from VS Code’s built-in git extension, fallback to `git` on the PATH |
| D-2 | Lingr view | Virtual read-only document (`lingr:` scheme) | Ghosts written as real lines in the virtual doc and colored with decorations; native highlighting, search, minimap, screen reader support; look-back controls as a clickable line at the top opening a quick pick |
| D-3 | Diffs | Hybrid, Myers algorithm in both | Commit diffs from git with `--diff-algorithm=myers`, cached per commit; snapshot diffs in-process with the `diff` (jsdiff) package; whitespace-only and line-ending-only changes ignored |
| D-4 | Snapshot format | Gzipped full copies, content-addressed | Stored as `.lingr/objects/<sha256>.gz`; one index per source file (`.lingr/index/<path hash>.jsonl`) recording timestamp, content hash, source label |
| D-5 | You vs. External | Editor saves plus file watcher, matched by content hash | Editor save records its hash and snapshots as “You or in-editor tool”; a watcher change with a different hash snapshots as “External”; external writes batched per file for 300 ms; first-seen files use git HEAD as baseline |
| D-6 | Ghost anchors | Follow the chain of diffs, content-match fallback | Anchor mapped forward through each later diff; a deleted anchor moves up to the nearest surviving line; broken chain falls back to matching the anchor plus 2 lines of context each side; if that fails, top of file marked “position uncertain” |
| D-7 | Palette | Blue / orange / purple | See table below; overridable through `lingr.colors.*` |
| D-8 | Virtual-lines spike | First build task | Design does not depend on the result; a stable inline API, if found, is noted for v2 |

**Palette (all text verified at or above 4.5:1)**

| State | Light | Contrast | Dark | Contrast | Non-color cue |
| --- | --- | --- | --- | --- | --- |
| Incoming | `#0969DA` bar, 8% tint | 5.2:1 | `#58A6FF` bar, 8% tint | 6.6:1 | Solid gutter bar |
| Being removed | `#953800` text | 7.4:1 | `#FFA657` text | 8.6:1 | Strikethrough |
| Commit ghost | `#6639BA` italic text | 7.3:1 | `#D2A8FF` italic text | 8.6:1 | Solid bar, age label `-1`, `-2` |
| Session ghost | `#6639BA` italic text | 7.3:1 | `#D2A8FF` italic text | 8.6:1 | Dashed bar, time label `14m` |

Older ghosts get a thinner, lighter gutter bar; their text color never changes.

## Architecture

*Diagram: All history logic lives in a core engine with no VS Code imports (Lingr architecture · core engine between two thin VS Code layers)*

Saves and file-watcher events feed the snapshot store; the git reader pulls recent commits; the diff engine and ghost builder turn both into one model that the VS Code layer paints. The highlighted ghost builder holds the hardest logic and gets the heaviest test suite.

## Test design

Tests are designed before the build starts; every decision below is final for v1.

| # | Area | Choice | Detail |
| --- | --- | --- | --- |
| T-1 | Frameworks | Vitest for the core engine; `@vscode/test-electron` with Mocha for the VS Code layer | Core tests never launch VS Code; integration tests run in a real VS Code instance |
| T-2 | Test history | Fixture repos built in test setup with real git; in-memory version lists for diff and ghost logic | Fixed author names and `GIT_AUTHOR_DATE` / `GIT_COMMITTER_DATE` so results are identical every run; temporary repos deleted after each test |
| T-3 | Traceability | AC ID at the start of every test name, checked by CI | Requirements live in `docs/requirements.md`; every AC starts as a `test.todo`; CI fails on an AC with no test or a test naming an unknown AC; any remaining todo blocks a release |
| T-4 | Performance | Counting tests plus median timing tests | P-1, P-4, P-5 counted (spawns on save, git reads, commits read); P-2, P-3, P-7 timed as the median of 20 runs on fixed 1,000 / 5,000 / 10,000-line fixtures; main-branch timings logged for trends |
| T-5 | Security | Layered | Fake secrets in blocklisted files must never appear in unpacked `.lingr` contents; network modules banned by lint and made to throw at runtime; `../` paths and outside-pointing symlinks never read; CodeQL on every pull request; gitleaks on the repo |
| T-6 | Anchor logic | Examples, property-based, mutation | fast-check generates random edit histories every run; nightly Stryker mutation testing on the ghost builder |
| T-7 | Real-world | Agent replay, dogfooding, pre-release | See below |

**Property-based invariants (T-6).** These must hold for every generated history:

1. Removing ghost lines from the Lingr view yields exactly the current file.
2. Every ghost’s text existed in an earlier version of the file.
3. A line removed and restored with identical text at the same anchor never shows a ghost.
4. Ghosts sharing an anchor keep their original order.

A shrunk failing case found by fast-check is added as a permanent example test before the fix.

**Before v1.0 ships (T-7)**

1. Agent replay tests: automated integration tests imitating an agent with bursts of external disk writes, several files at once, and files never opened in the editor. They assert External labels, 300 ms batching, and no editor lag.
2. Dogfooding: Lingr is built with Claude Code while Lingr runs. Every annoyance becomes an issue; every bug starts as a failing test.
3. Pre-release: published as a pre-release on the Marketplace and Open VSX for two weeks. Ten testing agents each drive a real VS Code with Lingr and try to break it in one area (agent edits, in-editor edits, git operations, renames, unusual files, settings and commands, unusual workspaces, the Lingr view, snapshot safety, long sessions). Confirmed problems become GitHub issues; anyone using the pre-release can report more the same way.

**CI pipeline, every push:** type check, lint (including the network ban), core unit and property tests, integration tests on Windows, macOS and Linux, counting and timing tests, AC traceability check, dependency scan, CodeQL, gitleaks. **Nightly:** Stryker mutation run on the ghost builder.

## Glossary

| Term | Meaning |
| --- | --- |
| Incoming line | A line added in the working tree, not yet committed |
| Being-removed line | A line deleted in the working tree, not yet committed |
| Ghost | A line removed earlier that Lingr shows where it used to be |
| Session ghost | A ghost found by comparing save snapshots within the session look-back minutes |
| Commit ghost | A ghost found in the diffs of the last N commits that touched the file |
| Anchor | The surviving line a ghost is shown after |
| Snapshot | A copy of an eligible file’s content, stored in `.lingr/` on save |
| Look-back | How far back ghosts are shown: minutes for session ghosts, commit count for commit ghosts |
| External change | A change written to disk with no matching editor edit event, usually by an agent or tool |
| Lingr view | The read-only side panel showing the file with ghosts inline |
| Core engine | The VS Code-independent TypeScript module holding all history and placement logic |

## Roadmap and open items

v1 ships the history view; later versions add understanding, then guidance.

1. **v1, history view:** everything in this doc.
2. **v2, understanding:** plain-language explanations of each change using the developer’s own API key; agent-specific attribution through integrations such as Claude Code hooks.
3. **v3, guidance:** history-aware suggestions (restore a risky removal, finish a half-done change, catch abandoned TODOs, follow the developer’s own patterns). Pattern checks that need no AI ship first.
4. **Candidate, v2 or v3:** goal-drift detection. The developer or agent states a session goal and Lingr flags changes outside it.

**Open items for the Design phase**

- [ ] Spike: confirm the stable VS Code API cannot insert virtual lines between real lines. First build task (D-8).
- [x] Lingr view technology: resolved in D-2.
- [x] Git access: resolved in D-1.
- [x] Diff algorithm and library: resolved in D-3.
- [x] Snapshot format: resolved in D-4.
- [x] External change detection: resolved in D-5.
- [x] Exact palette colors: resolved in D-7.
- [x] Ghost anchor tracking algorithm: resolved in D-6.
