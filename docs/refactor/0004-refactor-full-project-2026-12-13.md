# Full-project refactor proposal

Created on 2026-12-13. Source revision is `e1e4fbc2` on `main`. This document proposes structural changes for review. It touches no source file.

It follows [0003](0003-refactor-full-project-2026-11-11.md), the survey from 2026-11-11. 545 commits landed since then, and the CLI engine restart (ADRs 0066, 0067 and 0068) replaced the applier, updater and remover that most 0003 candidates named.

## Coverage

Ranked 1,804 tracked code files by churn over one year of history (docs, Markdown, images and the lockfile excluded), with a second ranking over the 545 commits since 2026-11-11. Co-change pairs skip commits that touch more than 40 files and pairs inside one directory. Read about 55 files in full and about 80 in part across five areas.

Five subagents read the code, one per area. The main session derived the churn ranking and the co-change pairs, wrote the poor-locality finding, and checked the claims behind candidates 1 to 6 against the working tree. The survey ran no tests and no build.

| Area | Hot files (changes since 2026-11-11 / in one year) | Read |
| --- | --- | --- |
| CLI engine and the commands that drive it | `engine/render.ts` 9, `commands/update.ts` 7/34, `commands/add.ts` 4/54, `engine/apply.ts` 5, `engine/project.ts` 5 | 12 in full, 12 in part |
| CLI library and read-only commands | `lib/doctor.ts` 6/27, `registry-item.schema.json` 6/33, `lib/schema.ts` 26, `lib/registry.ts` 19 | 6 in full, 16 in part |
| Feature and app modules | `ecommerce/registry-item.json` 13, `ecommerce` routes 7 each, `payment-store.ts` 7, admin `app-shell.tsx` 8/18 | 9 in full, 12 in part |
| Capability cores, providers and drivers | `database-postgres/files` 60 file changes, `sms/files` 27; most cores cold | 11 in full, 12 in part |
| Tool-repo scripts and the public site | `release-preflight.ts` 11, `agent-bench.ts` 10, `docs-generate.ts` 9, `module-catalog.test.ts` 13 | 4 in full, 18 in part |

Limits a reader should know:

- No file in `packages/cli/src/engine/` or `packages/cli/src/commands/` changed after 2026-11-24. Their counts since 2026-11-11 come from the restart build, not from edits in progress. The hot areas today are `scripts/agent-bench/`, `apps/web`, `modules/ecommerce`, and the `admin` and `app` modules.
- The engine agent did not read `merge.ts`, `json-merge.ts`, `backup.ts`, `base.ts` or `commands/new.ts`. The library agent did not read `commands/testing.ts`.
- Two claims are from reading the code, not from a run. They are marked "not run" where they appear.

## What happened to the 0003 candidates

| 0003 candidate | Status on `main` today |
| --- | --- |
| 1. One tracked-file verdict | Gone with the old engine. The verdict is `engine/classes.ts:38-49` plus `planApply` (`apply.ts:290-468`). One leftover: `doctor.ts:1418-1424` keeps its own "pristine" test, which differs from `apply.ts:331-342`. |
| 2. One guarded write | Gone. One guarded write at `apply.ts:816-817`. |
| 3. An incoming-resolution stage | Moved to `commands/update.ts:458-555`. Carried as candidate 13. |
| 4. One lock source | Smaller, still open. Three registry-source parsers remain (`update.ts:506`, `outdated.ts:230,288`, `env.ts:271`) with two source caches and two definitions of "old ref" (`env.ts:284`, `engine/project.ts:190`). |
| 5. A denial carries a code | Open and wider. Four `denialError` copies now (`auth/src/server.ts:71`, `multitenant/auth/tenant.ts:97`, `api-keys-user/auth/caller.ts:62`, plus the original), and `api-keys-organization/admin/routes/api-keys.tsx:81` still matches prose. Not re-surveyed in depth. |
| 6. The shell ships the pure app glue once | Open, and the copies drifted into two defects. Crowned as candidate 1. |
| 7. One lock-entry projection | Mostly gone. `nextLock` (`engine/manifest.ts:198-211`) is the one projection; `upsertLock` (`lib/lock.ts:128-145`) has only test callers. |
| 8. Requirement settling leaves `runAdd` | Moved to `add.ts:463-577`. Carried as candidate 7. |
| 9. One recorder for update-note state | Gone. |
| 10. One skill-link planner | Gone. `linkAgentSkills` (`skill-links.ts:45`) is the one implementation. |
| 11. One record per patch kind | Mostly gone. Five kinds remain (`patch/index.ts:51-56`). |
| 12. A shared `patch.schema.json` | Gone in effect. `manifest.schema.json` is the version 1 format, read only for conversion. |
| 13. One `confirmApply` | Mostly gone (`apply-run.ts:152`). The `!process.stdin.isTTY` check is still copied at `add.ts:498`, `remove.ts:124` and `update.ts:440`. |
| 14. `plugin-array` takes a list | Gone. Commit `162347d0` retired the table kinds. |
| 15. Organization api-key guard rules | Open. Five silent `return` arms at `api-keys-organization/files/auth/plugins/api-key.ts:189-221`. Not re-listed: the module is cold. |
| 16. One enumerator of shipped modules | Open and wider: 31 files under `scripts/` and `apps/web/src/lib` read `registry-item.json`, six with a local `Descriptor` type. Candidate 5 handles the part where two readers disagree. |
| 17. One scaffold step builder | Partly moved. `scaffold-check.ts:217-227` now serves `agent-bench/golden.ts` too. Candidate 15 takes the env-fill part. |
| 18. One origin list for `api` and `auth` | Mostly gone. The split, trim and filter is still written at `auth/files/src/auth.ts:38-44` and `api/files/src/index.ts:114-117`. |
| 19. Selector and provider tests for `email` and `sms` | Gone. `scripts/provider-selection.test.ts:48-100` guards all nine cores. |
| 20. Colour helpers in `verify-preset.ts` | Open. Private helpers, `run(...)` at import (line 184), no test. |
| 21. One skill-link reporter | Moved. Two reporters remain (`apply.ts:832-843`, `init.ts:473-503`), and `init` links skills a second time after `scaffoldProject` already did (`init.ts:638`). |
| 22. One `fail`, `step` and `run` for the scripts | Open, in nine scripts; `StepError` is declared twice (`release-smoke.ts:795`, `scaffold-check.ts:121`). |
| 23. One semver parser in `scripts/` | Open, still weak. |
| 24. Driver parity guard | Gone with `database-d1` (ADR 0065). Text-only D1 leftovers remain; see "Outside the four patterns". |

## Poor locality: what history shows

The strongest cross-directory co-change cluster since 2026-11-11 outside the benchmark and the docs site is the signed-in frame. Admin `app-shell.tsx`, admin `components/commands.ts`, app `app-shell.tsx`, app `commands.test.ts`, `shell/registry-item.json` and `ecommerce/registry-item.json` change together in the same three commits, and 4 of the 8 commits to admin `app-shell.tsx` since 2026-11-11 also edit app `app-shell.tsx`. ADR 0047 rejected copying the shell into `app` because "about 60 duplicate files … drift apart". The files below sit outside the shell, so that decision did not cover them, and they drift:

| File (admin / app) | Lines | Differing lines at 0003 | Differing lines today |
| --- | --- | --- | --- |
| `lib/initials.ts` | 36 / 25 | 0 | 31 |
| `components/route-error.tsx` | 28 / 28 | 0 | 0 |
| `lib/redirect.ts` | 80 / 98 | 12 | 28 |
| `components/commands.ts` | 136 / 122 | 21 | 38 |
| `components/app-shell.tsx` | 320 / 250 | not measured | 300 |

The second locality signal is the hand-pinned module list. `apps/web/src/lib/module-catalog.test.ts` changed 13 times since 2026-11-11 and changed with `README.md` 8 times, `modules/README.md` 6 times and `CONTEXT.md` 6 times, because `module-catalog.test.ts:254-289` pins 30 module names by hand. Candidate 5 removes part of the reason.

## Ranked candidates

| Rank | Candidate | Pattern | Strength | Blast radius |
| --- | --- | --- | --- | --- |
| 1 | **The shell ships the app glue once** (crowned) | poor locality | strong | 3 modules, about 20 files, 3 update notes |
| 2 | `payment` owns its row, its view and its status map | adapter prevalence | strong | 8 files in 2 modules, 2 update notes |
| 3 | One descriptor read for `add` and `doctor` | adapter prevalence | strong | 3 files and 2 tests; refuses a case `add` trims today |
| 4 | Descriptor rules take a plain object | untested coupling | strong | 2 files, 11 fixture folders |
| 5 | One module-tier rule for the wiki generator and the site | adapter prevalence | strong | 3 files |
| 6 | The spine stage gets the stage contract | untested coupling | strong | 3 files, 1 new |
| 7 | Requirement settling leaves `addModules` (carried from 0003) | untested coupling | strong | 4 files; after candidate 8 |
| 8 | The library checks take the render's resolved set | adapter prevalence | moderate | about 12 files |
| 9 | The sweep rules move into the tested sweep core | untested coupling | moderate | 2 files, 1 new test, 1 update note |
| 10 | The SMS log row is built beside its repository | adapter prevalence | moderate | 3 files, 3 update notes |
| 11 | The order's payment effect is a pure rule | untested coupling | moderate | 4 files, 1 update note |
| 12 | The buyer views move into `@repo/ecommerce` | adapter prevalence | moderate | 5 files, 1 update note |
| 13 | The update side choice is a pure function | untested coupling | moderate | 3 files |
| 14 | `release-preflight.ts` stops being a test barrel | shallow interface | moderate | 2 files, 1 new test |
| 15 | One env-fill planner for the two `setupEnv` copies | untested coupling | moderate | 3 files |
| 16 | The SMS core fans out to recipients | adapter prevalence | moderate | 8 files, 5 update notes |
| 17 | A test for `logger-console` | untested coupling | moderate | 1 new file |
| 18 | One status fallback for the email providers | adapter prevalence | weak | core and 4 providers |
| 19 | Callers call `validate(name, data)` | shallow interface | weak | 7 callers, 14 tests |
| 20 | `render.ts` fills `{{VAR}}` itself | shallow interface | weak | 3 files; fold into candidate 8 |

## 1. The shell ships the app glue once (crowned)

### Problem and evidence

The `admin` and `app` modules each carry their own copy of the glue every signed-in app on the shell needs. The copies diverged in two ways that a user sees:

- Commit `dd8c11e3` ("keep long values and emoji names readable") gave admin `lib/initials.ts:14-25` a grapheme split with `Intl.Segmenter`. App `lib/initials.ts:16` still takes `part[0]`, which returns half of a surrogate pair, so an account named with a leading emoji gets a broken avatar in the app.
- App `useNavCounts` (`app/files/src/components/app-shell.tsx:126-153`) invalidates every nav count on a `pageshow` event with `persisted` set. Admin `useNavCounts` (`admin/files/src/components/app-shell.tsx:182-190`) has no such listener, so an admin page restored from the back-forward cache shows stale nav counts until the next focus.

Other copies: `components/route-error.tsx` is identical in both modules. `recordIcon` is written at admin `app-shell.tsx:148-161` and app `app-shell.tsx:62-77`. The destination rule in `lib/redirect.ts` is the same except for one input: admin compares with one `LOGIN_PATH`, and app compares with an `AUTH_PATHS` set built from `redirect.generated.ts`. Both modules keep a test for `initials` and a test for `redirect`, so each rule is also tested twice.

The shell already holds the pattern this needs: `modules/shell/files/ui/lib/shell/` ships pure, tested helpers that both apps import, such as `nav-counts.ts` (`liveCount`, `withLiveCounts`, `navCountLabel`) and `record-search.ts`.

### Proposed shape

Move each rule that does not depend on the session into `@repo/ui/lib/shell/` and keep each app's own data in the app:

- `ui/lib/shell/initials.ts`: admin's grapheme-safe `initialsOf`, with one test.
- `ui/lib/shell/destination.ts`: `resolveDestination(search, { authPaths, isKnownRoute })`. Admin's `lib/redirect.ts` passes `["/login"]`; app's passes `AUTH_PATHS`, which keeps reading `redirect.generated.ts`. The `auth-phone` routes keep calling `@app/lib/redirect`.
- `ui/lib/shell/record-icon.ts`: `recordIcon(to, rows)` over the app's nav icon rows.
- `ui/lib/shell/restored-page.ts`: `onRestoredPage(listener): () => void` for the back-forward cache. Each app's `useNavCounts` calls it in its `useEffect`, so the shell takes no `@tanstack/react-query` dependency.
- `ui/components/shell/route-error.tsx`.

Stay in each app: `shell-extensions.ts` (ADR 0056 makes it the per-app patch target), `searchRequest` (admin sends `API_HEADERS` for the admin session, ADR 0050), the TanStack Query wiring, and `commands.ts`, whose 38 differing lines are each app's own commands.

```mermaid
flowchart LR
  subgraph before["Before"]
    A1["admin/src/lib/initials.ts<br/>grapheme split"]
    A2["admin/src/lib/redirect.ts<br/>LOGIN_PATH"]
    A3["admin app-shell.tsx<br/>recordIcon, useNavCounts (no pageshow)"]
    A4["admin route-error.tsx"]
    P1["app/src/lib/initials.ts<br/>part[0]"]
    P2["app/src/lib/redirect.ts<br/>AUTH_PATHS"]
    P3["app app-shell.tsx<br/>recordIcon, useNavCounts + pageshow"]
    P4["app route-error.tsx"]
    S0["shell ui/lib/shell<br/>nav-counts, record-search"]
    A3 --> S0
    P3 --> S0
  end
  subgraph after["After"]
    S1["shell ui/lib/shell<br/>initials, destination, record-icon,<br/>restored-page, nav-counts, record-search"]
    S2["shell ui/components/shell/route-error.tsx"]
    B1["admin: lib/redirect.ts passes /login<br/>app-shell.tsx: API_HEADERS, query wiring"]
    B2["app: lib/redirect.ts passes AUTH_PATHS<br/>app-shell.tsx: query wiring"]
    B1 --> S1
    B2 --> S1
    B1 --> S2
    B2 --> S2
  end
```

### Why it is deeper

A shell fix lands once and reaches every signed-in app, which is the promise ADR 0047 makes for a third app on the shell. Each app's interface to the shell stays one import per rule, and what an app must know shrinks to the data that is really its own: its auth paths, its nav rows and its session headers.

### Gate verdicts

- **Deletion test: pass.** If app's `initials.ts`, the destination body of both `redirect.ts` files, both `recordIcon` copies and both `route-error.tsx` files vanished, the shell absorbs one copy of each beside `nav-counts.ts`, so the rule concentrates in the module ADR 0047 made the owner of the frame. The per-app data stays in the apps, so nothing relocates into a wrapper.
- **Interface as test surface: pass.** Each moved rule is a pure function or a listener factory. `initialsOf("🙂 Ann")`, `resolveDestination` with a plain `authPaths` set, `recordIcon` with an array of rows and `onRestoredPage` with a dispatched `PageTransitionEvent` all test in `shell` with no app, no router and no session, the way `nav-counts.test.ts` already does.

### Blast radius

- `shell`: 4 new library files and their tests, 1 new component, `registry-item.json` file list.
- `admin`: delete `lib/initials.ts` and its test and `components/route-error.tsx`; shrink `lib/redirect.ts` and its test; edit `app-shell.tsx`, `main.tsx`, `routes/login.tsx`, `routes/members.tsx`, `routes/activity.tsx`, `routes/users.tsx`.
- `app`: delete `lib/initials.ts` and its test and `components/route-error.tsx`; shrink `lib/redirect.ts` and its test; edit `app-shell.tsx`, `main.tsx`, `routes/profile.tsx`, `routes/sign-in.tsx`.
- `auth-phone`: no change; its routes keep `@app/lib/redirect`.
- One update note each for `shell`, `admin` and `app` (ADR 0058), because a generated project holds all three.

No ADR is reversed. ADR 0047 supports the move and ADR 0056 keeps `shell-extensions.ts` out of it.

## 2. `payment` owns its row, its view and its status map

- **Problem.** `ecommerce` reads the `payments` table through its own repository and casts the row both ways: `order-flow.ts:49-50` (`row as unknown as Payment`), `payment-listener.ts:69`, and `routes/ecommerce.ts:763,890` (`as unknown as (typeof payments)[number]`). The ADR 0061 rule for a reviewable payment is written three times: privately as `reviewableFrom` (`payment/files/src/define.ts:106`), in `toView` (`payment-store.ts:376-378`), and in `paymentView` (`order-flow.ts:62-64`). `ecommerce/files/api/lib/ecommerce/http.ts:30-40` restates `paymentErrorStatus`, whose JSDoc at `payment/files/api/routes/payment.ts:112` says "the map lives in one place".
- **Shape.** `@repo/payment` exports `isReviewable(payment)`. The api exports `toPayment(row)` and `paymentErrorStatus`. The ecommerce order views and `shopError` call them.
- **Deletion test: pass.** Remove `asPayment`, the `reviewable` expression in `paymentView` and `PAYMENT_STATUS`, and the rules sit once in `payment`, where ADR 0061 puts them.
- **Test surface: pass.** `isReviewable` and `toPayment` test with a plain `Payment` in `define.test.ts`, with no route and no database.
- **Blast radius.** `payment`: `define.ts`, `index.ts`, `payment-store.ts`. `ecommerce`: `order-flow.ts`, `payment-listener.ts`, `routes/ecommerce.ts`, `routes/admin-ecommerce.ts`, `http.ts`. One update note each.

## 3. One descriptor read for `add` and `doctor`

- **Problem.** Three units turn a raw descriptor into a checked one and disagree on which descriptors are valid. `loadModuleFolder` runs `dropLegacyTablePatches` on every read (`registry.ts:234-236`), but only `normalizeRetiredKeys` waits for `atOldRef`. `retired-keys.ts:5-7` says "A read of the running registry never translates, and the schema refuses the key there", and `doctor.ts:198` validates the raw object. Not run: a current-ref descriptor with a `plugin-array` patch then fails `doctor` while `add` loads it and drops the patch without a message. The folder-name rule is also written twice (`registry.ts:252`, `doctor.ts:212`), and the only bridge from the schema to the type is the cast at `registry.ts:250`.
- **Shape.** `dropLegacyTablePatches` moves into `retired-keys.ts` under the `atOldRef` gate, and `loadModuleFolder` and `doctor` both call one `readDescriptor(raw, { atOldRef })` that translates, validates, checks the name and returns `{ item }` or `{ errors }`.
- **Deletion test: pass.** The translation table and its gate sit in one place, and both callers lose their own copy.
- **Test surface: pass.** An object literal and a flag go in; `add` and `doctor` get the same verdict.
- **Blast radius.** `lib/registry.ts`, `lib/retired-keys.ts`, `lib/doctor.ts`, `retired-keys.test.ts`, `schema.test.ts`. Behaviour change for the owner to accept: a third-party registry at the current ref that carries a legacy table kind is refused, not trimmed. This enforces plan 0117's rule that the running CLI's side stays strict (`engine/project.ts:186-189`); no ADR is reversed.

## 4. Descriptor rules take a plain object

- **Problem.** About 300 lines of descriptor rules in `lib/doctor.ts:167-475` are reachable only through a registry folder on disk. `checkModule` opens `registry-item.json` itself (`doctor.ts:177-196`), and the tests go through `checkTarget(resolveDoctorTarget(dir))` (`doctor.test.ts:64-69`), which also reads every sibling descriptor and the base template's `saasaloy.json`. 36 tests use 16 fixture folders under `test/fixtures/registry-broken/` or a temp-folder block per test, mostly for one or two assertions. The JSDoc at `doctor.ts:604-605` says the project rule "tests with plain objects like the descriptor rules above it"; no descriptor test does that.
- **Shape.** `checkTarget` owns all disk reads, and the rules collect in one pure `checkDescriptor(raw, { module, siblings, aliases })`. Do this with or after candidate 3, which gives `doctor` its parsed descriptor.
- **Deletion test: pass.** The disk prelude moves into `checkTarget`, where the other disk reads already are, and the rules concentrate in one function.
- **Test surface: pass.** Each rule takes an object literal and returns findings. Only `missing-file`, `escape-path`, `bad-skill`, `bad-json` and `no-descriptor` keep folder fixtures.
- **Blast radius.** `lib/doctor.ts`, `lib/doctor.test.ts` and 11 of the 16 fixture folders. The callers of `checkTarget` (`commands/doctor.ts:331`, `commands/new.ts:295`) do not change.

## 5. One module-tier rule for the wiki generator and the site

- **Problem.** `scripts/docs-generate.ts:320-331` (`tierOf`) checks `saasaloy:capability` first and finds a driver only through `requiresOneOf`. `apps/web/src/lib/module-catalog.ts:85-100` (`moduleTier`) checks for a driver first, through `conflictsWith` or `requiresOneOf`. They agree today only because `api-keys-user` and `api-keys-organization` appear in both lists. The docs site uses both: the module page tag parses the generated Markdown back with a regex (`docs-text.ts:57`), and the graph and provider blocks call `moduleTier`. `docs-generate.ts:336` admits the copy ("The site applies the same rule in apps/web/src/lib/module-catalog.ts"), and `tierOf` has no test.
- **Shape.** `docs-generate.ts` imports `moduleTier`, `parentOf` and the catalog rows from `module-catalog.ts`, as it already imports `docs-fence.ts` (`docs-generate.ts:15`). Settle the capability-versus-driver order once.
- **Deletion test: pass.** The rule sits once, in the file that already has a test with plain descriptors (`module-catalog.test.ts:15-78`).
- **Test surface: pass.** The generator inherits that coverage with no fixture repo.
- **Blast radius.** `docs-generate.ts`, `module-catalog.ts`, `docs-generate.test.ts`; optionally `docs-text.ts` and `pages/docs/[...slug].astro:35`. `pnpm docs:generate` output can change if the order rule changes.

## 6. The spine stage gets the stage contract

- **Problem.** In the agent benchmark, the selection and wiring stages take injected `SelectDeps` and `WireDeps` (`agent-bench/select.ts:245-266`), but the spine interview loop `converse` (`agent-bench.ts:203-262`) calls `callAgent` directly. Its five end reasons (timeout, non-zero exit, read-back, stop, `MAX_CALLS`) are reachable only through a subprocess of the whole harness with `fake-agent.ts`, which needs the CLI build and skips without it (`agent-bench.test.ts:27-29`). No test reaches timeout, non-zero exit or `MAX_CALLS`. The spine also returns its own `SpineOutcome` (`agent-bench.ts:360`), so `runRelease` parses the spine's Markdown back to count failures (`agent-bench.ts:585`).
- **Shape.** A new `agent-bench/spine.ts` with `runSpineStage({ …, deps })` returning `StageOutcome`, like the other two stages.
- **Deletion test: pass.** `agent-bench.ts` keeps only dispatch, as it already does for selection and wiring, and the `parseSpineBlock` read-back goes.
- **Test surface: pass.** A stub `deps.call` with scripted replies drives every end reason, as `select.test.ts` and `wire.test.ts` already do.
- **Blast radius.** `scripts/agent-bench.ts`, new `scripts/agent-bench/spine.ts` and its test, a trim of `agent-bench.test.ts`.

## 7. Requirement settling leaves `addModules` (carried from 0003)

- **Problem.** 74 lines inside `addModules` (`add.ts:504-577`) share three closures and three refusal sites (523, 551, 576). Nothing tests the prompt loop (553-574). The only route to the rule is `runAdd`, whose setup writes a registry tree, scaffolds, runs `git init` and commits (`apply-run.test.ts:270-284`) for 4 assertions. `add.ts:465-467` and `542-549` keep their own copies of `formatUnansweredWith` and `formatMissingRequirements`.
- **Shape.** `settleRequirements({ requested, with, unmetOf, ask, canAsk })` in `lib/requires.ts`, beside `singleOptions`, returns the settled list or a refusal.
- **Deletion test: pass.** The loop and both message copies move next to the one-option rule they extend.
- **Test surface: pass.** With `unmetOf` and `ask` injected, each case is one input and one assertion, including the refusal under `--yes` and `--json` that ADR 0046 requires.
- **Blast radius.** `commands/add.ts`, `lib/requires.ts`, `lib/requires.test.ts`, `commands/apply-run.ts`. Do it after candidate 8, because both touch `unmetRequirements`.

## 8. The library checks take the render's resolved set

- **Problem.** After the restart the render holds the whole module set in memory, but `requires`, `conflicts`, `cli-requires`, `collisions` and the update-note listing still take the old engine's folder-backed `Graph` plus `installed` plus the lock. `readPayloadModules` turns a `Graph` into payload modules (`payload.ts:221-241`), and `render.ts:324` and `graphOf` (`apply-run.ts:183`) turn them back with `{ dir: "" }`. `writeNoteDirs` (`update.ts:218-241`) writes payload files to a temp folder so `listUpdateNotes` can read them. `render.ts:370-381` passes `installed: []` and `emptyLock()`, which leaves the reverse pass in `conflicts.ts:108-124` and its "Run `saasaloy remove X` first" message unreachable. Not run: an `update` that meets a new `requiresOneOf` refuses with a message that tells the owner to re-run `saasaloy add`.
- **Shape.** The checks take `ReadonlyMap<name, Pick<PayloadModule, "item" | "files">>` plus the order, as `fixedOrder` already does (`render.ts:175-177`).
- **Deletion test: pass.** `graphOf`, `unmetRequirements`, `writeNoteDirs` and the `renderModule` wrapper go, and `requires.ts` keeps the one `requiresOneOf` rule.
- **Test surface: pass.** The checks test with a `Map` literal, with no temp folder and no lock.
- **Blast radius.** Wide: `lib/{requires,conflicts,cli-requires,collisions,update-notes,update-note-select,module-render,registry}.ts`, `engine/render.ts`, `commands/{apply-run,add,update}.ts` and their tests. Keep the lock's `conflictsWith` field unless the owner decides to change the lock shape. Rated moderate for the width and because the area has been cold since 2026-11-24.

## 9. The sweep rules move into the tested sweep core

- **Problem.** `file-uploads/files/src/sweep.ts:22` describes a port "implementable in a test with a plain object" and `:82` takes `now` "so a test can drive the clock", but nothing calls `runStorageSweep` in a test. Two rules live only in the Workers adapter `api/lib/storage-sweep.ts`: `not_found` counts as success (`:54-62`), and `purgeAfterDays` is parsed again (`:86-97`) after `env-preset.ts:31-37` already validated it.
- **Shape.** Both rules move into `src/sweep.ts`; `storage-sweep.ts` keeps only the wiring from repository functions to the port. Add `src/sweep.test.ts`.
- **Gates.** Deletion test passes: the rules sit beside the sweep that depends on them. Test surface passes: a plain-object port tests all three passes, the batch limits, both time windows and the `not_found` rule.
- **Blast radius.** 2 files, 1 new test, 1 `file-uploads` update note.

## 10. The SMS log row is built beside its repository

- **Problem.** `logSms` is one `db.insert` (`sms/files/db/repositories/sms-messages.ts:28-30`), and each sender maps the result to a row its own way: `auth-phone/files/auth/phone.ts:78-84` masks the code and rethrows; `ecommerce/files/api/lib/ecommerce/order-flow.ts:288-307` truncates to 500 characters, swallows a log failure and falls back to `provider = "unknown"`.
- **Shape.** `logSmsOutcome(db, entry, outcome)` beside the repository holds the mapping.
- **Gates.** Deletion test passes: the mapping moves to the module that owns `sms_messages`. Test surface passes: the row builder is a pure function.
- **Blast radius.** 3 files, update notes for `sms`, `auth-phone` and `ecommerce`. Moderate: the repository file changed twice since 2026-11-11.

## 11. The order's payment effect is a pure rule

- **Problem.** `applyPaymentChange` (`ecommerce/files/api/lib/ecommerce/payment-listener.ts:59-99`) branches on order status, target status, no-submission and reject reason. Its JSDoc says it is "Exported for the listener's own tests", but no test imports it. The route test at `ecommerce-payments.vitest.ts:263-282` makes about nine collaborator calls for two assertions, and four arms (COD failed while placed, COD successful while placed, cancelled online, a non-delivery reject on a shipped COD order) have no test.
- **Shape.** `orderPaymentEffect({ orderStatus, to, noSubmission, reason })` returns `{ hold?, move? }` in `ecommerce/files/src/rules.ts`, beside `holdExpiry` and `availableStock`.
- **Gates.** Deletion test passes: the listener only runs the effect. Test surface passes: four values in, one effect out.
- **Blast radius.** `src/rules.ts`, `src/rules.test.ts`, `src/index.ts`, `payment-listener.ts`, 1 update note.

## 12. The buyer views move into `@repo/ecommerce`

- **Problem.** `ecommerce/files/src/client.ts` hand-writes 24 `Shop*` answer types that "mirror" the api (`client.ts:7`), while the admin side reads its types from the queries (`admin/lib/shop-api.ts:8-10`). The copies already disagree: `paymentView` sends `reviewable` and `refundedAmount` that `ShopPayment` (`client.ts:142-153`) does not declare.
- **Shape.** `productCard`, `productPage` and `buyerOrderView` become pure functions in the package over structural input types; `client.ts` imports their return types.
- **Gates.** Deletion test passes: one owner states the shape. Test surface passes: the view functions are pure.
- **Blast radius.** `src/client.ts`, new `src/views.ts` and test, `catalog-view.ts`, `order-flow.ts`, `routes/ecommerce.ts`, 1 update note. Do it after candidate 2.

## 13. The update side choice is a pure function

- **Problem.** `updateProject` is 293 lines (`update.ts:404-697`). No test reaches the `--restore` refusal (465-471), the `--merge` refusal (477-483), the different-releases refusal (530-535) or the merge-base choice (536-555).
- **Shape.** `updateSides(state, { restore, merge, missing }, cliVersion)` in `engine/project.ts`, beside `loadSide`, returns the side specs or a refusal. The SHA resolution stays in the caller.
- **Gates.** Both pass. **Blast radius.** `commands/update.ts`, `engine/project.ts`, `engine/project.test.ts`. Moderate: cold since 2026-11-20 and on rare paths.

## 14. `release-preflight.ts` stops being a test barrel

- **Problem.** `release-preflight.ts:85-101` re-exports names from `bench-gate.ts`, `agent-bench/release.ts`, `llms-txt.ts` and `update-note-footer.ts` only for its test. `bench-gate.ts` (421 lines) and `agent-bench/release.ts` (264 lines) have no test file of their own; they are tested in `release-preflight.test.ts:662-1283`.
- **Shape.** Each module's tests move beside it; the barrel goes.
- **Gates.** Both pass. **Blast radius.** `release-preflight.ts`, `release-preflight.test.ts`, new `bench-gate.test.ts`, additions to `llms-txt.test.ts` and `update-note-footer.test.ts`.

## 15. One env-fill planner for the two `setupEnv` copies

- **Problem.** `release-smoke.ts:902-951` and `scaffold-check.ts:170-208` write the same retry rule around two runners and disagree on where the module list comes from (`release-smoke.ts:907` against `scaffold-check.ts:196-198`).
- **Shape.** `envFillPlan(output, modules)` beside `missingEnvKeys` returns `--set` arguments or a named failure.
- **Gates.** Both pass. **Blast radius.** `release-smoke.ts`, `scaffold-check.ts`, `release-smoke.test.ts`.

## 16. The SMS core fans out to recipients

- **Problem.** The contract takes `to: string[]` and returns one `messageId` (`sms/files/src/provider.ts:43-70`). All three vendor providers loop one request per recipient and keep the first id (`bulksmsdhaka.ts:103-116`, `whiteinfobd.ts:104-117`, `khudebarta.ts:117-136`). Both shipped senders send to one number.
- **Shape.** The core fans out; the contract takes one recipient plus an optional `accepts(number)` for the `+880` pre-check.
- **Gates.** Deletion test passes only with the `accepts` hook; without it the pre-check relocates. Test surface passes with a stub provider.
- **Blast radius.** Core, 3 providers and their tests, `sms-console`, `define.test.ts`, 5 update notes. No ADR is reversed: this changes the contract, not the provider placement.

## 17. A test for `logger-console`

- **Problem.** `logger-console/files/console.ts:26-48` maps levels to `console` methods (`warn` to `console.warn`, `fatal` to `console.error`) and is the only production provider with no test.
- **Gates.** Both pass: a test with a mocked `console`, as in `email-console/files/console.test.ts`. **Blast radius.** 1 new file, no update note.

## Weak candidates (listed, never crowned)

- **18. One status fallback for the email providers.** Four copies of `readJson` and `mapStatus` (`resend.ts:119`, `ses.ts:170`, `reloop.ts:168`, `plunk.ts:189`). The vendor rows stay, so most code relocates.
- **19. Callers call `validate(name, data)`.** Six one-line wrappers at `lib/schema.ts:334-360`. A caller needs the same knowledge after the change.
- **20. `render.ts` fills `{{VAR}}` itself.** `lib/module-render.ts` has one production caller (`render.ts:324`). Fold into candidate 8.

## Outside the four patterns

These are not refactor candidates, but the survey found them and a reader may want them. AGENTS.md asks for comment cleanups in their own PR.

- Code with no production caller: `detectOwnedCollisions` and `describeStaleOwner` (`collisions.ts:166-176`, `:206-213`), `upsertLock` (`lock.ts:128-145`), `writeDeps` in `lib/pkg-json.ts`, `formatUpdateRequirements`, the `PatchResult.diff` that every patch computes (`patch/index.ts`), and the re-exports at `patch/index.ts:28-48`.
- Two writers for `package.json` dependencies: descriptor `dependencies` go through `planDeps`/`mergeDeps` and warn on a conflict (`render.ts:541-557`); the `package-json-dependency` patch kind keeps the first range with no warning.
- Comments that name the old engine: `collisions.ts:3-4` (`applier.ts`) and `module-render.ts:11-13` (the patch `remove` reverses).
- D1 text leftovers: `scripts/seed-slices.test.ts:46` and `scripts/column-classes.test.ts:150` (`sqliteTable`), `D1Database` comments in `modules/app/files/tsconfig.json:8`, `modules/admin/files/tsconfig.json:8` and `modules/waitlist/files/web/components/WaitlistForm.tsx:2`, and the example at `modules/api/skills/saasaloy-api/SKILL.md:257`.
- `init` links agent skills twice (`init.ts:638` after `scaffoldProject`'s apply).
- `update-deps.ts:541-580` still copies `stripAnsi` and `wrapForNote` from the CLI.
