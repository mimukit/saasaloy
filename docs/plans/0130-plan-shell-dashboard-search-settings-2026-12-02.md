# Plan: Dashboard, activity groups, record search and one Settings page for the app and admin shells
Grilled: 2026-12-02

## Context

The `app` and `admin` modules scaffold every signed-in SPA in a Saasaloy project, on the `shell` frame and the `command` palette. Four gaps show once a project grows past a few modules, and the PrimeShopr admin (a project built on Saasaloy) has already solved them by hand:

- The home screen is a placeholder. `modules/app/files/src/routes/index.tsx` shows a welcome card and an empty state. `modules/admin/files/src/routes/index.tsx` shows a health card and the newest users. Neither tells a person what to do next.
- The admin sidebar is one long list. Twelve `admin.nav` rows from nine modules (`payment`, `subscription`, `teams`, `multitenant`, `feature-flags`, `api-keys-organization`, `auth-phone`, `sms`, plus the four shipped rows) all go into the "Manage" group. Only `cms` ("Content") and `ecommerce` ("Shop") pick a group of their own.
- The palette searches commands only. `modules/command/files/ui/containers/command/command-root.tsx` labels its trigger "Search commands…", and no module can put a record (a user, an order) in the results.
- Configuration screens sit beside daily work. Flags, API keys, Roles, Members and Shipping zones are top-level sidebar rows, and neither app has a settings route.

Reference screens: the PrimeShopr dashboard (greeting, a search box, count chips such as "5 quotes to price", a list of quick actions with their key sequences) and the PrimeShopr Settings → Pricing screen (a second column of settings sub-pages beside the content). Copies: `/home/dev/.t3/userdata/attachments/09c72786-6ff4-4c06-99ba-955166feff51-787e91a4-f1b5-47c7-9772-9a07f3d7904f.png` and `/home/dev/.t3/userdata/attachments/09c72786-6ff4-4c06-99ba-955166feff51-c472ad97-abbf-4a4c-8ce6-c719808e4853.png`.

Goal: a person who signs in to a scaffolded app or admin panel finds the next task and any record from the first screen, without scanning a flat list of every page.

Target: no numeric target (owner, grill Q5). No baseline exists, and the goal is a change of layout, not of speed. The `Done when:` lines of Phases 2 to 5 show that it worked: no catch-all "Manage" group, every configuration page in the Settings frame, chips and quick actions on the first screen, and a seeded record found from the palette.

## Design decisions (settled)

| Decision | Resolution |
|----------|-----------|
| Where the change lands | The Saasaloy module templates: `shell`, `command`, `app`, `admin`, and the modules that add nav rows. Every new project gets it; an existing project gets it through `saasaloy update` with update notes. Owner pick, 2026-12-02. |
| Record search depth | A search sources table per app (`admin.searchSources`, `app.searchSources`). Each module registers rows; each row names an api path that answers matches for a query. Postgres queries in the owning module's repository, no vendor, no new capability. Owner pick, 2026-12-02. |
| How the palette queries sources | The browser calls every source in parallel, the same way `nav-counts.ts` reads `{ to, path }` rows today. No server-side fan-out route, so a module owns its own endpoint, its own admin gate and its own repository query. |
| Search request and answer | `GET <path>?q=<text>&limit=5` behind the session, answering `{ results: [{ id, title, subtitle?, to }] }`. The palette asks only when the query has 2 or more characters, waits 200 ms after the last key, and groups results under the source's label above the commands. A failed source drops out of the list and shows no error, as a failed nav count does. Each endpoint escapes `%` and `_`, rejects a `q` longer than 100 characters, and sits behind its module's existing gate; an app source filters to the session user (Q11). The app table ships empty: no app module owns a record list a customer searches (Q7). |
| Settings shape | Sub-pages come from a new table per app (`admin.settings`, `app.settings`) with rows `{ to, label, icon, shortcut?, section? }`. Each page keeps its route path (`/flags`, not `/settings/flags`), because the engine in `packages/cli/src/engine/` cannot move a file and an owner-edited old route would stay beside the new one (grill Q3). `AppShell` calls `settingsFor(pathname)` and wraps the outlet in a shell `SettingsLayout` (sub-nav column, as in the PrimeShopr reference) when a row matches (Q13). `routes/settings.tsx` only redirects to the first row. The breadcrumb reads "Settings / <page>". The sidebar shows one Settings row at the bottom; it is active on every settings page, and a settings page has no sidebar row of its own (Q14). |
| Admin settings pages | Configuration pages only: Members (`admin`), Roles (`multitenant`), Flags (`feature-flags`), API keys (`api-keys-organization`), Shipping zones (`ecommerce`), and a new System page (`admin`) that takes the health card from the old Overview. Payments and SMS stay in the sidebar, because staff work through those lists every day (grill Q1, Q6). |
| App settings pages | Profile always. Security always: the password section shows only when the account has a credential login, and active sessions always show, through Better Auth's `changePassword` and `listSessions` (Q15). Notifications when `notification` is installed, API keys when `api-keys-user` is installed (grill Q2). |
| Settings key sequences | A settings row keeps its `shortcut` and becomes a "Go to" command, so `G M` still opens Members; `commands.test.ts` walks settings rows too (Q8). |
| Row visibility by role | No new field. A settings row and a quick action show to every admin-app role, as nav rows do today (Q10). |
| Settings sub-nav on a narrow screen | Under 768 px the sub-nav becomes a Select above the content (Q12). |
| Activity groups | Each app exports a fixed list of group labels from `nav.ts`. A nav row that names a group outside the list fails a unit test, so modules cannot grow a new catch-all. Mockup input (grill Q4): admin Work (Dashboard), People, Shop, Payments, Content, Messaging, Team (Activity, Settings); app Work (Home), Workspace, Account (Settings). The labels become final at mockup approval in Phase 1. |
| Dashboard chips | Reuse the `navCounts` tables. A count row gains an optional `chip: { one, other }` pair ("order awaiting a call" / "orders awaiting a call"), picked with `Intl.PluralRules` (Q9); the dashboard shows `<count> <text>` and links to the row's `to`. A zero count hides the chip, as it hides the sidebar badge. |
| Dashboard quick actions | A new optional `quickAction: true` flag on a nav row or a command marks it for the dashboard list. The row shows its key sequence through the existing `keycaps.tsx` block when `command` is installed, and plain text otherwise. |
| Dashboard without `command` | The search box and the key sequences hide when `command` is not installed. The greeting, chips and quick actions still render, because they read only nav data. |
| Test approach (grill Q16: no new runner) | Pure rules (group list check, chip text, search debounce and grouping) as `node --test` units beside the source, as `commands.test.ts` does today. Each new search endpoint gets a vitest route test, as `admin-users.vitest.ts` does. One Playwright spec extends `modules/command/files/e2e/specs/command-keyboard.spec.ts` for record results. |
| UI house rules | `modules/admin/files/DESIGN.md` (dense, panelled backoffice, alpha hairlines, coss primitives) and the shell skill. Cards in one row share one height. The theme toggle keeps light, dark and system. Every new screen renders in both themes. |
| Visual reference | The two PrimeShopr screenshots above set the direction. The approval of Saasaloy's own mockups is still to come, in Phase 1, which stays attended and runs before every other phase (grill Q17). |
| Mockup approved | Round 0130-r1, approved by the owner on 2026-12-02. Gist `https://gist.github.com/mimukit/60e583e0d41a1156c2a59e4b5a6a4b2a`, files `0130-r1-*`, issue comment `https://github.com/mimukit/saasaloy/issues/416#issuecomment-7344058169`. Approved with four changes that the build makes in code, with no second round: every app screen's palette trigger reads "Search commands…"; the dashboard behind the palette matches the dashboard images and sidebar counts are right-aligned numbers; one product mark and one icon per row on every screen; the greeting is centered. Final group labels: admin Work (Dashboard), People (Users, Teams, Login codes), Shop (Products, Orders, Customers, Reports), Payments (Payments, Subscription), Content (Blog), Messaging (SMS), Team (Activity, Settings); app Work (Home), Workspace (Agents, Notifications), Account (Settings). The admin dashboard drops the newest-users card. Quick actions: admin Find a user `G U`, Review payments `G P`, Open orders `G R`, Add a product `C P`, See activity `G A`, Show all shortcuts `?`; app Open notifications `G N`, Open agents `G A`, Edit your profile `G S`, Show all shortcuts `?`. |
| Outward actions | Commit and push this plan to `main`. File the issues later with issuekit, as a separate step (grill Q18). |

## Approach

Recommended: extend the table system the CLI already writes (`app.nav`, `admin.nav`, `app.navCounts`, `admin.navCounts`, `*.shellExtensions`) with three new tables per app and two optional fields, and build the screens as `shell` blocks that both apps render. This reuses:

- `withRows` and `NAV_AREAS` in `modules/{app,admin}/files/src/components/nav.ts` for groups and quick actions.
- `NAV_COUNTS` and the `["nav-count", to]` query key from `nav-counts.ts` for the chips, so a chip and its sidebar badge share one fetch.
- The command registry, `filter.ts` (uFuzzy) and `keycaps.tsx` from `modules/command` for the palette and key sequences.
- `PageHeader`, `PageBody`, `Card`, `Kbd` and `Sidebar` from `modules/shell/files/ui/`.

Rejected alternatives:

- Minimal: restyle the home screens and rename the palette trigger, with no tables. Rejected because modules then cannot add chips, settings pages or search results without a hand edit in each project.
- A `search` capability with providers (Postgres, memory, later Typesense). Rejected for now by the owner; it needs an ADR and an index the project must keep in sync. The sources table does not block it later: a provider core can register as one more source.

### Phase 1: Mockups (#416)
Attended: owner approves the mockup images in the planning session.
- Make one image per screen through Codex (`delegate_task`, Codex provider, newest Sol model): admin dashboard, app dashboard, admin sidebar with the activity groups and the full module set, admin Settings with the sub-nav (Members and System), app Settings (Profile and Security), the palette with record results above commands.
- Cover the states the reference does not show: both themes, the collapsed sidebar, a dashboard with no chips, a palette search with no record match, a Settings sub-page on a narrow screen.
- Publish the round to the gist with the description "mockups: mimukit/saasaloy". Record the approved round and the date as a Design decisions row.
Done when: this plan carries a Design decisions row that names the approved mockup round, its date, and the final group labels.

### Phase 2: Settings frame and tables (#416) (built 2026-12-02)
- Add the `admin.settings` and `app.settings` tables to the two descriptors, with a `settings.ts` beside `nav.ts` that spreads the generated rows and exports `settingsFor(pathname)`.
- Add a `SettingsLayout` container to `shell` (sub-nav column, a Select under 768 px), and wrap the outlet in it from both `app-shell.tsx` files when `settingsFor` matches.
- Add `routes/settings.tsx` to both apps; it redirects to the first settings row.
- Change the nav rows of Members (`admin`), Roles (`multitenant`), Flags (`feature-flags`), API keys (`api-keys-organization`) and Shipping zones (`ecommerce`) into settings rows. The route files stay where they are.
- Add the admin System page (`routes/system.tsx`) with the health card, and remove that card from `routes/index.tsx`.
- Add the app Profile and Security pages, and the settings rows for Notifications (`notification`) and API keys (`api-keys-user`).
- Extend both `commands.test.ts` files to walk the settings rows.
- Write an update note in each changed module that says the page moved from the sidebar into Settings at the same URL.
Done when: in a `.dev` project with those modules installed, `/settings` opens the first sub-page, `/flags` renders inside the Settings frame with the breadcrumb "Settings / Flags", the sidebar has no Flags row and marks Settings active, `G M` opens Members, and the repo's done-gate passes.

### Phase 3: Activity groups (#416) (built 2026-12-02)
- Export the group label list from both `nav.ts` files and add the unit test that fails on a row with an unknown group.
- Reassign every `admin.nav` and `app.nav` row in the module descriptors to an activity group, and put Settings last in the last group.
- Update the "Add a screen" section of the `saasaloy-app` and `saasaloy-admin` skills and the `create-module` skill with the group list.
Done when: the new test passes with every module's rows installed, the admin sidebar in a `.dev` project with every module shows no "Manage" group, and the repo's done-gate passes.

### Phase 4: Dashboard (#416) (built 2026-12-02)
- Add a `Dashboard` block to `shell`: greeting by time of day and the session name, a search box that opens the palette, the chip row, the quick action list.
- Add the optional `chip: { one, other }` field to the `navCounts` row type and the `quickAction` field to the nav row and command types; mark the first quick actions in `admin`, `app`, `ecommerce` and `payment`.
- Replace both `routes/index.tsx` screens with the block. The health card is on the System page since Phase 2; the newest-users card stays only if the approved mockup keeps it.
- Rename the admin "Overview" row to "Dashboard" and keep its `G O` sequence unless the mockup round changes it.
Done when: a `.dev` admin with `ecommerce` and `payment` seeded shows one chip per non-zero count that links to its page, each quick action runs on click and on its key sequence, the box opens the palette, and the repo's done-gate passes.

### Phase 5: Record search (#416) (built 2026-12-02)
- Add the `admin.searchSources` and `app.searchSources` tables (`{ id, label, path }`) and a `search-sources.ts` beside `nav-counts.ts`. The app table ships with no rows.
- Extend `command-root.tsx` to query the sources with the debounce, the 2-character minimum and the per-source limit, and to render record groups above command groups. Change the trigger text to "Search records or commands…" when at least one source is installed.
- Add search endpoints and rows: users (`admin`), products, orders and customers (`ecommerce`), entries (`cms`). Each endpoint runs one bounded `ILIKE` query through its module's repository behind the existing admin gate, escapes `%` and `_`, and answers 400 to a `q` over 100 characters.
- Add the vitest route tests and extend `command-keyboard.spec.ts` with a record result that opens its page on Enter.
Done when: in a `.dev` admin, typing a seeded user's email into the palette lists that user and Enter opens the user, a source that answers 500 removes only its own group, a query of `%` matches only names that hold a literal `%`, and the repo's done-gate passes.

### Phase 6: Docs (#416) (built 2026-12-02)
- Run `pnpm docs:generate` for the descriptor changes, check the pages `docs/wiki/.wikimap.yaml` maps to the changed paths, and run `pnpm docs:stale`.
- Update the `saasaloy-shell`, `saasaloy-command`, `saasaloy-app` and `saasaloy-admin` skills for the three new tables and two new fields.
Done when: `pnpm docs:check` and `pnpm docs:stale` pass, and the repo's done-gate passes.

## Open questions

None. The grill on 2026-12-02 settled every decision, and the mockup approval on 2026-12-02 made the sidebar group labels final.

## Non-goals

- The Copilot button, the notification bell in the admin header and the record counts in the top bar of the PrimeShopr reference.
- A `search` capability with vendor providers, ranking, typo tolerance or a search index.
- Saved searches, recent searches and search across both apps.
- Per-user or per-role dashboards; every person in one app sees the same quick actions, filtered only by the pages their role can open.
- The PrimeShopr domain screens themselves (quotes, travellers, pricing rules).
- Moving a settings page to a `/settings/<page>` URL, and a file-move feature in the engine.
- A record search source in the customer app.
