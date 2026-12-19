# Mutation testing baseline (M1)

First Stryker run on the ghost builder (`src/core/ghosts/`), recorded as the M1 baseline. The v1.0 definition of done requires the score on the ghost builder to stay at or above it; `stryker.config.json` sets `thresholds.break` to 95, so the nightly run fails below that.

- **Date:** 2026-12-19
- **Commit:** `7a6d546`
- **Mutation score:** **95.51%** (97.14% of covered mutants)

| File         | Killed  | Timeout | Survived | No coverage |
| ------------ | ------- | ------- | -------- | ----------- |
| `trace.ts`   | 93      | 4       | 4        | 3           |
| `combine.ts` | 25      | 0       | 1        | 0           |
| `commits.ts` | 16      | 0       | 0        | 0           |
| `session.ts` | 18      | 0       | 0        | 0           |
| `view.ts`    | 14      | 0       | 0        | 0           |
| **Total**    | **166** | **4**   | **5**    | **3**       |

## Mutants left alive, and why

All eight behave exactly like the original code, so no test can kill them.

- **No coverage (3), `trace.ts`:** the `?? []` and `?? ""` fallbacks on `chain[step - 1]`, `chain[step]` and `oldLines[line]`. They exist for `noUncheckedIndexedAccess`; the indexes are always in range.
- **`trace.ts`, `added` declared as `["Stryker was here"]`:** the stray string has no `start` or `count`, so its loop runs zero times.
- **`trace.ts`, `best === undefined || g.removedBy > best.removedBy` made `true` or `>=`:** ghosts are kept in the order they were removed, so the last match is already the most recent removal.
- **`trace.ts` and `combine.ts`, `if (best/match !== undefined)` made `true`:** adding `undefined` to the set changes nothing.

## How the first run improved the tests

The first run scored 93.55%. It showed that letting the restore loop read one line past an added block went unnoticed; an AC-3.3 example now catches it. It also showed two pieces of logic no test needed (a separate top-of-file check and a file-order tie-break in the sort), which were removed.
