# Plan: The seven strong candidates from refactor survey 0004

Grilled: 2026-12-13

## Context

Refactor survey [0004](../refactor/0004-refactor-full-project-2026-12-13.md) ranked 20 candidates and rated seven of them strong. Each strong candidate is a rule that lives in two or three places, or a rule that only a full stack of collaborators can test. Two of the copies have already drifted into defects a user sees:

- The app avatar breaks for a name that starts with an emoji. Commit `dd8c11e3` fixed `initialsOf` in admin only, and app `lib/initials.ts:16` still takes `part[0]`, half of a surrogate pair.
- Admin shows stale nav counts after the browser restores a page from its back-forward cache. App `useNavCounts` listens for `pageshow`; admin's does not (`admin/files/src/components/app-shell.tsx:182-190`).

The other five copies have not broken yet, but each has a known disagreement: `add` and `doctor` give different verdicts on one descriptor, the wiki generator and the site carry two tier rules, and `ecommerce` restates the payment review rule and the payment status map.

Goal: each rule that a module, the CLI or the tool repo needs in more than one place has one owner, and the behaviour of each owner tests through its own interface with plain inputs.

Target: every rule below goes from its 0004 baseline to exactly one implementation, checked by the greps in Phase 7's `Done when:` line.

| Rule | Baseline in 0004 |
| --- | --- |
| `initialsOf` | 2 copies (admin, app), 31 differing lines |
| `resolveDestination` body | 2 copies, 28 differing lines |
| `recordIcon` | 2 copies |
| route error component | 2 copies |
| back-forward cache refresh of nav counts | 1 of 2 apps |
| payment `reviewable` rule | 3 copies |
| payment code to HTTP status map | 2 copies |
| `payments` row to `Payment` cast | 4 `as unknown as` sites in `ecommerce` |
| retired-kind translation for a descriptor | 2 verdicts (`add` trims, `doctor` refuses) |
| module tier rule | 2 copies (`docs-generate.ts`, `module-catalog.ts`) |
| requirement messages in `add` | 2 copies of `formatUnansweredWith` and `formatMissingRequirements` |

## Design decisions (settled)

| Decision | Resolution |
|----------|-----------|
| Scope | Candidates 1 to 7 of survey 0004, the seven rated strong. Candidates 8 to 20 are out of scope. The owner chose this on 2026-12-13. |
| Tracking | One GitHub issue for the whole plan. |
| Follow-up issues | Three issues, labelled `needs-planning`, each linking survey 0004: CLI engine (candidates 8, 13, 20), modules (9, 10, 11, 12, 16, 17, 18), scripts (14, 15, 19). Filed on 2026-12-13 as #441 (CLI engine), #442 (modules) and #443 (scripts); approved by the owner on 2026-12-13. |
| PR shape | One PR with one commit for each phase, confirmed by the owner on 2026-12-13 knowing that PR #391 (84 files) was too big. Each phase leaves the repo green on its own. The PR body carries a table of the seven commits, one row per phase with its SHA and `Done when:` check, so a reviewer reads the PR commit by commit. |
| Visual reference | The avatar and nav-count behaviour that `admin` ships today is the reference for both apps. Approved by the owner on 2026-12-13, with no mockup round, because the change makes app match admin and adds no new screen. |
| UI house rules | No layout, colour or copy change. The only visible changes are the two defect fixes above. |
| Shell owns the session-free app glue | `@repo/ui/lib/shell/` gains `initials.ts`, `destination.ts`, `record-icon.ts` and `restored-page.ts`; `@repo/ui/components/shell/` gains `route-error.tsx`. Each app keeps its own data: auth paths, nav icon rows, session headers and TanStack Query wiring. |
| Shell dependencies | The shell takes no new dependency. `restored-page.ts` is a plain listener factory, `onRestoredPage(listener, target = window): () => void`, which each app's `useNavCounts` calls inside its `useEffect`. The `target` parameter lets a `node:test` file pass a plain `EventTarget` with no DOM shim. |
| Route error props | The shell's route error component declares its own `{ error, reset }` props that match the router's `ErrorComponentProps` shape, so the shell does not import `@tanstack/react-router`. |
| `resolveDestination` input | `resolveDestination(search, { authPaths, isKnownRoute })`. Admin's `lib/redirect.ts` passes `["/login"]`; app's passes `AUTH_PATHS`, which keeps reading `redirect.generated.ts`. Both `lib/redirect.ts` files stay, so `auth-phone` and `app/routes/__root.tsx` keep their imports. |
| Other importers of `initialsOf` | `cms` (`admin/routes/cms/$collection/index.tsx:25`) and `teams` (`admin/routes/teams.tsx:28`) change their import to `@repo/ui/lib/shell/initials`. No re-export stays at `@admin/lib/initials`, for first-party or third-party modules. The `admin` 0012 note says: "`@admin/lib/initials` is now `@repo/ui/lib/shell/initials`", and its `pnpm typecheck` verify step catches a third-party import of the old path. Chosen by the owner on 2026-12-13. |
| Owner-edited deleted files | An owner who edited `src/lib/initials.ts` or `src/components/route-error.tsx` gets `upstream-deleted-owner-edited` (`engine/apply.ts:82,115`): the file stays, and nothing imports it any more. The `admin` 0012 and `app` 0008 notes carry a "What you do" step: move the change into `@repo/ui/lib/shell/initials.ts` or `@repo/ui/components/shell/route-error.tsx`, then delete the old file. Chosen by the owner on 2026-12-13. |
| Payment owns its rules | `@repo/payment` exports `isReviewable(payment)` from `define.ts` and uses it for `reviewableFrom`. The payment api exports `toPayment(row)` from `payment-store.ts` and `paymentErrorStatus` from `routes/payment.ts`. `ecommerce` calls these and drops `asPayment`, its `reviewable` expression and `PAYMENT_STATUS`. The import direction already exists: `ecommerce`'s `routes/ecommerce.ts:66` and `routes/admin-ecommerce.ts:116` import `../payment-store`. `shopError` returns a plain `Response` (`http.ts:43`), so no `hc` response type changes. |
| Retired table kinds | `add` and `doctor` both refuse a retired table patch kind (such as `plugin-array`) in a descriptor at the running CLI's own release, and translate it only at an older release ref. This follows `retired-keys.ts:5-7` and plan 0117. Chosen by the owner on 2026-12-13. The refusal names the module, the retired kind and the kind that replaced it, and points to `saasaloy doctor` (ADR 0046). |
| One descriptor read | A new `readDescriptor(raw, { atOldRef })` in `packages/cli/src/lib/descriptor.ts` translates retired keys and kinds, validates against the schema, and returns `{ item }` or `{ errors }`. `loadModuleFolder` and `doctor` both call it. `dropLegacyTablePatches` moves into `retired-keys.ts` under the same `atOldRef` gate. It is a new file and not part of `lib/registry.ts`, because `lib/doctor.ts` does not import `registry.ts` and its remote registry source. |
| Doctor rules | A pure `checkDescriptor(raw, { module, siblings, aliases })` in `lib/doctor.ts` holds every rule that reads only the parsed descriptor. `checkTarget` owns every disk read. |
| Requirement settling | `settleRequirements({ requested, with, unmetOf, ask, canAsk })` in `lib/requires.ts`, beside `singleOptions`. `unmetOf` is injected, so `unmetRequirements` in `commands/apply-run.ts` stays as it is (candidate 8 is out of scope). ADR 0046 holds: with no TTY the command refuses and names `--with`, and `--yes` never picks. |
| Tier rule | The site's rule wins: driver first (by `conflictsWith` or by a `requiresOneOf` list), then provider, then capability or feature. ADR 0026 defines a driver by `conflictsWith`. `scripts/docs-generate.ts` imports `moduleTier` and `parentOf` from `apps/web/src/lib/module-catalog.ts`. Chosen by the owner on 2026-12-13. |
| Spine stage | A new `scripts/agent-bench/spine.ts` exports `runSpineStage({ …, deps })` and returns the `StageOutcome` that `agent-call.ts` defines, like `select.ts` and `wire.ts` do. It is not part of `interview.ts`, which stays pure reply parsing. The spine's fail count must not change, because release gating reads it (ADR 0074). |
| Update notes (ADR 0058) | One note for each module whose shipped files change: `shell` 0006, `admin` 0012, `app` 0008, `cms` 0006, `teams` 0002, `payment` 0008, `ecommerce` 0006. Each names the files the update writes, merges and deletes, and what the owner does with an edited copy of a deleted file. |
| Test runners | Each new test sits beside its source on the runner that folder already uses: `node:test` through `pnpm test:modules` for `modules/*/files/**/*.test.ts` (as `nav-counts.test.ts` does), vitest for `packages/cli/src`, `node:test` through `pnpm test:scripts` for `scripts/`, and `node --test` for `apps/web/src`. No new kind of test. |
| Publishing this plan | The plan and survey 0004 commit together on `main` and push, with no branch or PR, because plan docs in this repo go straight to `main` and the plan links to 0004. |
| Docs | Phases that touch a descriptor or `scripts/docs-generate.ts` run `pnpm docs:generate`. Phase 3 checks `docs/wiki/runbooks/bad-descriptor-on-main.md`, which covers `lib/registry.ts`. Phase 1 edits the route error line in `modules/admin/skills/saasaloy-admin/SKILL.md:93`. Every phase runs `pnpm docs:stale`. |

## Approach

Each phase moves one rule to the owner the survey named and deletes the copies, so the deletion and the new test land in the same commit. The plan reuses owners that already exist: `@repo/ui/lib/shell/` already ships pure helpers that both apps import (`nav-counts.ts`, `record-search.ts`); `@repo/payment` already exports `takesNoSubmission`; `lib/requires.ts` already holds `singleOptions`; `module-catalog.ts` is already import-free and tested, and `docs-generate.ts` already imports `docs-fence.ts` from the site; `select.ts` and `wire.ts` already take injected deps.

The module phases come first because they fix the two defects a user sees. The CLI phases follow in dependency order (Phase 4 reads the descriptor that Phase 3 returns). The tool-repo phases come last because no generated project holds those files.

Rejected: fixing only the two defects in place. That is the smallest diff, but it leaves every copy in place to drift again, which is how the two defects happened.

### Phase 1: Shell owns the app glue (#444) (built 2026-12-13)

- Add `initials.ts` (admin's grapheme-safe `initialsOf`), `destination.ts`, `record-icon.ts` and `restored-page.ts` to `modules/shell/files/ui/lib/shell/`, each with a `node:test` file beside it that the descriptor does not list.
- Add `route-error.tsx` to `modules/shell/files/ui/components/shell/` with structural `{ error, reset }` props.
- Register the new files in `modules/shell/registry-item.json`.
- In `admin` and `app`: delete `lib/initials.ts`, its test and `components/route-error.tsx`; shrink `lib/redirect.ts` and its test to the app's auth paths plus a call to the shell; replace `recordIcon` in `components/app-shell.tsx` with the shell's; call `onRestoredPage` in both `useNavCounts`; update `main.tsx` and every route that imports `initialsOf`.
- Change the `initialsOf` import in `cms` and `teams`.
- Edit the route error line in the admin skill.
- Write the update notes for `shell`, `admin`, `app`, `cms` and `teams`. The `admin` and `app` notes carry the "What you do" step for an edited deleted file, and the `admin` note names the new `initialsOf` path.

Done when: the repo's done-gate passes; the shell's `initials.test.ts` asserts that `initialsOf("🦊 Fox")` returns `🦊F`; the shell's `restored-page.test.ts` asserts that the listener runs for a `pageshow` event with `persisted: true` and not for one with `persisted: false`; `grep -rn "function initialsOf\|function recordIcon" modules` prints one line for each, both under `modules/shell`; in a `.dev` project with `admin`, `app`, `cms` and `teams`, a user named `🦊 Fox` shows the avatar `🦊F` in both apps.

### Phase 2: Payment owns its row, its view rule and its status map (#444) (built 2026-12-13)

- Export `isReviewable(payment)` from `modules/payment/files/src/define.ts` and its `index.ts`; build `reviewableFrom` and `toView` on it.
- Export `toPayment(row)` from `payment-store.ts` and `paymentErrorStatus` from `routes/payment.ts`.
- In `ecommerce`: replace `asPayment` and the `as unknown as` casts in `order-flow.ts`, `payment-listener.ts` and `routes/ecommerce.ts` with `toPayment`; build `paymentView`'s `reviewable` on `isReviewable`; delete `PAYMENT_STATUS` in `http.ts` and call `paymentErrorStatus`.
- Write the update notes for `payment` and `ecommerce`.

Done when: the repo's done-gate passes; `define.test.ts` covers `isReviewable` for a submitted payment, a pending payment with no submit fields, and a pending payment with submit fields; `grep -rn "as unknown as Payment\|as unknown as (typeof payments)\|PAYMENT_STATUS:" modules/ecommerce/files` prints nothing; `ecommerce-payments.vitest.ts` passes with no change to its assertions.

### Phase 3: One descriptor read for `add` and `doctor` (#444) (built 2026-12-13)

- Move `dropLegacyTablePatches` from `lib/registry.ts` into `lib/retired-keys.ts` under the `atOldRef` gate.
- Add `lib/descriptor.ts` with `readDescriptor(raw, { atOldRef })`, and the folder-name check as one rule.
- Make `loadModuleFolder` (`registry.ts:228-254`) and `doctor` (`doctor.ts:186-218`) call it.
- Check `docs/wiki/runbooks/bad-descriptor-on-main.md` against the new verdict.

Done when: the repo's done-gate passes; a test gives `readDescriptor` a descriptor with a `plugin-array` patch and gets errors at the current ref and a trimmed item with `atOldRef: true`; the refusal text names the module, `plugin-array`, its replacement and `saasaloy doctor`; `doctor` and `add` both refuse that descriptor in a registry fixture at the current ref; `grep -rn "dropLegacyTablePatches" packages/cli/src --include=*.ts` shows its definition only in `retired-keys.ts`.

### Phase 4: Doctor's descriptor rules take a plain object (#444) (built 2026-12-13)

- Extract `checkDescriptor(raw, { module, siblings, aliases })` from `checkModule` in `lib/doctor.ts`, fed by the item Phase 3 returns.
- Move the disk reads (`registry-item.json`, `checkSourcePath`, the skill folder) into `checkTarget`.
- Rewrite the descriptor-rule tests in `doctor.test.ts` as object literals.
- Delete the fixture folders under `test/fixtures/registry-broken/` that no test reads any more.

Done when: the repo's done-gate passes; every descriptor-rule test in `doctor.test.ts` calls `checkDescriptor` with an object literal; only the `missing-file`, `escape-path`, `bad-skill`, `bad-json` and `no-descriptor` cases still read a fixture folder; `commands/doctor.ts` and `commands/new.ts` are unchanged.

### Phase 5: Requirement settling leaves `addModules` (#444) (built 2026-12-13)

- Add `settleRequirements` to `lib/requires.ts`.
- Make `addModules` (`add.ts:463-577`) load the sides and call it; delete its copies of `formatUnansweredWith` and `formatMissingRequirements`.

Done when: the repo's done-gate passes; `requires.test.ts` covers the `--with` fixed point, a single-option round, a prompt answer, and the refusal with no TTY and under `--yes` and `--json`, each with an injected `unmetOf` and `ask`; the `--with` case in `apply-run.test.ts` passes with no change to its assertions.

### Phase 6: One module tier rule (#444) (built 2026-12-13)

- Export `parentOf` from `apps/web/src/lib/module-catalog.ts`.
- Make `scripts/docs-generate.ts` import `moduleTier` and `parentOf`; delete `tierOf` and its own `parentOf`.
- Add the two cases where the rules disagreed to `module-catalog.test.ts`.
- Run `pnpm docs:generate`.

Done when: the repo's done-gate passes; `grep -n "function tierOf\|function parentOf" scripts/docs-generate.ts` prints nothing; `module-catalog.test.ts` asserts that a module with `conflictsWith` and no `requiresOneOf` listing is a driver, and that a `saasaloy:capability` module listed in a `requiresOneOf` is a driver; `pnpm docs:check` passes.

### Phase 7: The spine stage gets the stage contract (#444) (built 2026-12-13)

- Move `converse` and `runSpine` from `scripts/agent-bench.ts` into `scripts/agent-bench/spine.ts` as `runSpineStage({ …, deps })` returning `StageOutcome`.
- Make `runRelease` read the spine's failures from the outcome, not from `parseSpineBlock` over the report.
- Add `spine.test.ts` with a stub `deps.call`; trim the subprocess cases in `agent-bench.test.ts` that the new test covers.

Done when: the repo's done-gate passes; `spine.test.ts` reaches timeout, non-zero exit, read-back, stop and `MAX_CALLS` with no CLI build; a recorded spine report gives the same fail count through `StageOutcome` as `parseSpineBlock` gives for it; `grep -n "parseSpineBlock" scripts/agent-bench.ts` prints nothing; and the target holds: each rule in the Context table has one implementation, checked by `grep -rn "function initialsOf\|function recordIcon\|function resolveDestination\|function tierOf\|function moduleTier\|function formatUnansweredWith\|function formatMissingRequirements" modules scripts apps/web/src packages/cli/src`, which prints one line for each rule name it finds, and by the Phase 2 grep, which prints nothing.

## Open questions

None. The grill on 2026-12-13 settled every question the draft carried.

## Non-goals

- Candidates 8 to 20 of survey 0004, including the library checks that still take the old engine's `Graph` (candidate 8) and the moderate module candidates. Issues #441, #442 and #443 track them.
- The regex in `apps/web/src/lib/docs-text.ts:57` that reads the tier back from a generated module page. After Phase 6 that page comes from the same rule as the site, so the two cannot disagree.
- The "Outside the four patterns" list in survey 0004: dead code, stale comments and D1 text leftovers. AGENTS.md asks for comment cleanups in their own PR.
- Any change to `shell-extensions.ts` (ADR 0056), `searchRequest`, or each app's `commands.ts`.
- Any visual change beyond the two defect fixes.
- A change to the lock's `conflictsWith` field.
