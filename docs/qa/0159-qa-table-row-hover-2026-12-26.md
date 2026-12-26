# QA Plan: Table row hover fill

_Generated 2026-12-26 · against `2082949c` (clean) · covers issue #423_

## Summary
- The header rows, the group header rows and the empty state of the shell `DataTable` stay flat under the pointer.
- Data rows still take the hover fill.

## Environment
- Branch under test: `issue-423-stop-the-data-table-empty-state-and-header-rows`.
- Screenshots: captured from a temporary page in `.dev/playground` (`saasaloy add admin --with database-postgres`), before the rebase onto `b33f6993`. The rebase did not change `TableRow` or the three override class strings.

- [ ] Environment ready

## Test cases at a glance

Priority legend: 🔴 Critical · 🟡 Normal · 🟢 Low

| # | Scenario | Test case | Priority |
|------|----------|-----------|----------|
| TC-1.1 | 1: Screenshots | The empty state and the group header look right under the pointer | 🟢 Low |

## Scenario 1: Screenshots

**Setup.** Open the gallery at `~/qakit/0159-qa-table-row-hover-2026-12-26/index.html` on the dev box.

- [ ] Setup complete

### TC-1.1: The empty state and the group header look right under the pointer  ·  🟢 Low

**Goal.** The rows that are not data look inert.

**Steps**

1. Compare each `before` image with its `after` image.
   - [ ] The empty state has no fill under the pointer in light and dark
     - screenshots: `before-light-empty.png`, `after-light-empty.png`, `before-dark-empty.png`, `after-dark-empty.png`
   - [ ] The group header keeps its own tone under the pointer in light and dark
     - screenshots: `before-light-group.png`, `after-light-group.png`, `before-dark-group.png`, `after-dark-group.png`

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

**Reset.** No reset.

## Automated verification (by AI agent)
_Checks the agent ran itself. No action needed from the tester._

Browser checks read the computed `background-color` of the row at rest and under the pointer, in headless Chromium at 1440 px, in light and dark.

- ✅ C1: empty state row, no change under the pointer. Before the fix it took `accent/50`.
- ✅ C2: header row, no change under the pointer. Before the fix it took `accent/50`.
- ✅ C3: group header row, stays at `muted/40`. Before the fix it went to `accent/50`.
- ✅ C4: data row, goes from transparent to `accent/50`, the same as before.
- ✅ C5: selected row and card table header, the same as before.
- ✅ The issue's workaround in `data-table.tsx` gives the same results on the old `TableRow`, and the two fixes together do too. A project that carries the workaround keeps working.
- ✅ `scripts/table-row-hover.test.ts`: two of three tests fail on the old `TableRow`, and all three pass on the fix.
- ✅ Every script of `pnpm gate` at `2082949c`, run as separate commands. `test:scripts` (a Codex process test) and the CLI suite (a 5 s test timeout) each failed one test while the box was under load, and each full step passed on a rerun.
- ✅ `pnpm scaffold:check` at `2082949c`: a fresh project with 15 modules passes `pnpm check`.

## Not covered / needs human judgment
- The card list below 768 px. It draws no `TableRow`.
- A project's own row inside `<Table variant="card">`. No shipped screen uses a card table.

## Overall result

- [ ] Pass: every case passed
- [ ] Fail: at least one case failed
- [ ] Partial: cases were skipped or not reached
