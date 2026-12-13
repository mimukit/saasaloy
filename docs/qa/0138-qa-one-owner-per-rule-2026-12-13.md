# QA Plan: One owner for each duplicated rule from survey 0004 (#444)

_Generated 2026-12-13 · against `563f5ed543a252761558b5ec9322f6ced2e827de` (clean) · covers plan 0138, phases 1 to 7: shell app glue, payment rules, the descriptor read, doctor rule tests, requirement settling, the module tier rule and the spine stage_

## Summary
- The change moves seven duplicated rules to one owner each and deletes the copies, so `admin` and `app` show the same avatar initials and refetch nav counts after a back-forward cache restore.
- "Working" means that every repo check passes, a `.dev` project at this revision compiles and lints, and a user named "🦊 Fox" shows the avatar `🦊F` in the admin app and in the app.

## Environment
True for the whole plan. Do this once, before Scenario 1.

- Branch / build under test: `issue-444-give-each-duplicated-rule-from-survey-0004-one-owner` at `563f5ed5`, in the worktree `/home/dev/worktrees/saasaloy/issue-444-give-each-duplicated-rule-from-survey-0004-one-owner`.
- Project: `.dev/issue-444-qa/fox`, scaffolded by the agent from this worktree's CLI and `modules/`. It has the MVP modules plus `cms`, `teams`, `ecommerce`, `payment`, `payment-manual`, `payment-console`, `kv-memory`, `sms-console`, `storage-memory` and `queue-memory`.
- Base URLs: app `http://localhost:3002`, admin `http://localhost:3001`, api `http://localhost:4000`.
- Credentials: the seed user `superadmin@example.test` with the password `saasaloy-dev-password`. The Fox user is `fox@example.test` with the password `fox-qa-password-444`.
- Feature flags / config: none.
- Browser: use a desktop Chrome or Edge with an emoji font. The agent's headless Chromium has no emoji font, so its screenshots show a box in place of the fox glyph.
- Screenshots: local to this run at `563f5ed5` and not committed. The names under each case match the labels in the gallery.

Launch with:

```sh
cd /home/dev/worktrees/saasaloy/issue-444-give-each-duplicated-rule-from-survey-0004-one-owner/.dev/issue-444-qa/fox && pnpm turbo run dev --filter=@repo/api --filter=@repo/admin --filter=@repo/app
```

- [ ] Environment ready

## Test cases at a glance

Priority legend: 🔴 Critical · 🟡 Normal · 🟢 Low

| # | Scenario | Test case | Priority |
|------|----------|-----------|----------|
| TC-1.1 | 1: Seeded project with the user "🦊 Fox" | The app avatar shows the whole fox glyph | 🟡 Normal |
| TC-1.2 | 1: Seeded project with the user "🦊 Fox" | The admin avatar shows the whole fox glyph | 🟡 Normal |
| TC-1.3 | 1: Seeded project with the user "🦊 Fox" | Admin nav counts refetch after a back-forward cache restore | 🟡 Normal |

## Scenario 1: Seeded project with the user "🦊 Fox"

**Setup.** Run once, for every case in this scenario.

1. Start a throwaway Postgres container on port 55433. Port 5432 belongs to another project.

```sh
docker run -d --name issue444-qa-pg -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55433:5432 postgres:18
```

2. Create the database and fill it with the seed rows.

```sh
cd /home/dev/worktrees/saasaloy/issue-444-give-each-duplicated-rule-from-survey-0004-one-owner/.dev/issue-444-qa/fox && pnpm db:setup --server && pnpm db:seed
```

3. Start the dev servers with the launch command in **Environment**.
4. Open `http://localhost:3002/sign-up`. Create the account "🦊 Fox", `fox@example.test`, password `fox-qa-password-444`.

- [ ] Setup complete

### TC-1.1: The app avatar shows the whole fox glyph  ·  🟡 Normal

**Goal.** A name that starts with an emoji gives a whole emoji in the app avatar, not half a surrogate pair.

**Steps**

1. Stay signed in as Fox on `http://localhost:3002/`. Look at the account menu avatar at the bottom of the sidebar, in light and in dark.
   - [ ] The avatar shows one fox glyph and the letter F, and both fit inside the circle
     - no box, question mark or broken glyph in front of the F
     - the glyph is not cut at the edge of the circle
     - screenshots: `app-home-light-1440` · `app-home-dark-1440`
2. Open `http://localhost:3002/profile`. Look at the profile avatar at 1440 px and at 375 px.
   - [ ] The same avatar is clean on the profile page at both widths
     - screenshots: `app-profile-light-1440` · `app-profile-light-375`

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

### TC-1.2: The admin avatar shows the whole fox glyph  ·  🟡 Normal

**Goal.** The admin app takes its initials from the shell, so Fox shows the same avatar as in the app.

**Steps**

1. Open `http://localhost:3001/login`. Sign in as `superadmin@example.test`.
2. Open `http://localhost:3001/users`. Find the row "🦊 Fox" in light and in dark, and at 375 px.
   - [ ] The row avatar shows one fox glyph and the letter F, and both fit inside the circle
     - screenshots: `admin-users-light-1440` · `admin-users-dark-1440` · `admin-users-light-375`
3. Click the row "🦊 Fox".
   - [ ] The avatar at the top of the user panel shows the same whole glyph
     - screenshots: `admin-user-panel-light-1440`

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

### TC-1.3: Admin nav counts refetch after a back-forward cache restore  ·  🟡 Normal

**Goal.** A back-forward cache restore makes the admin refetch every nav count, with no window focus event.

**Steps**

1. Stay signed in to the admin as `superadmin@example.test`. Open `http://localhost:3001/`.
2. Open DevTools. Select the Network panel and keep it open.
3. In the same tab, open `http://localhost:3002/`. Then click the browser Back button.
   - [ ] DevTools, Application, Back/forward cache says that the page came from the back/forward cache
     - if it says that the page was not eligible, write each reason in **Notes**
   - [ ] The Network panel shows new nav count requests to `http://localhost:4000` right after the restore
     - the Payments row in the sidebar keeps its count

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped. The agent could not run this case: its headless Chromium starts with the back/forward cache disabled on the command line._

**Reset.** Run after every case above.

1. Stop the dev servers with Ctrl-C in the terminal that runs the launch command.
2. Remove the Postgres container.

```sh
docker rm -f issue444-qa-pg
```

## Automated verification (by AI agent)
_Checks the agent ran itself. No action needed from the tester; listed here for context and sign-off._

All checks ran at `563f5ed5` with a clean tree. Check IDs come from `.afkkit/checks.md`.

Commands run (one per block; chain with `&&` when they must run together):

```sh
grep -rn "function initialsOf\|function recordIcon" modules
```

```sh
grep -rn "initialsOf" modules/cms/files modules/teams/files
```

```sh
find modules/admin modules/app -name "initials*" -o -name "route-error*"
```

```sh
node --import ./scripts/ts-resolve-hook.ts --test modules/shell/files/ui/lib/shell/initials.test.ts modules/shell/files/ui/lib/shell/restored-page.test.ts modules/payment/files/src/define.test.ts
```

```sh
grep -rn "as unknown as Payment\|as unknown as (typeof payments)\|PAYMENT_STATUS:" modules/ecommerce/files
```

```sh
git diff main...HEAD --stat -- modules/ecommerce/files/api/routes/ecommerce-payments.vitest.ts packages/cli/src/commands/doctor.ts packages/cli/src/commands/new.ts
```

```sh
grep -rn "dropLegacyTablePatches" packages/cli/src --include='*.ts'
```

```sh
cd packages/cli && npx vitest run src/lib/requires.test.ts src/lib/doctor.test.ts src/lib/descriptor.test.ts
```

```sh
node scripts/docs-generate.ts --check
```

```sh
cd apps/web && node --test src/lib/module-catalog.test.ts
```

```sh
grep -n "function tierOf\|function parentOf" scripts/docs-generate.ts
```

```sh
node --import ./scripts/ts-resolve-hook.ts --test scripts/agent-bench/spine.test.ts
```

```sh
grep -n "parseSpineBlock" scripts/agent-bench.ts
```

```sh
grep -rn "function initialsOf\|function recordIcon\|function resolveDestination\|function tierOf\|function moduleTier\|function formatUnansweredWith\|function formatMissingRequirements" modules scripts apps/web/src packages/cli/src
```

```sh
pnpm --filter saasaloy build
```

```sh
node packages/cli/dist/index.js doctor packages/cli/test/fixtures/registry-retired-kind
```

```sh
cd .dev/issue-444-qa/fox && SAASALOY_REGISTRY_DIR=/home/dev/worktrees/saasaloy/issue-444-give-each-duplicated-rule-from-survey-0004-one-owner/packages/cli/test/fixtures/registry-retired-kind node ../../../packages/cli/dist/index.js add widget --dry-run --yes
```

```sh
cd .dev/issue-444-qa/fox && pnpm typecheck
```

```sh
cd .dev/issue-444-qa/fox && pnpm lint
```

```sh
cd .dev/issue-444-qa/fox && npx vitest run apps/api/src/routes/ecommerce-payments.test.ts
```

Phase 1, shell owns the app glue:

- ✅ C1.1 · `modules/shell/files/ui/lib/shell/` holds `initials.ts`, `destination.ts`, `record-icon.ts`, `restored-page.ts`; `components/shell/route-error.tsx` exists; `modules/shell/registry-item.json` lines 216, 324, 340, 348, 356 register all five → `find` over `modules/admin` and `modules/app` for `initials*` and `route-error*` prints nothing, and neither descriptor names them.
- ✅ C1.2 · `modules/cms/files/admin/routes/cms/$collection/index.tsx:23` and `modules/teams/files/admin/routes/teams.tsx:24` import `initialsOf` from `@repo/ui/lib/shell/initials`.
- ✅ C1.3 · `initials.test.ts:26` asserts `initialsOf("🦊 Fox") === "🦊F"` → "keeps an emoji or a combined letter whole, never half a surrogate pair" passes.
- ✅ C1.4 · `restored-page.test.ts` → "runs the listener for a page restored from the back-forward cache" (persisted true, 1 run) and "does not run the listener for a fresh page load" (persisted false, 0 runs) pass; 51 of 51 tests pass across the three files.
- ✅ C1.5 · the grep prints 2 lines: `record-icon.ts:15` and `initials.ts:16`, both under `modules/shell`.
- ✅ C1.6 · avatar text "🦊F" in both apps; see **Browser checks**.
- ✅ C1.7 · `modules/shell/update-notes/0006-shell-app-glue.md`, `admin/0012`, `app/0008`, `cms/0006`, `teams/0002` exist; admin 0012 names `@repo/ui/lib/shell/initials`, and admin 0012 and app 0008 each have a "What you do" step for an edited deleted file that the report lists under `## Kept, no longer tracked`.
- ✅ C1.6 extra · `pnpm typecheck` in `.dev/issue-444-qa/fox` → exit 0, "Tasks: 22 successful, 22 total".
- ✅ C1.6 extra · `pnpm lint` in `.dev/issue-444-qa/fox` (type-aware oxlint over `packages/ui/src`, plain oxlint, Stylelint, Prettier) → exit 0, "All matched files use Prettier code style!".

Phase 2, payment owns its rules:

- ✅ C2.1 · `modules/payment/files/src/index.ts:9` exports `isReviewable`; `payment-store.ts:359` `export function toPayment(row: PaymentRow): Payment`; `routes/payment.ts:114` `export function paymentErrorStatus(`.
- ✅ C2.2 · `define.test.ts` `describe("isReviewable")` → "is true for a submitted payment", "is true for a pending payment with no submit fields", "is false for a pending payment with submit fields", "is false for a settled payment" pass.
- ✅ C2.3 · the grep over `modules/ecommerce/files` prints nothing (exit 1).
- ✅ C2.4 · `git diff main...HEAD` of `ecommerce-payments.vitest.ts` is empty; the project copy is byte-identical (`diff -q`); `vitest run apps/api/src/routes/ecommerce-payments.test.ts` in `.dev/issue-444-qa/fox` at `563f5ed5` → "Tests 9 passed (9)".
- ✅ C2.5 · `modules/payment/update-notes/0008-payment-owns-its-rules.md` and `modules/ecommerce/update-notes/0006-payment-owns-its-rules.md` exist.

Phase 3, one descriptor read:

- ✅ C3.1 · `packages/cli/src/lib/descriptor.ts:50` `export async function readDescriptor(`; its callers are `registry.ts:233` (inside `loadModuleFolder`) and `doctor.ts:183`; `dropLegacyTablePatches` is defined only at `retired-keys.ts:83`.
- ✅ C3.2 · `descriptor.test.ts` → "refuses a plugin-array patch at the current ref and names what replaced it" and "drops the plugin-array patch at an old ref and returns the item" pass.
- ✅ C3.3 · the built CLI's `add widget --dry-run --yes` on the fixture registry → exit 2, `Module "widget" has an invalid descriptor:` / `/patches/0/kind: "plugin-array" is a retired patch kind — write it as an `entries` row into a "calls" table, the shape that replaced it (plan 0116)` / ``Run `saasaloy doctor` on the module folder to list every retired patch kind it still names (ADR 0046).``
- ✅ C3.4 · the built CLI's `doctor packages/cli/test/fixtures/registry-retired-kind` → exit 2, "1 problem in 1 module" at `/patches/0/kind`; `add` refuses it with exit 2 as above; `apply-run.test.ts` "refuses a module whose descriptor names a retired table patch kind" and `descriptor.test.ts` "doctor reports it as a finding at the patch's kind" pass.
- ✅ C3.5 · `docs/wiki/runbooks/bad-descriptor-on-main.md` lines 13 to 15 quote the same three refusal lines the CLI printed, and line 52 names `readDescriptor` in `packages/cli/src/lib/descriptor.ts`.

Phase 4, doctor rules on plain objects:

- ✅ C4.1 · every rule test in `packages/cli/src/lib/doctor.test.ts` calls `checkDescriptor` with an object literal or a `const` that holds one; the file passes in the vitest run above (148 of 148 tests across three files).
- ✅ C4.2 · `packages/cli/test/fixtures/registry-broken/` holds only `bad-json`, `bad-skill`, `escape-path`, `missing-file`, `no-descriptor`; the fixture reads in `doctor.test.ts` are `findingsFor("bad-json" | "missing-file" | "escape-path" | "bad-skill")` and `no-descriptor`.
- ✅ C4.3 · `git diff main...HEAD --stat` of `commands/doctor.ts` and `commands/new.ts` prints nothing.

Phase 5, requirement settling:

- ✅ C5.1 · `settleRequirements` is at `lib/requires.ts:135`, beside `singleOptions` at line 82; `formatMissingRequirements` (line 214) and `formatUnansweredWith` (line 253) are defined only in `requires.ts`; `add.ts` imports and calls them and defines neither.
- ✅ C5.2 · `requires.test.ts` `describe("settleRequirements …")` → the `--with` fixed point (line 203), a refused `--with` (220), single-option rounds (234), a prompt answer (259), a cancelled prompt (280) and `it.each(["no terminal", "--yes", "--json"])` (293) pass, each with an injected `unmetOf` and `ask`.
- ✅ C5.3 · `apply-run.test.ts` diff is +17 lines, one new case only; the `--with` case at line 338 is unchanged; the gate log shows 24 of 24 tests pass.

Phase 6, one tier rule:

- ✅ C6.1 · `scripts/docs-generate.ts:43` imports `moduleTier` and `parentOf` from `../apps/web/src/lib/module-catalog.ts`; the `tierOf|parentOf` grep prints nothing.
- ✅ C6.2 · `module-catalog.test.ts` → "reads a module with conflictsWith and no requiresOneOf listing as a driver" and "reads a saasaloy:capability listed in a requiresOneOf as a driver" pass; 22 of 22.
- ✅ C6.3 · `node scripts/docs-generate.ts --check` → "docs:check: 70 generated files are current."

Phase 7, the spine stage contract:

- ✅ C7.1 · `scripts/agent-bench/spine.ts:149` `export async function runSpineStage(input: { … deps: SpineDeps }): Promise<StageOutcome>`.
- ✅ C7.2 · `spine.test.ts` "runSpineStage ends the interview" → "when a call times out", "when a call exits non-zero", "when the build call after the read-back exits 0", "when the scripted owner stops", "at MAX_CALLS calls with no end" pass with stub deps; 14 of 14.
- ✅ C7.3 · `spine.test.ts` "gives the same fail count through StageOutcome as parseSpineBlock" passes.
- ✅ C7.4 · `grep -n "parseSpineBlock" scripts/agent-bench.ts` prints nothing (exit 1).
- ✅ C7.5 · the target grep prints one line each for `recordIcon`, `initialsOf`, `resolveDestination` (`modules/shell`), `moduleTier` (`apps/web/src/lib/module-catalog.ts:85`), `formatMissingRequirements`, `formatUnansweredWith` (`packages/cli/src/lib/requires.ts`), and none for `tierOf`. A seventh line, `apps/web/src/lib/docs-text.ts:56 function moduleTierOf`, is a substring match: it reads the Tier cell of a generated page, not the tier rule, and `main` has it unchanged.

Done-gate:

- ✅ C8 · `pnpm gate` passed at `563f5ed5` with a clean tree (`.afkkit/logs/gate-phase-7.log`, `.afkkit/progress.md` line "gate pnpm-gate 0 563f5ed5"): lint, typecheck, test (1242 of 1242 in the last suite), verify:content, verify:pins, docs:check (70 files current), badges:check (64 descriptors). The agent reused this result and did not run the gate again.

### Browser checks
_Driven with `playwright-cli` (headless Chromium) against `http://localhost:3002` and `http://localhost:3001` at `563f5ed5`. 8 screenshots, local to this run and not committed._

- ✅ `/sign-up` (app) · sign-up of "🦊 Fox" goes through the app's own form → URL `http://localhost:3002/`, account menu shows "🦊 Fox" and `fox@example.test`.
- ✅ `/` (app) · account menu avatar `[data-slot=avatar]` text → `🦊F`, code points `1f98a 46`, no lone surrogate.
- ✅ `/` (app) · the same avatar with `data-theme="dark"` → `🦊F`.
- ✅ `/profile` (app) · every avatar on the page → `["🦊F","🦊F"]` at 1440 px; `🦊F` at 375 px with `scrollWidth` 375 (no horizontal overflow).
- ✅ `/users` (admin, signed in as superadmin) · the Fox row avatar → `🦊F`, code points `1f98a 46`; the other rows read `AA`, `GM`, `AS`, `BB`, `+`, `+`.
- ✅ `/users` (admin) at 375 px · Fox avatar `🦊F`, `scrollWidth` 375.
- ✅ `/users` (admin) · user panel for "🦊 Fox" → panel avatar `🦊F`, role `user`.
- ✅ `/users` (admin) and `/profile` (app) · console errors → 0.
- Not run · back-forward cache restore in the admin. Chromium reported `BackForwardCacheDisabled`, `BackForwardCacheDisabledByCommandLine` and `BrowsingInstanceNotSwapped` for the Back navigation, and the page reloaded (`navigation.type` `back_forward`, a page marker lost). TC-1.3 keeps this check for the human.

Dev servers: started with `setsid nohup pnpm turbo run dev --filter=@repo/api --filter=@repo/admin --filter=@repo/app` in `.dev/issue-444-qa/fox`, stopped with `kill -TERM -- -<process group id>`. The Postgres container `issue444-qa-pg` (port 55433) was started with the **Setup** step 1 command and removed with `docker rm -f issue444-qa-pg`. The browser session was closed with `playwright-cli -s=qa444 close`.

## Not covered / needs human judgment
- The look of the fox glyph in the avatar. The headless browser has no emoji font, so each screenshot shows a box in place of the glyph; the DOM text is correct.
- The admin shell avatar of a signed-in admin whose name starts with an emoji. The agent did not promote Fox to an admin role. The shell avatar calls the same `initialsOf` (`apps/admin/src/components/app-shell.tsx`), and the users list and user panel prove it.
- The route error screen of `@repo/ui/components/shell/route-error.tsx`. No route in the project throws on demand; the project typecheck and lint cover its props.
- Performance, concurrency and accessibility. This change is a refactor with no new screen or request.
- An `ajv` "strict mode: use allowUnionTypes" line prints on stderr for `doctor` and `add`. It is not from this change: `packages/cli/src/lib/schema.ts` is unchanged, and the base gate log shows the same line.

## Overall result
_Tick one when you finish the run, or skip the ticks. Report each failure in the agent session or as a PR comment, and the agent records it here._

- [ ] Pass: every case passed
- [ ] Fail: at least one case failed
- [ ] Partial: cases were skipped or not reached
