# QA Plan: Docked detail panel transition and outside click

_Generated 2026-12-26 · against `36d32af6` (clean) · covers issue #424, the shell module's `PageLayout`_

## Summary
- At `md` and up, the docked detail panel fades and slides in and out, and a click on empty space in the list column closes it.
- Working means: no click on a row, a control, a menu, a dialog or a toast closes the panel, and the bottom sheet below `md` behaves as before.

## Environment
- A playground with `database-postgres`, `auth`, `admin`, `waitlist`, `e2e` and `command`. `pnpm verify:e2e` builds it without `command`.
- Sign in to admin as `superadmin@example.test`. The seed prints the password.

```sh
pnpm verify:e2e
```

- [ ] Environment ready

## Test cases at a glance

Priority legend: 🔴 Critical · 🟡 Normal · 🟢 Low

| # | Scenario | Test case | Priority |
|------|----------|-----------|----------|
| TC-1.1 | 1: Seeded admin, `/users` at 1280 px | The motion feels right | 🟢 Low |

## Scenario 1: Seeded admin, `/users` at 1280 px

### TC-1.1: The motion feels right · 🟢 Low

**Goal.** The transition reads as one short movement and does not slow the work.

1. Click a row, click another row, then click empty space under the rows.
   - [ ] The 200 ms entry and the 150 ms exit look smooth, and the table's jump to full width after the exit is acceptable.

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

## Automated verification

The specs named here are in `modules/shell/files/e2e/specs/detail-panel.spec.ts`. The one-off checks ran from a throwaway Playwright file that is not committed.

| Check | How | Result |
|---|---|---|
| Entry runs an opacity and a translate transition | spec | ✅ |
| The panel stays mounted and `inert` until the exit ends | spec | ✅ |
| The slide adds no sideways scroll | spec, seen red before the clip | ✅ |
| A click under the rows, on the page header or on the empty state closes the panel | spec | ✅ |
| Another row, by its cell or its button, switches the panel | spec | ✅ |
| A sort header and a filter chip keep the panel | spec | ✅ |
| A drag that selects list text keeps the panel | spec | ✅ |
| A click in a node on the body keeps the panel | spec | ✅ |
| Reopen during the exit keeps the panel | spec | ✅ |
| Reduced motion fades with no slide, then unmounts | spec | ✅ |
| Escape closes the panel | `command-keyboard.spec.ts` and one-off | ✅ |
| Real dialog and its backdrop, select, user menu and its dismiss click, toast: the panel stays | one-off on `/members` | ✅ |
| Remove a member from a dialog inside the panel: dialog and panel leave together, no scroll lock left | one-off | ✅ |
| 390 px: the bottom sheet opens and closes, and no dock mounts; a resize to 1280 px moves the open detail to the dock | one-off | ✅ |
| No console error on the members screen | one-off | ✅ |
| The click rule | `detail-dismiss.test.ts`, 10 tests | ✅ |

On the layout from `main`, the outside click, transition, reopen and reduced motion specs fail.

## Not covered
- Safari and Firefox. The suite runs Chromium only.
- A right-to-left page. The slide always comes from the physical right.
