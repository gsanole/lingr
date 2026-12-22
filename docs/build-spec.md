# Lingr v1 build spec

Dec 18, 2026 · @Gustavo

This is the complete build plan for Lingr v1, written for Claude Code. Every decision is made; the companion doc [Lingr v1 requirements](https://claude.ai/artifact/XNHK7cy4w6RvxysCepGa2a) holds the requirements, acceptance criteria (ACs), design and test design this spec builds on.

## Rules for the coding agent

Follow these rules on every task; they override any habit or default.

1. **Do not reopen decisions.** Everything in this spec and the requirements doc is decided. Do not propose alternatives, swap libraries, or rename things.
2. **Test first, always.** For each AC: turn its `test.todo` into a failing test, run it and see it fail, write the smallest code that passes, then refactor with the tests green. Never write production code without a failing test that needs it.
3. **Work milestone by milestone, in order.** Do not start a milestone until the previous one meets its done criteria.
4. **One AC at a time.** Commit after each AC goes green, with the AC ID in the commit message.
5. **Stop and ask only when** two ACs contradict each other, an AC is impossible with the stable VS Code API, or a performance budget cannot be met after a real attempt. State the conflict in one paragraph with the AC IDs. Do not stop for anything else.
6. **Never handle secrets.** Do not create, read, print, or store publishing tokens. The human adds `VSCE_PAT` and `OVSX_PAT` to GitHub secrets.
7. **Never weaken a test or a budget to make it pass.** If a test seems wrong, stop and ask (rule 5).
8. **Keep the core pure.** Nothing under `src/core/` imports `vscode`. Lint enforces it; do not disable the rule.

## Stack and tooling

Use exactly these; pin exact versions in `package.json` at the latest stable release on the day M0 starts.

| Area | Choice |
| --- | --- |
| Language | TypeScript, `strict: true`, `noUncheckedIndexedAccess: true`, target ES2022, module Node16 |
| Runtime for tooling | Node.js 22 LTS (`.nvmrc` and `engines.node`) |
| Package manager | npm, with `package-lock.json` committed |
| VS Code engine | `engines.vscode` `^1.95.0`; `@types/vscode` pinned to `1.95.0` so no newer API sneaks in |
| Bundler | esbuild, single CommonJS bundle `dist/extension.js`, `vscode` external |
| Diff library | `diff` (jsdiff), line mode, Myers |
| Core tests | Vitest, with `@vitest/coverage-v8` |
| Property tests | fast-check |
| Mutation tests | Stryker (`@stryker-mutator/core` + Vitest runner), ghost builder only |
| Integration tests | `@vscode/test-electron` + Mocha |
| Lint and format | ESLint flat config with typescript-eslint; Prettier, default settings except `printWidth: 100` |
| Packaging | `@vscode/vsce` (Marketplace), `ovsx` (Open VSX) |
| Security in CI | `npm audit --audit-level=high`, GitHub CodeQL, gitleaks |
| Extension identity | name `lingr`, displayName `Lingr`, publisher `gsanole`, repository `github.com/gsanole/lingr`, license MIT |
| Runtime dependencies | `diff` only. Any other runtime dependency is forbidden in v1. |

## Repository layout

Create exactly this structure in M0; later milestones fill it in.

```
lingr/
  docs/
    requirements.md        exported from the requirements doc; source of AC IDs
    build-spec.md          this spec
  src/
    core/                  NO vscode imports (lint-enforced)
      model.ts             shared types: FileVersion, Ghost, Change, Source, Attribution
      diff/                jsdiff wrapper, whitespace and line-ending normalization
      git/                 git CLI runner, commit reader, per-commit cache
      snapshots/           content-addressed store, index files, pruning, eligibility rules
      ghosts/              ghost builder, anchor chain mapping, content-match fallback
      attribution/         source labels and commit metadata
      eligibility.ts       gitignore check, secrets blocklist, size and binary rules
    vscode/
      extension.ts         activate / deactivate, wiring only
      events.ts            save events, file watcher, 300 ms batching, hash matching
      decorations.ts       incoming, being-removed, palette application
      codelens.ts          removal markers and peek
      lingrView.ts         lingr: scheme virtual document and its decorations
      settings.ts          settings read and change events
      statusBar.ts         toggle and status messages
  test/
    core/                  Vitest unit and property tests
    integration/           VS Code runner tests, including agent replay
    perf/                  counting and timing tests, fixtures of 1k / 5k / 10k lines
    security/              secrets, no-network, path safety
    helpers/fixture.ts     temporary git repo builder with fixed authors and dates
  scripts/
    check-traceability.ts  AC IDs in docs/requirements.md vs. test names
  .github/workflows/       ci.yml, nightly.yml, release.yml
```

The fixture helper’s API is fixed. fixture() creates a SHA-1 repository; fixture({ objectFormat: “sha256” }) creates a SHA-256 one for AC-4.5:

```ts
const repo = await fixture()
  .commit("payments.py", v1, { author: "Dana" })
  .commit("payments.py", v2)
  .write("payments.py", v3)   // uncommitted working-tree change
  .build();                   // returns { dir, cleanup }
```

## Coding rules

Each rule below is enforced by lint or a test, so a violation fails CI.

| Rule | Enforcement |
| --- | --- |
| `src/core/` never imports `vscode` | ESLint `no-restricted-imports` scoped to `src/core/**` |
| No network code anywhere in `src/` | ESLint `no-restricted-imports` for `http`, `https`, `net`, `tls`, `dgram`, `undici`, `node-fetch`; `no-restricted-globals` for `fetch`, `XMLHttpRequest`, `WebSocket` |
| No synchronous file or process calls on the editor path | ESLint bans `*Sync` from `fs` and `child_process` in `src/vscode/**` |
| Git is always run with an argument array, never a shell string | ESLint bans `exec`; only `execFile` / `spawn` with `shell: false` |
| Every path is resolved and checked to be inside the workspace before reading | `src/core/eligibility.ts` is the only place paths are accepted; security tests cover `../` and symlinks |
| No `any`, no non-null `!` assertions | typescript-eslint `no-explicit-any`, `no-non-null-assertion` |
| Errors never crash the extension host | Every event handler wraps its body; integration test forces git failure (AC-13.4) |
| Test names start with an AC ID or a rule ID (`AC-4.2:`, `P-3:`, `S-1:`) | `scripts/check-traceability.ts` |

Settings keys, commands and defaults come only from the requirements doc: `lingr.enabled`, `lingr.sessionLookbackMinutes`, `lingr.commitLookback`, `lingr.exclude`, `lingr.theme`, `lingr.dayStart`, `lingr.nightStart`, `lingr.colors.*`; commands `Lingr: Toggle`, `Lingr: Open Lingr View`, `Lingr: Set Look-back`, `Lingr: Clear Session Snapshots`.

## Milestones

Nine milestones, in order; each ends only when its done criteria pass in CI.

1. **M0 Setup and spike**
   - Scaffold the repo layout, tooling, lint rules, and all three workflows.
   - Export the requirements doc to `docs/requirements.md`; write `check-traceability.ts`; create a `test.todo` for every AC and every P, S, C, Q rule.
   - Write the fixture helper with its own tests. Add .github/dependabot.yml with weekly update checks for npm and github-actions, minor and patch updates grouped into one pull request per ecosystem.
   - Spike D-8: confirm the stable API cannot insert virtual lines; record the finding in `docs/spike-virtual-lines.md`.
   - **Done when:** CI is green on all three OSes, traceability reports every AC as todo, and an empty extension activates in under 300 ms (P-7).
2. **M1 Diff engine and ghost builder (in memory)**
   - FR-5 (all ACs), the logic behind FR-3 and FR-4 using plain version lists, AC-13.5.
   - The four property-based invariants from T-6.
   - **Done when:** all M1 ACs pass, invariants pass 1,000 generated runs, core coverage is at least 90%, and the first Stryker run is recorded as a baseline.
3. **M2 Git reader**
   - AC-4.1 to AC-4.5, per-commit cache, path from VS Code’s git extension with PATH fallback.
   - Counting tests P-4 and P-5.
   - **Done when:** M2 ACs and P-4, P-5 pass against fixture repos.
4. **M3 Snapshot store and security**
   - FR-12 (all ACs), S-2 to S-6, eligibility rules.
   - Security tests: fake secrets never appear in unpacked `.lingr`; `../` paths and outside symlinks rejected.
   - P-3 timing test.
   - **Done when:** M3 ACs, S-2 to S-6, and P-3 pass.
5. **M4 Events and attribution**
   - D-5 pipeline: save events, file watcher, 300 ms batching, hash matching, HEAD baseline.
   - FR-7 (all ACs), AC-3.1 to AC-3.4 end to end.
   - Agent replay integration tests.
   - **Done when:** M4 ACs and agent replay tests pass, and P-1 counting test shows zero spawns on the typing path.
6. **M5 Editor surface**
   - FR-1, FR-2, FR-6, FR-8, FR-10, FR-11.
   - Palette from the requirements doc, contrast test for AC-10.5.
   - **Done when:** M5 ACs pass and P-2 meets 200 ms on the 5,000-line fixture.
7. **M6 Lingr view**
   - FR-9 (all ACs) as a `lingr:` virtual document per D-2.
   - **Done when:** M6 ACs pass and invariant 1 holds against the rendered view.
8. **M7 Edge cases and hardening**
   - FR-13 (all ACs), P-6, remaining S and C rules, CodeQL and gitleaks clean.
   - **Done when:** traceability shows zero todos and all nightly runs of the last 3 days are green.
9. **M8 Pre-release**
   - README with a GIF of ghosts appearing, CHANGELOG, Marketplace and Open VSX listing text.
   - Publish `0.9.0` as a pre-release; two weeks of pre-release with ten testing agents, each driving a real VS Code through `test/demo/explore.ts` to break Lingr in one area (T-7). Must-fix findings are filed as `v1-blocker` issues.
   - **Done when:** every issue labeled `v1-blocker` is closed, each fix starting from a failing test.

## CI, branching and release

Three GitHub Actions workflows; `main` is protected and only receives green pull requests.

| Workflow | Trigger | Steps |
| --- | --- | --- |
| `ci.yml` | Every push and pull request | Type check, lint, Prettier check, core unit and property tests with coverage, integration tests on `ubuntu-latest`, `macos-latest`, `windows-latest`, counting and timing tests, traceability check (todos allowed), `npm audit`, CodeQL, gitleaks |
| `nightly.yml` | Daily at 08:00 UTC | Stryker on `src/core/ghosts/`, perf timings appended to the trend log artifact |
| `release.yml` | Tag `v*` | Full `ci.yml` suite, traceability check with zero todos, `vsce package`, publish to Marketplace with `VSCE_PAT` and Open VSX with `OVSX_PAT`; tags with `-pre` publish as pre-release |

- **Branches:** short-lived feature branches off `main`, one pull request per AC group or milestone step.
- **Commits:** Conventional Commits with the AC ID, e.g. `feat(ghosts): AC-5.2 move ghost up when anchor is deleted`.
- **Versions:** semantic versioning. Pre-release `0.9.x`, first stable `1.0.0`.
- **Secrets:** `VSCE_PAT` and `OVSX_PAT` are added by the human; the agent never sees them.

## Definition of done for v1.0

v1.0.0 ships only when every box below is checked.

- [ ] Traceability: every AC and every P, S, C, Q rule has at least one passing test; zero todos.
- [ ] CI green on Windows, macOS and Linux for the release commit.
- [ ] Core engine coverage at least 90%; Stryker mutation score on the ghost builder at or above the M1 baseline.
- [ ] All performance budgets met: counting tests exact, timing medians within budget.
- [ ] Security: no network imports, no secrets in `.lingr` under test, CodeQL and gitleaks clean, `npm audit` with no high or critical findings.
- [ ] Two weeks of pre-release with no open `v1-blocker` issues.
- [ ] README, CHANGELOG and both store listings published; the README states the privacy promise: your code never leaves your machine.
- [ ] Same `.vsix` published to the VS Code Marketplace and Open VSX.
