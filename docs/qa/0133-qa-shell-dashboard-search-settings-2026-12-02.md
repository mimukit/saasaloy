# QA Plan: Shell dashboard, activity groups, record search and settings (issue #416)

_Generated 2026-12-02 · updated 2026-12-02 · against `4cf05cf931405cacd3727024ba1209f274fd0d1a` (clean) · covers plan 0130 Phases 2 to 6: the Settings frame, the sidebar activity groups, the dashboard block, palette record search, and the skills and docs_

## Summary
- The admin and app SPAs get a Settings frame, sidebars grouped by activity, a dashboard home with count chips and quick actions, and a palette that searches records.
- Working means every check in `.afkkit/checks.md` (C1 to C21) holds in a rendered project, and the screens match the approved 0130-r1 mockups (C22).

## Environment
True for the whole plan. Do this once, before Scenario 1.

- Branch under test: `issue-416-add-a-dashboard-activity-groups-record-search-and` at `4cf05cf9`.
- Rebase note: before the PR, the branch was rebased onto `main` at `d90e8a46`, which links the plan's phases to #416 and changes no code. That rewrote `4cf05cf9` to `27509a6a` and `3948efad` holds the restamp. `git diff 4cf05cf9 27509a6a -- . ':!docs'` is empty, so every result below holds for the rebased head `337c5dda`, where `pnpm gate` exits 0 again.
- Project: `.dev/p2a` (every relevant module), rendered from this checkout. `.dev/p2c` (admin and app, no `command`) for the no-command dashboard.
- Base URLs: admin `http://localhost:3001`, app `http://localhost:3002`, api `http://localhost:4000`.
- Credentials: admin `superadmin@example.test`, app `member@example.test`, password `saasaloy-dev-password` (from `pnpm db:seed`).
- Data: the seed gives 2 payments to review. Add one cash-on-delivery order in `placed` status to get the "1 order awaiting a call" chip (the seed writes no order). Add 150 more users (`bulk-1` to `bulk-150`) so a user sits beyond the first 100 rows.
- Mockups to compare: `/home/dev/mockups/saasaloy/0130-r1/*.png`. The approval adds four changes: every app palette trigger reads "Search commands…"; the dashboard behind the palette matches the dashboard images and sidebar counts are right-aligned numbers; one product mark and one icon per row on every screen; the greeting is centered.
- Screenshots: local to this run at `4cf05cf9` and not committed. The names under each case match the labels in the gallery at `~/qakit/0133-qa-shell-dashboard-search-settings-2026-12-02/index.html`.

Launch with (from `.dev/p2a`, after `pnpm db:setup` and `pnpm db:seed`):

```sh
pnpm dev
```

- [ ] Environment ready

## Test cases at a glance

Priority legend: 🔴 Critical · 🟡 Normal · 🟢 Low

| # | Scenario | Test case | Priority |
|------|----------|-----------|----------|
| TC-1.1 | 1: Seeded project with every module, signed in | Admin dashboard matches the mockup | 🔴 Critical |
| TC-1.2 | 1: Seeded project with every module, signed in | App dashboard matches the mockup | 🔴 Critical |
| TC-1.3 | 1: Seeded project with every module, signed in | Admin Settings pages match the mockup | 🟡 Normal |
| TC-1.4 | 1: Seeded project with every module, signed in | App Profile and Security match the mockup | 🟡 Normal |
| TC-1.5 | 1: Seeded project with every module, signed in | Palette with records and with no match | 🟡 Normal |
| TC-2.1 | 2: Project without the command module | Dashboard reads well with no search box | 🟢 Low |

## Scenario 1: Seeded project with every module, signed in

**Setup.** Run once, for every case in this scenario.

1. Start the stack in `.dev/p2a` with the launch command above.
2. Sign in to admin as `superadmin@example.test` and to app as `member@example.test`.

- [ ] Setup complete

### TC-1.1: Admin dashboard matches the mockup  ·  🔴 Critical

**Goal.** The admin home is the approved dashboard in light, dark and with the collapsed sidebar.

**Steps**

1. Open `http://localhost:3001/` in light, then in dark. Compare with `0130-r1-admin-dashboard-light-1440.png` and `0130-r1-admin-dashboard-dark-1440.png`.
   - [ ] The dashboard matches the mockup with the approval changes
     - greeting centered; search box, chips left-aligned under the box, quick actions list
     - one icon per row; sidebar counts are right-aligned numbers
     - sidebar groups: Work, People, Shop, Payments, Content, Messaging, Team, with Settings last
     - screenshots: `admin-dashboard-light-1440` · `admin-dashboard-dark-1440`
   - [ ] The wider header trigger (320 px in admin, 256 px in app) sits well in the header
     - the full label "Search records or commands…" and the keycaps show; the app label reads "Search commands…"
     - screenshots: `admin-dashboard-light-1440` · `app-trigger-light-1440`
2. Collapse the sidebar. Compare with `0130-r1-admin-dashboard-empty-collapsed-light-1440.png`.
   - [ ] The collapsed sidebar shows one icon per row and the content stays centered
     - screenshots: `admin-dashboard-collapsed-light-1440`

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

### TC-1.2: App dashboard matches the mockup  ·  🔴 Critical

**Goal.** The app home is the approved dashboard, and its trigger reads "Search commands…".

**Steps**

1. Open `http://localhost:3002/` in light and in dark. Compare with `0130-r1-app-dashboard-light-1440.png` and `0130-r1-app-dashboard-dark-1440.png`.
   - [ ] The dashboard matches the mockup with the approval changes
     - greeting centered; "2 unread notifications" chip; quick actions Open notifications, Edit your profile, Show all shortcuts
     - "Open agents" is absent because `.dev/p2a` has no `api-keys-user`
     - header trigger reads "Search commands…"
     - screenshots: `app-dashboard-light-1440` · `app-dashboard-dark-1440`

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

### TC-1.3: Admin Settings pages match the mockup  ·  🟡 Normal

**Goal.** The admin Settings frame looks right on desktop and at 390 px.

**Steps**

1. Open `http://localhost:3001/members` in light. Compare with `0130-r1-admin-settings-members-light-1440.png`.
   - [ ] The sub-nav and the Members page match the mockup
     - screenshots: `admin-settings-members-light-1440`
2. Open `http://localhost:3001/system` in dark. Compare with `0130-r1-admin-settings-system-dark-1440.png`.
   - [ ] The System page and its Health card match the mockup
     - screenshots: `admin-settings-system-dark-1440`
3. Set the window to 390 px wide in dark. Open `/members`. Compare with `0130-r1-admin-settings-members-dark-390.png`.
   - [ ] The Settings select above the content matches the mockup
     - screenshots: `admin-settings-members-dark-390`

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

### TC-1.4: App Profile and Security match the mockup  ·  🟡 Normal

**Goal.** The app Settings pages look like the approved mockups.

**Steps**

1. Open `http://localhost:3002/profile` in dark. Compare with `0130-r1-app-settings-profile-dark-1440.png`.
   - [ ] The Profile page matches the mockup
     - screenshots: `app-settings-profile-dark-1440`
2. Open `http://localhost:3002/security` in light. Compare with `0130-r1-app-settings-security-light-1440.png`.
   - [ ] The Security page matches the mockup
     - screenshots: `app-settings-security-light-1440`

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

### TC-1.5: Palette with records and with no match  ·  🟡 Normal

**Goal.** The palette shows record rows and the no-match line as the mockups show them.

**Steps**

1. In admin, press Ctrl+K and type `admin`, then `or`. Compare with `0130-r1-admin-palette-records-dark-1440.png`.
   - [ ] Record rows (title, subtitle, icon) and the group labels match the mockup
     - the mockup shows Users, Customers, Orders groups above the commands
     - screenshots: `admin-palette-records-dark-1440` · `admin-palette-records-mixed-dark-1440`
2. Type `%%`. Compare with `0130-r1-admin-palette-no-match-light-1440.png`.
   - [ ] The "No records match" line and the empty state read well
     - screenshots: `admin-palette-no-match-light-1440`
3. Type `bulk149@` and press Enter.
   - [ ] The user panel for "Bulk User 149" opens beside the list and reads well
     - screenshots: `admin-user-beyond-100-light-1440`

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

**Reset.** Stop the dev servers before you move to Scenario 2.

```sh
pnpm dev:stop
```

## Scenario 2: Project without the command module

**Setup.** Run once, for every case in this scenario.

1. Start the stack in `.dev/p2c` and sign in to admin and app with the same accounts.

```sh
pnpm dev
```

- [ ] Setup complete

### TC-2.1: Dashboard reads well with no search box  ·  🟢 Low

**Goal.** Without `command`, the dashboard still looks complete.

**Steps**

1. Open the admin home and the app home.
   - [ ] The greeting and the quick actions look complete with no search box and no keycaps
     - screenshots: `admin-dashboard-nocommand-light-1440` · `app-dashboard-nocommand-light-1440`

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

**Reset.**

```sh
pnpm dev:stop
```

## Automated verification (by AI agent)
_Checks the agent ran itself. No action needed from the tester; listed here for context and sign-off. Every result below ran against `4cf05cf9` (clean tree), after the fix commit for B1, B2, B3 (F1), the People order and `device.ts`. `.dev/p2a` and `.dev/p2c` were rendered again from `4cf05cf9` with `add <every installed module> --force --yes`, and the five changed files match the module sources byte for byte. The first run at `8ab38194` is superseded; its F1 ❌ is replaced below._

Commands run (one per block; chain with `&&` when they must run together):

```sh
pnpm gate
```

```sh
pnpm docs:generate && pnpm docs:check && pnpm docs:stale
```

```sh
node --import ./scripts/ts-resolve-hook.ts --test modules/admin/files/src/components/nav.test.ts modules/app/files/src/components/nav.test.ts modules/admin/files/src/components/commands.test.ts modules/app/files/src/components/commands.test.ts modules/command/files/ui/lib/command/record-search.test.ts modules/shell/files/ui/lib/shell/nav-counts.test.ts modules/app/files/src/lib/device.test.ts
```

```sh
cd .dev/p2a/apps/api && TEST_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:55432/p2a_dev_p5_e2e_test pnpm exec vitest run src/routes/admin-users.test.ts src/routes/admin-ecommerce.test.ts src/routes/cms.test.ts
```

```sh
cd .dev/p2a && pnpm e2e specs/command-keyboard.spec.ts
```

```sh
git diff --name-status -M main...HEAD
```

- ✅ C21 · `pnpm gate` at `4cf05cf9` → exit 0 (lint, typecheck, test 1118 pass, verify:content, verify:pins, docs:check 68 current, badges:check 62). Log `.afkkit/logs/qa2-gate-head.log`.
- ✅ C19 · At `3948efad` (only the stamp lines of the 5 pages changed after `4cf05cf9`): `docs:stale` → exit 0, "every hand-written page is current" (`.afkkit/logs/fix2-docs-stale.log`). At `4cf05cf9` it listed `architecture.md`, `modules.md`, `how-to/add-a-module.md`, `how-to/deploy-to-cloudflare.md` and `runbooks/bad-descriptor-on-main.md`; none mentions what the fix changed, so each was restamped. `docs:generate` and `docs:check` → exit 0, 68 files current.
- ✅ C3 · Members (shipped), Roles, Flags, API keys, Shipping zones are `admin.settings` rows; `git diff -M main...HEAD` has no rename or delete, and no route file of these five is in the diff.
- ✅ C5 · "binds G M to Members, a settings row, and opens /members" and both apps' "gives every NAV_AREAS and SETTINGS row a Go to command" pass. Log `.afkkit/logs/qa2-node-tests.log` (71/71).
- ✅ C7 · update notes "… moves from the admin sidebar into Settings at the same URL" in feature-flags 0004, multitenant 0003, api-keys-organization 0001, ecommerce 0003; app notes in api-keys-user 0002 and notification 0003.
- ✅ C8 · `NAV_GROUPS` exported from both `nav.ts`; "throws on a row whose group NAV_GROUPS does not list" passes in both apps.
- ✅ C9 (unit) · admin `nav.test.ts` "lists People as Users, Teams, Login codes with every module's rows" passes.
- ✅ C10 · `saasaloy-app`, `saasaloy-admin` and `.agents/skills/create-module` SKILL.md name the group list.
- ✅ C16 · route tests for users, products, orders, customers and CMS search, plus `GET /admin/users/:id` → 3 files, 86 tests pass (83 before the fix). Log `.afkkit/logs/qa2-vitest-routes.log`.
- ✅ C20 · the shell, command, app and admin skills name `.settings`, `searchSources`, `navCounts`, `chip`, `quickAction` and `NAV_GROUPS`.
- ✅ C17 · `command-keyboard.spec.ts` → 3 passed, including "a seeded user's email finds the user under Users, and Enter opens them". Log `.afkkit/logs/qa2-e2e-command.log`.
- ✅ C18 · api `q=%` on every source → users `[]`, products `[Discount 50% mug]`, orders `[]`, customers `[]`, cms `[]`, all 200.
- ✅ Note 2 · `device.test.ts` "names headless Chrome as Chrome, though it also says Safari" passes.
- B2 · the separate query keys `["api-keys","settings"]` and `["api-keys","agents"]` are covered by typecheck only (`.afkkit/logs/fix-b2-p2b-app-tc.log`, from the fix round). `.dev/p2b` was not started, so no browser check ran.

### Browser checks
_Driven with Playwright 1.63 Chromium (scripted) against `http://localhost:3001` and `http://localhost:3002` at `4cf05cf9`. 17 screenshots, local to this run and not committed. Logs `.afkkit/logs/qa2-browser.log` and `.afkkit/logs/qa2-browser-c14.log`._

- ✅ C1 · admin `/settings` → `/members`; app `/settings` → `/profile`.
- ✅ C2 · admin `/flags` → breadcrumb "Settings / Flags"; active sidebar row [Settings]; no Flags sidebar row; sub-nav Flags `aria-current=page`.
- ✅ C3 · admin sub-nav → Members, Roles, Flags, API keys, Shipping zones, System.
- ✅ C4 · admin `/system` → breadcrumb "Settings / System", card "Health · API · Healthy"; app `/profile` and `/security` → breadcrumb "Settings / Profile" and "Settings / Security", sub-nav marks each.
- ✅ C5 · admin `G` `M` from `/activity` → `/members`.
- ✅ C6 · admin `/members` at 390 px → one combobox "Settings" reading "Members" at y=69 above the content at y=105; no side nav; no horizontal overflow; picking System → `/system`.
- ✅ C9 · admin sidebar groups [Work, People, Shop, Payments, Content, Messaging, Team], no "Manage", last row Settings; People rows → Users, Teams, Login codes. App groups [Work, Workspace, Account], last row Settings.
- ✅ C11 · admin `/` → h1 "Good afternoon, Ada", search box, chips list, 6 quick actions; app `/` → h1 "Good afternoon, Grace", search box, chip "2 unread notifications", 3 quick actions.
- ✅ C12 · admin chips → "1 order awaiting a call" → `/shop/orders`, "2 payments to review" → `/payments` (api counts 1 and 2); a click on each lands on that path.
- ✅ C13 · admin: Find a user `G U` → `/users`, Review payments `G P` → `/payments`, Open orders `G R` → `/shop/orders`, Add a product `C P` → `/shop/products/new`, See activity `G A` → `/activity`, Show all shortcuts `?` → sheet; each by click and by keys. App: Open notifications `G N`, Edit your profile `G S`, Show all shortcuts `?`, each by click and keys. The search box opens the palette in both.
- ✅ C14 · `.dev/p2c` (no `command`): admin and app → greeting shown, search box 0, header trigger 0, quick actions [Find a user, See activity] and [Edit your profile] with 0 keycaps, `G U` and Ctrl+K do nothing, first row click works, 0 page errors.
- ✅ C15 · admin trigger text "Search records or commands…"; app trigger "Search commands…", no "Search records" button; query "te" → Users › Customers › Products › Navigation › Actions › Preferences.
- ✅ F1 (C15, replaces the ❌ at `8ab38194`) · header trigger at 1440 px → admin button 320 px, label scrollWidth 221 = clientWidth 221; app button 256 px, label 157 = 157. No truncation.
- ✅ B1 · 156 users; `bulk149@example.test` is not on the 100-row `/users` page; palette "bulk149@" → group [Users], row "Bulk User 149"; Enter → `/users?user=bulk-149` with the panel showing User id `bulk-149`.
- ✅ C18 · Products answering 500 (query "mug") → the Products group goes, no "No records match" line; Users answering 500 (query "te") → only Users goes, Customers and Products stay; "0%" → only "Discount 50% mug", not "Discount 500 mug"; "%%" → no record group and "No records match “%%”."
- ✅ console · admin console errors → only the four the script caused: two 409 from repeat product creates, two 500 from the route interception.

## Not covered / needs human judgment
- C22: the visual match with the 0130-r1 mockups and the four approval changes (Scenario 1 and 2).
- The app "Open agents" quick action (`G A`) and B2 in a browser: both need `api-keys-user`, which `.dev/p2a` does not have; `.dev/p2b` was not started.
- The `/users` filter reads "All 100" while the heading reads "Users 156"; this is the existing 100-row page, outside this change.
- The "order awaiting a call" order came from a SQL insert, because `manual()` in `.dev/p2a` has no `cod` method and the seed writes no order.
- Browsers other than Chromium, and real devices under 768 px.

## Overall result
_Tick one when you finish the run, or skip the ticks. Report each failure in the agent session or as a PR comment, and the agent records it here._

- [ ] Pass: every case passed
- [ ] Fail: at least one case failed
- [ ] Partial: cases were skipped or not reached
