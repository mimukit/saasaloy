---
name: saasaloy-admin
description: Runbook for the admin capability — a role-gated TanStack Router + Vite SPA in apps/admin. Use when adding an admin screen, composing an admin screen from the shell blocks and primitives (the reference is saasaloy-shell), adding a nav group or an area to the sidebar shell, adding a settings page, a dashboard chip or a search source, changing the admin theme in admin.css or the dark-by-default rule, wiring the typed hc<AppType> client and TanStack Query, gating a new admin api route with requireAdmin or requireAdminApp, changing the admin-role guard, the login screen or the admin session client (createAdminClient, /admin/auth, x-auth-audience), debugging the :3001 → :4000 cookie and CORS flow, reading a typecheck error that points into apps/api, managing admin members on the members screen, reading the audit log on the Activity page, adding an audited admin write route with adminWrite or adminAuthWrite, adding a provider around the shell or a search param to a module screen through the extend/ seed files, removing the module, or deploying the static bundle to Workers.
---

# admin — the role-gated backoffice SPA

`apps/admin` (`@repo/admin`) is a plain browser bundle: [TanStack Router](https://tanstack.com/router)
over Vite, built to static assets and served by a Worker with a single-page-application fallback.
It carries **no server code and no Cloudflare bindings**. Everything it knows, it asks `apps/api`
for over the credentialed CORS spine, which is why it `dependsOn: ["api", "auth"]`. Its frame,
primitives and blocks come from the `shell` module, its third dependency.

Three conventions define it, and the first two are file drops rather than patches:

- **A screen is a file** under `src/routes/`. The router plugin regenerates `src/routeTree.gen.ts`
  and the screen is live, guarded, and typed — no descriptor patch, the admin twin of the schema
  barrel in `packages/db`.
- **A request is a `queryOptions` object**, prefetched in the route's `loader` and read in the
  component with `useQuery`, over a single `hc<AppType>` client.
- **A screen composes the shell blocks and primitives** in `@repo/ui`, which the `shell` module writes into `packages/ui/src/{components,blocks,containers,lib}/shell/`. It writes no shell markup, no table markup, no page padding and no colours of its own. The `saasaloy-shell` skill is the reference for the set.

## Add a screen

Drop `src/routes/<feature>.tsx` with a `createFileRoute` whose id matches the file path:

```tsx
// src/routes/widgets.tsx  →  /widgets
import { queryOptions, useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";

import { DataTable } from "@repo/ui/blocks/shell/data-table";
import { EmptyState } from "@repo/ui/blocks/shell/empty-state";
import { PageHeader } from "@repo/ui/blocks/shell/page-header";
import { PageLayout } from "@repo/ui/containers/shell/page-layout";

import { api } from "@admin/lib/api";

const widgetsQuery = queryOptions({
  queryKey: ["widgets"],
  queryFn: async () => {
    const res = await api.widgets.$get();
    if (!res.ok) throw new Error(`The api answered ${res.status}.`);
    return res.json();
  },
});

export const Route = createFileRoute("/widgets")({
  loader: ({ context }) => context.queryClient.ensureQueryData(widgetsQuery),
  component: Widgets,
});

function Widgets() {
  const { data } = useQuery(widgetsQuery);
  // `useQuery` types `data` as `T | undefined` and the repo compiles with `strict`, so read
  // it through `?.` even when the loader has already filled the cache.
  return (
    <PageLayout>
      <PageHeader title="Widgets" count={data?.total} />
      <DataTable
        caption="Widgets"
        columns={COLUMNS}
        rows={data?.widgets ?? []}
        rowId={(widget) => widget.id}
        emptyState={<EmptyState title="No widgets yet" />}
      />
    </PageLayout>
  );
}
```

That is the whole registration. The file is a child of `src/routes/__root.tsx`, so it inherits the
shell and the access gate with no work of its own. `src/routes/users.tsx` is the worked example in
the scaffold; copy from it.

Every route renders inside the page frame (`@repo/ui/containers/shell/page-frame`), which the root route wraps around `<Outlet />`. The frame owns the height and the gutter: it sets `--page-gutter`, and `PageHeader`, `PageBody`, toolbar rows (`px-(--page-gutter)`) and the table's first and last columns pad with it. A route never sets its own page width, background or padding. A screen that reaches for `mx-auto max-w-3xl` or `p-6` is fighting the frame, and the next change to the gutter will skip it.

Three things the plugin owns, so do not hand-write them:

- **`src/routeTree.gen.ts`.** `@tanstack/router-plugin` rewrites it whenever a file under
  `src/routes/` appears or disappears. It is committed rather than ignored, so `tsc --noEmit` and a
  fresh `pnpm build` work on a clean checkout before Vite has ever run. Edit routes, not the tree.
  A module that drops a route file leaves the committed tree one route behind, so the `typecheck`
  script runs `tsr generate` before `tsc`. `tsr.config.json` holds the generator options, and the
  plugin and the CLI both read it, so the two write the same file.
- **The route id string.** `createFileRoute("/widgets")` is derived from the file's path. Rename the
  file and let the plugin rewrite the call; changing one without the other breaks the build.
- **Plugin order in `vite.config.ts`.** `tanstackRouter()` runs before `react()`. Reversed, the
  code-split rewrite lands on already-transformed output and the generated tree goes stale.

Loading, not-found and error handling come with the app as well:

- `src/main.tsx` sets `defaultPendingComponent` to the `PageSkeleton` block and `defaultErrorComponent` to `RouteError` from the shell (`@repo/ui/components/shell/route-error`), which renders the shell `ErrorState` with a retry and the error's message. Every route gets a skeleton while its loader runs and an error screen when it throws, inside the frame, with no code of its own.
- `__root.tsx` carries a `notFoundComponent` and an `errorComponent` that render the same shell `ErrorState`, so an unknown address shows the themed 404 inside the shell.

A route sets its own `errorComponent` only when its words should differ, as `/users` and the dashboard do. Never register a second `notFoundComponent`: it captures every miss below it. Change the words in `packages/ui/src/content/errors.ts`, not in a new component. The router types `error` as `unknown`, so read a message with `error instanceof Error ? error.message : undefined` and pass it as `detail`.

Putting the screen in the sidebar is a separate, optional step. The row goes in one of the fixed groups of `NAV_GROUPS` in `src/components/nav.ts`: Work, People, Shop, Payments, Content, Messaging, Team. A new group needs a change to that list. See [The shell](#the-shell) below. A configuration page goes in Settings instead of the sidebar; see [Settings pages](#settings-pages).

## The shell

Every route except `/login` renders inside `src/components/app-shell.tsx`, and so does every screen except the refusal page (`AccessDenied`, see [The gate](#the-gate-a-session-is-never-enough)). That file reads the router and the session and hands them to `ShellLayout` in `@repo/ui/containers/shell/shell-layout`, which imports no router and no session:

| Part | File | What it holds |
|---|---|---|
| Sidebar | `containers/shell/shell-sidebar.tsx` | the brand row (`BrandMark` and the product name), the organization picker's empty slot for #141, every area's nav groups, and the account menu at the foot with the name, the email and sign-out |
| Content panel | `containers/shell/shell-layout.tsx` | a sticky header with the sidebar toggle and the page path, then the route inside the page frame |

The sidebar is the coss sidebar from the shell set, `variant="inset"` and `collapsible="icon"`. It sits on the canvas; the content panel is the one raised surface beside it. The header toggle and ⌘B / Ctrl+B collapse it to a 56 px icon strip, where each row shows its label in a tooltip. Below `md` it opens as a sheet from the same toggle, and following a link closes the sheet. The open state is component state only, never storage, so a reload lands on the expanded sidebar.

Active state is `aria-current`. `AppShell`'s link component wraps TanStack Router's `Link`, which sets `aria-current="page"` on the active row, and the sidebar row styles that attribute. There is no second "which page am I on" comparison to keep in step. The page path in the header is the area's label and the label of the nav item whose `to` is the longest prefix of the current path.

### Add a nav group or an area

`NAV_GROUPS` and `NAV_AREAS` in `src/components/nav.ts` are the two lists to edit. `NAV_GROUPS` holds the sidebar groups, in the order the sidebar shows them:

| Group | Rows |
|---|---|
| Work | Dashboard |
| People | Users, Teams (`teams`), Login codes (`auth-phone`) |
| Shop | Products, Orders, Customers, Reports (`ecommerce`) |
| Payments | Payments (`payment`), Subscription (`subscription`) |
| Content | Blog (`cms`) |
| Messaging | SMS (`sms`) |
| Team | Activity, Settings |

Every nav row names one of these groups. A row that names another group fails `pnpm typecheck`, throws when the nav loads, and fails the tool repo's `nav.test.ts`, which reads every module's `admin.nav` rows. Pick the group by the activity the screen serves, never a group of the module's own. A new group needs a change to `NAV_GROUPS`, at the position the sidebar should show it. Settings is always the last row of the last group: `withRows` moves it there after it adds the module rows.

```tsx
const SHIPPED_AREAS = [
  {
    label: "Admin",
    to: "/",
    icon: LayoutDashboardIcon,
    groups: [
      {
        label: "Work",
        items: [
          { to: "/", label: "Dashboard", icon: GaugeIcon, shortcut: "G O" },
        ],
      },
      {
        label: "People",
        items: [
          { to: "/users", label: "Users", icon: UsersIcon, shortcut: "G U" },
        ],
      },
      // Team: Activity, then Settings
    ],
  },
] as const;
```

- **A new nav row** is one entry in an existing group's `items`. It needs `to`, `label` and `icon`, and takes an optional `count`, an optional `quickAction` (see [The dashboard](#the-dashboard)) and an optional `shortcut`, `G` then a letter written as `"G R"`. Pick the letter by hand and keep it unique; the tool repo's `commands.test.ts` fails on two rows with one shortcut, and the `command` module reports a conflict. A feature module adds its row with an `admin.nav` table row (`area`, `group`, `entry` and the icon `import`), which the CLI writes into `src/components/nav.generated.ts`. A row of your own goes in `nav.ts`, never in the generated file.
- **A new group** is one label added to `NAV_GROUPS`, then one entry in an area's `groups` or a row that names it. The sidebar shows the groups in list order, whatever order the rows come in.
- **A new area** is one entry in `SHIPPED_AREAS`. The sidebar lists every area's groups in order, and `areaFor(pathname)` picks the area whose label starts the header's page path.

Keep the `as const`. It is what holds every `to` at a literal type the router can check, so a nav entry naming a route that does not exist fails `pnpm typecheck` instead of 404-ing in the browser. The shell in `@repo/ui` reads the entries through structural types with `to: string`; the one cast from that string back to a route lives in `AppShell`'s link component.

Every row becomes a "Go to <label>" command in `src/components/commands.ts`, next to sign out and the three theme choices. `signOut` from `useSignOut()` in `components/sign-out-button.tsx` resolves `false` when the api call fails: the account menu shows the hook's `error` inline, and the palette, which closes on run, shows the same words in a `notify.error` toast. `AppShell` declares them in the `global` scope, and a page declares its own with `useCommands(commands, { scope: "route", label })`, as `src/routes/users.tsx` does for its filters. They do nothing until the `command` module is installed; see "Declare a screen's commands" in the `saasaloy-shell` skill. `src/components/shell-extensions.ts` is the list a module such as `command` adds itself to, through an `admin.shellExtensions` row in `shell-extensions.generated.ts`; an extension of your own goes after the spread.

`nav.ts` holds the data and the rules that read it, and nothing else, so its rules stay unit-testable without React. Read an optional count through the `navCount(entry)` helper rather than `entry.count`.

### Add a live count to a nav row

A static `count` in `NAV_AREAS` is a number fixed at build time. A number that changes, such as how many payments wait for a review, is a live count. `NAV_COUNTS` in `src/components/nav-counts.ts` lists them, one `{ to, path }` per row. `to` is the row's `to` in `NAV_AREAS`. `path` is an api path that answers `{ count: number }` behind the admin session.

A module adds its entry with a row of the `admin.navCounts` table. The CLI writes it into `src/components/nav-counts.generated.ts`, and `NAV_COUNTS` spreads that file. The payment module's row is the example:

```json
{
  "table": "admin.navCounts",
  "entry": {
    "to": "/payments",
    "path": "/admin/payment/review-count",
    "chip": { "one": "payment to review", "other": "payments to review" }
  }
}
```

`chip` is optional. With it, the dashboard shows the count as a chip too; see [The dashboard](#the-dashboard).

A count of your own goes after the spread in `nav-counts.ts`, never in the generated file. The CLI overwrites that file, and `saasaloy update` refuses when it was edited.

`AppShell` runs one TanStack query per entry under the key `["nav-count", to]`. Each query fetches `PUBLIC_API_URL` plus `path` with the session cookie and `x-auth-audience: admin`, the same `API_HEADERS` and `API_CREDENTIALS` that `src/lib/api.ts` gives the typed client. The queries refetch on window focus, every 60 s, and on a `pageshow` with `persisted` set, which is a back-forward cache restore (`onRestoredPage` from `@repo/ui/lib/shell/restored-page`). TanStack Query does not run the interval in a hidden tab. `AppShell` passes the numbers to `ShellLayout` as `counts`, keyed by `to`.

The sidebar applies `withLiveCounts` from `@repo/ui/lib/shell/nav-counts`:

- A live count replaces the row's static `count`.
- A live 0 hides the badge. A static 0 still renders.
- Before the first successful fetch the static `count` stays.
- A failed fetch (a network error, a non-OK answer or a body without a numeric `count`) throws, so TanStack Query keeps the last count it read. The badge never drops to 0 or disappears because of a failure, and a failed count shows no error.

A screen whose action changes a count invalidates the key after the mutation, so the badge follows with no reload:

```ts
await queryClient.invalidateQueries({ queryKey: ["nav-count", "/payments"] });
```

Keep the route that answers the count cheap: the shell calls it on every focus and every minute while the tab is open.

### Settings pages

Configuration pages sit in the Settings frame, not in the sidebar. The sidebar has one Settings row, last in Team, and it is active on every settings page. The admin ships Members (`/members`, `G M`) first and System (`/system`, the api health card) last. Modules add Roles (`multitenant`), Flags (`feature-flags`), API keys (`api-keys-organization`) and Shipping zones (`ecommerce`) between them. Payments and SMS stay in the sidebar, because staff work through those lists every day.

`SETTINGS` in `src/components/settings.ts` lists the pages. A module adds one with an `admin.settings` row, which the CLI writes into `src/components/settings.generated.ts`:

```json
{
  "table": "admin.settings",
  "area": "/",
  "group": "General",
  "order": 20,
  "entry": { "to": "/flags", "label": "Flags" },
  "import": { "name": "FlagIcon", "from": "lucide-react" }
}
```

- A row is `{ to, label, icon, group, shortcut?, quickAction? }`, the `nav` table shape. `group` is the section heading; every shipped row uses "General", and the headings show only when the rows name two or more. `order` sorts the module rows: Roles 10, Flags 20, API keys 30, Shipping zones 40. A row of your own goes in `SETTINGS` where you want it.
- The page keeps its own route path, such as `/flags`, never `/settings/flags`, so a module moves no route file into Settings. `SettingsTargets` fails `pnpm typecheck` on a `to` with no route.
- A settings page has no nav row. Do not add one for the same `to`.
- `AppShell` calls `settingsFor(pathname)`, which matches a row's path and every path under it, and wraps the page in the shell's `SettingsLayout`. The header path reads "Settings / Flags". Below 768 px the column becomes a Select above the page.
- `/settings` (`src/routes/settings.tsx`) redirects to `FIRST_SETTINGS_PATH`, the first row.
- Each row becomes a "Go to <label>" command with its `shortcut`, so `G M` opens Members.

### Page actions

A page with no sidebar row of its own can still be a palette command, such as ecommerce's "Add a product" at `/shop/products/new`. `ACTIONS` in `src/components/actions.ts` lists them. A module adds one with an `admin.actions` row (`nav` shape), which the CLI writes into `src/components/actions.generated.ts`:

```json
{
  "table": "admin.actions",
  "area": "/",
  "group": "actions",
  "entry": { "to": "/shop/products/new", "label": "Add a product", "shortcut": "C P", "quickAction": true },
  "import": { "name": "PlusIcon", "from": "lucide-react" }
}
```

A row is `{ to, label, icon, group, shortcut?, quickAction? }`. `group` is the palette group the command sits in (`page`, `navigation`, `actions` or `preferences`), and `ActionGroups` fails `pnpm typecheck` on another value. `area` is always `"/"`. `commands.ts` turns each row into a command that opens `to`, with the row's `shortcut`. The tool repo's `commands.test.ts` fails on two commands with one shortcut. The rows exist without the `command` module too, so a row marked `quickAction` still shows on the dashboard.

### The dashboard

`src/routes/index.tsx` renders the shell's `Dashboard` block, which the `saasaloy-shell` skill describes. The admin's side:

- **Chips** come from the `NAV_COUNTS` entries with a `chip` field: "5 orders awaiting a call" (`ecommerce`), "2 payments to review" (`payment`). A chip shows while its live count is above 0 and links to the entry's `to`.
- **Quick actions** come from the nav rows, settings rows and action rows marked `quickAction`, and from the commands marked `quickAction`. `quickAction: true` shows the label; a string shows that text. `QUICK_ACTION_ORDER` in `src/components/quick-actions.ts` sets the order, by a row's `to` or a command's `id`. As shipped: Find a user (`/users`, `G U`), Review payments (`/payments`, `G P`), Open orders (`/shop/orders`, `G R`), Add a product (`/shop/products/new`, `C P`), See activity (`/activity`, `G A`), Show all shortcuts (`command.show-shortcuts`, `?`). An action whose module is absent does not show. The tool repo's `commands.test.ts` fails when a descriptor marks a quick action that `QUICK_ACTION_ORDER` does not name, so add the key there with the row.
- Without the `command` module, the search box and the keycaps hide, and the rest still renders.

### Record search sources

The command palette searches records, such as users and orders, through `SEARCH_SOURCES` in `src/components/search-sources.ts`. The admin ships Users; `ecommerce` adds Customers, Orders and Products, and `cms` adds Entries. A module adds a source with an `admin.searchSources` row, which the CLI writes into `src/components/search-sources.generated.ts`:

```json
{
  "table": "admin.searchSources",
  "entry": { "id": "orders", "label": "Orders", "path": "/admin/shop/orders/search" }
}
```

A source is `{ id, label, path }`. `id` is unique in the list, and `label` is the palette group's heading. `AppShell` provides `RecordSearchContext` with the sources, a `request` that sends the session cookie and `x-auth-audience: admin`, the router's navigate, and an icon for each result from the nav row whose path holds the result's `to`.

The endpoint at `path` answers `GET <path>?q=<text>&limit=<n>` with `{ results: [{ id, title, subtitle?, to }] }`, where `to` is the admin path that opens the record. `GET /admin/users/search` in `apps/api/src/routes/admin-users.ts` is the model:

- Put it behind the router's existing gate: `adminGate` before the validator, then `requireAdmin` (or the module's own staff check).
- Validate the query with `searchQuery` from `apps/api/src/lib/record-search.ts`: `q` is 1 to 100 characters after trimming, and `limit` is 1 to 10, 5 by default. Anything else answers 400.
- Run one bounded `ilike` through the module's repository, with the pattern from `containsPattern` in `packages/db/src/repositories/record-search.ts`, which escapes `%` and `_`. A query of `%` then matches only a literal `%`.
- Register the route before any `/:id` route of the same path, or the `/:id` route takes `search` as an id.
- Declare `agent: { callable: false }`. The route writes nothing, so it needs no audit action.

A source that fails drops only its own group from the palette, with no error. Add a vitest route test beside the route, as `admin-users.vitest.ts` does, for the gate, the 400 cases and the `%` escape.

## The shell primitive set and the page blocks

The `shell` module writes the UI kit this app uses into `packages/ui/src/{components,blocks,containers,lib}/shell/`, and admin code uses nothing else. The `saasaloy-shell` skill lists every primitive and block, their props, the `DataTable` column shape and the lint rule. Two admin-only facts sit here:

- `ShellLayout` keeps its `subtitle` prop at the default, `"Admin"`, the line under the product name.
- The router's defaults render the shell `ErrorState` and `PageSkeleton`, and `__root.tsx` mounts the Sonner `<Toaster position="bottom-right" />` from `@repo/ui/components/sonner` once, beside both branches. A page raises a toast with `notify` from `@repo/ui/lib/notify`.

## The users screen, end to end

`src/routes/users.tsx` is the worked example, and every row in it is real data from `GET /admin/users`.

- `usersQuery` in `src/lib/users-query.ts` is a `queryOptions` over `api.admin.users.$get({ query: {} })`, keyed `["admin", "users"]`. `userQuery(id)` beside it reads one user from `GET /admin/users/:id`, keyed `["admin", "users", "by-id", id]`, and answers `null` for a 404.
- `GET /admin/users` takes `limit` (1 to `config.admin.userListLimit`, which is also the default; 100 as shipped, changed in `packages/config/src/project.ts`), `sortBy` (`createdAt` or `name`) and `sortDirection` (`asc` or `desc`), validated after `adminGate`, and passes them to `listUsers`. `total` is always the count of every account.
- The row type is derived from the query's own return type, so a field dropped in `apps/api` lands as a typecheck failure here.
- `PageHeader` shows `data.total`, the api's count. The endpoint caps its answer at `config.admin.userListLimit` users, so the loaded page and the real total can differ.
- `FilterChips` narrows the loaded rows by role, in the component, with no refetch.
- `DataTable` renders name with an avatar, email, role as a `StatusPill`, verified as an `ok` or `warn` `StatusPill`, and created. The columns are a module-scope constant.
- An empty list shows one `EmptyState`, and a list filtered to nothing shows another with a "Show all users" button.
- The selected user is the `user` search param (`/users?user=<id>`), set with a replace navigation, so a palette result can open a user. A user outside the loaded page of 100 is read through `userQuery(id)`, so the panel opens for any user. The route builds the `DetailPanel`, with the role pill in its `status` slot, and hands it to `PageLayout` as `detail`.
- `UsersError` is the worked example of a route overriding the router's default error screen.

Copy that split when you add a screen: **the route owns the state and the data, the blocks own the pixels.**

### Name an account by its contact

`auth-phone` writes the placeholder email `<digits>@phone.invalid` for a phone sign-up. Never print `user.email` as it is. Call `contactOf(email)` from `@admin/lib/contact`: it returns `+<digits>` for a placeholder and the email otherwise. `placeholderPhone(email)` returns the phone or `null`, for a label that reads "Phone" or "Email". The Users, Members and Activity pages, the account menu and the access-denied screen use it, and so do the `payment`, `teams`, `multitenant` and `auth-phone` screens.

`admin` writes the same file to `apps/api/src/lib/contact.ts`, for a search endpoint that returns a `title` or `subtitle`. The copy in `apps/admin` is written once, so a project may add its own naming helpers to it and `saasaloy update` keeps them. The file imports nothing and works with no `auth-phone` installed. `searchUsers` matches a query of `+<digits>` against the placeholder too, so the phone a screen shows also finds the account.

`initialsOf` from `@repo/ui/lib/shell/initials` gives the last two digits of a name that is a phone number.

## The gate: a session is never enough

This app signs in on the **admin session**: `adminAuth` at `/admin/auth`, cookie `admin.session_token`. A client signed in on another app in the same browser holds `client.session_token`, which this app never reads, so the two stay signed in side by side. See "Two instances" in the `saasaloy-auth` skill.

`src/routes/__root.tsx` decides access in `beforeLoad`, top-down, before any child route's `loader` fires. Three outcomes and no fourth:

| Visitor | Outcome |
|---|---|
| No admin session (anonymous, or signed in only as a client) | `throw redirect({ to: "/login", search: { redirect: location.href } })`, except on `/login` itself |
| Admin session, role not in `ADMIN_APP_ROLES` | `throw new NotAdminError(session)` → the root `errorComponent` renders `AccessDenied` **in place**, alone, without `AppShell` |
| Admin session, role in `ADMIN_APP_ROLES` | the shell renders |

`isAdmin` in `src/lib/auth.ts` makes the check against `ADMIN_APP_ROLES`, the browser copy of the list in `packages/auth/src/authorize.ts`. A project that adds a role such as `support` to the admin group adds it to both copies; the `saasaloy-auth` skill has the recipe.

The middle row is rare. `adminAuth` refuses to open a session for an account outside `ADMIN_APP_ROLES`, with "Invalid email or password" on the login screen, so a client account never gets this far. The row is for an account whose role a superadmin removed after it signed in. It still holds a valid admin session, so redirecting it to `/login` sends it straight back the moment the guard reads it, and the address bar ping-pongs. It gets a terminal panel with a sign-out button instead.

A banned account of the admin group reads `adminAuth.errors.banned` on the login screen, from `packages/ui/src/content/admin-auth.ts`, a seed file you own. The api answers `BANNED_USER` only after a correct password, and a banned client account gets the wrong-password answer here, so the message never confirms an account to a stranger.

`AccessDenied` (`src/components/access-denied.tsx`) renders on its own, centered on the login screen's card, with no sidebar, header or user menu. The shell names every screen this app has, which a refused account has no reason to learn. The panel is the page's `<main>`, because no shell gives it one. `NotAdminError` keeps the session only so the panel can name the signed-in email.

**Every deny is a throw, and that is load-bearing.** `beforeLoad` runs before any loader, but only a
throw ends the match; a `beforeLoad` that returns normally lets every matched route's `loader` run.
So the non-admin case is a thrown `NotAdminError` (exported from `__root.tsx`) that the root route's
`errorComponent` turns into the panel, not a role check inside the component. Deny it in the
component instead and the loaders of the route the visitor asked for fire first, on their cookie,
before the panel paints. Keep the check in `beforeLoad` and no child loader runs for anyone the
guard turns away.

### This guard is the second half of the gate

The first half is `requireAdmin` (or `requireAdminApp`) in `@repo/auth/server`, and the api route is where it runs. Both read the admin session whatever the request's `x-auth-audience` header says. Use `requireAdmin` for admin-only work and `requireAdminApp` for a route every admin-app role may call, `support` included when a project adds it. `beforeLoad` stops this app from asking on a denied visitor's behalf; it cannot stop `curl`, a stale bundle, or a second client someone writes against the same api. Ship a new admin route and you wire both halves or you have shipped neither:

```ts
// apps/api/src/routes/reports.ts — the server half
import { Hono } from "hono";
import { adminGate, requireAdmin } from "@repo/auth/server";

export const reports = new Hono()
  .get("/", adminGate, async (c) => {
    await requireAdmin(c);
    return c.json({ reports: await listReports() }, 200);
  })
  .post("/", adminGate, validReport, async (c) => {
    const session = await requireAdmin(c);
    return c.json(await createReport(c.req.valid("json"), session.user.id), 201);
  });
```

`adminGate` goes first on every admin route, before any validator. Hono runs a route's handlers in the order they are listed, so a validator listed first answers a caller with no session with a 400 that names the field it rejected, which tells a stranger what the route expects. With the gate first, every such caller gets the same 401. The handler still calls `requireAdmin` (or `requireAdminApp`) itself, because that call returns the session it needs. `adminGate` demands the `requireAdmin` roles; a route open to every admin-app role skips it and opens with `requireAdminApp`, and it must then take no validator before that call.

The shipped `apps/api/src/routes/admin-gate.test.ts` holds the rule for you. It walks `app.routes`, sends every `/admin/*` route except `/admin/auth/*` a request with no cookie, a malformed body and a junk query, and fails on any answer but 401. A new route under `/admin` is checked with no new test. Run it with `pnpm -C apps/api test`.

Every admin write route also needs an audit action. `apps/api/src/routes/audit-coverage.test.ts` walks `app.routes` the same way and fails on any `POST`, `PUT`, `PATCH` or `DELETE` under `/admin/` (outside `/admin/auth/*`) that no module's action file in `apps/api/src/audit/` names. The header of `apps/api/src/lib/admin-write.ts` holds the recipe. The audited routes that ship today:

| Module | Route | Actions |
| --- | --- | --- |
| `payment` | `POST /admin/payment/payments/:id/review` | `payment.review.confirm`, `payment.review.reject` |
| `payment` | `POST /admin/payment/payments/:id/refunds` | `payment.refund.create` |
| `feature-flags` | `PUT /admin/flags/:key` | `flag.value.set` |
| `feature-flags` | `PUT /admin/flags/:key/tenants/:tenantId` | `flag.tenant.set` |
| `feature-flags` | `DELETE /admin/flags/:key/tenants/:tenantId` | `flag.tenant.clear` |
| `admin` | `POST /admin/members` | `member.add` |
| `admin` | `PATCH /admin/members/:id` | `member.profile.update` |
| `admin` | `POST /admin/members/:id/password` | `member.password.set` |
| `admin` | `DELETE /admin/members/:id` | `member.remove` |
| `admin` | `POST /admin/members/:id/restore` | `member.restore` |

The `admin()` plugin's own endpoints answer 404 on `/admin/auth/admin/*` over HTTP, so a staff change to a user goes through an api route under `/admin/` that calls `adminAuth.api.*` inside `adminAuthWrite`, never through `auth.admin.*` in the browser.

```tsx
// apps/admin/src/routes/reports.tsx — the client half
export const Route = createFileRoute("/reports")({
  loader: ({ context }) => context.queryClient.ensureQueryData(reportsQuery),
  component: Reports,
});
```

The screen needs no guard of its own. It is a child of `__root.tsx`, so it inherits `beforeLoad`, and a non-admin never reaches its loader. That inheritance is exactly what makes the server half easy to forget: the screen behaves correctly while the endpoint behind it answers anyone.

`GET /admin/users` is the shipped example. `modules/admin/files/api/routes/admin-users.ts` lists `adminGate` and its query validator, calls `requireAdmin` for the session, then `adminAuth.api.listUsers` (the admin plugin's endpoints answer only on the admin instance, and only to server code: the forward answers 404 to `/admin/auth/admin/*`), and answers `{ users, total }`. An `api.routes` row registers it on api's exported chain, so `hc<AppType>` types it here for free. `src/routes/users.tsx` renders it, so both halves of the gate are live in the scaffold and the next route has a pattern to copy on each side.

Prove the server half yourself rather than trusting the screen. Sign in as a client through `POST /auth/sign-in/email`, take the cookie jar, and call the endpoint directly:

```sh
curl -i -b /tmp/client-cookies.txt http://localhost:4000/admin/users
```

That answers `401` with `{"error":{"code":"unauthorized","message":"sign in first"}}`, because a client cookie is no admin session at all. An admin session whose role was removed after sign-in gets `403` with `"role required: admin or superadmin"`. A `200` means the route skipped the gate, whatever the browser shows.

`src/lib/auth.ts` owns the read. `loadSession()` fetches once per page load and hands the same
promise to every caller, so a burst of navigations costs one round trip; `forgetSession()` drops it.
The memo has no expiry by design — a session revoked elsewhere stays cached until a sign-out or a
reload, which shows up as api calls answering 401 under a shell that still paints, never as access
a server denied. **Every code path that changes who is signed in calls `forgetSession()` before
`router.invalidate()`** — invalidating first re-runs the guard against the stale cache and undoes
the sign-in or sign-out that just happened. `login.tsx` and `components/sign-out-button.tsx` both
show the order.

`src/lib/auth.ts` builds its client with `createAdminClient(apiBaseUrl)` from `@repo/auth/client`, which talks to `/admin/auth` with `credentials: "include"`. It keeps the export name `auth`, so a module screen that imports `auth` from `@admin/lib/auth` reaches the admin session with no change. Never build this app's client with `createClient`: that is the client-group factory at `/auth`, and its session never opens this app.

The role string itself comes from better-auth's `admin()` plugin, which the `auth` module enables on both halves (`admin()` server-side, `adminClient()` in `adminAuthClientPlugins` in `packages/auth/src/client.ts`). Drop the client half and `session.user.role` stops being typed.

**No sign-up becomes the superadmin.** Every sign-up gets the plugin's `"user"` default, the first one included, and this app's login refuses it until a superadmin grants an admin-group role. The first superadmin comes from outside the api: the seed writes `superadmin@example.test` in development, `pnpm db:prod:superadmin --email <address>` makes it in production. This app has no sign-up, and neither has the admin instance, so the account signs in here with the email and password it has on the client side. The `saasaloy-auth` skill, "The first superadmin", owns the rule and the exact commands.

**A deep link survives the login hop.** The guard records the path it turned an anonymous visitor
away from as `?redirect=` on `/login`, and `login.tsx` navigates there after `forgetSession()` and
`router.invalidate()`. `src/lib/redirect.ts` decides whether that value may be used, and it has two
gates: `toInternalPath` rejects anything a browser could read as another origin (`//host`, `/\host`,
an absolute url, a control character), and `resolveDestination` then asks the router itself, through
`getMatchedRoutes(pathname)`, whether a route claims the path. Either failure falls back to `/`. A
new screen needs nothing here — it is in the generated route tree, so it is already a valid
destination.

There is deliberately **no sign-up route** here, and `adminAuth` sets `disableSignUp: true`. An admin account is made by promoting an existing user, never by self-service at the backoffice door. Only a superadmin may grant `admin` or `superadmin` (the rank guard in the `saasaloy-auth` skill).

## Add an admin write route, in four steps

1. **Name the action.** Add an entry to your module's action file, `apps/api/src/audit/<module>.ts`: the route as `METHOD /admin/...` exactly as Hono lists it, the target type, the area, and a `label` such as "Confirmed a payment". Give one entry of a new area an `areaLabel`. A module ships that file with an `audit.actions` row, which the CLI writes into `apps/api/src/lib/audit-actions.generated.ts` for `AUDIT_ACTIONS` to spread, the way `payment` and `feature-flags` do, so `saasaloy remove` takes the actions with the module.
2. **Gate the route.** List `adminGate` first, then the validator, then a handler that opens with `adminWrite(c, async ({ db, actor, audit, afterCommit }) => ...)`. Use `db` for every query of the change. When Better Auth makes the change, use `adminAuthWrite(c, async ({ actor, audit }) => ...)` and call `adminAuth.api.*` with `headers: c.req.raw.headers`, so the plugin's permissions and `rank-guard` run as the caller.
3. **Write the row.** Call `audit({ action, target: { id, label }, before, after })` once per change, with the fields the change touched. A create passes `after` only, a delete `before` only. Never pass a password: `adminWrite` throws on a key that matches `/password/i`, and `adminAuthWrite` drops it and logs at `error`. Put an email or any other side effect in `afterCommit`.
4. **Prove it.** `audit-coverage.test.ts` fails until step 1 names the route, and `admin-gate.test.ts` fails if the validator runs before the gate. Neither proves the row is written, so add a route test beside the route that signs in a seeded admin, calls it, and reads `audit_events` for the row. `admin-members.test.ts` is the model.

## What the transaction guarantees

`adminWrite` is one Postgres transaction. The change and its audit rows commit together, and a body that throws or answers 4xx keeps nothing. The audit rows go in as one insert. If that insert fails, the change rolls back with it and the request fails.

`adminAuthWrite` gives a weaker guarantee, because Better Auth makes the change outside our transaction. The change commits as Better Auth runs it, and the audit rows go in after it. A failed audit insert is logged at `error` and the change stands. Validate before you call Better Auth.

## The members screen

`src/routes/members.tsx` manages the admin group, the accounts in `ADMIN_ROLES`. It is the first settings page, at `/members`. Users lists every account; Members manages only the admin group. The api is `apps/api/src/routes/admin-members.ts` at `/admin/members`, and `membersQuery` in `src/lib/members-query.ts` reads `GET /admin/members`, which answers `{ me, members, removed }`. The route pages `listUsers` with a role filter until it has the whole group, so nothing is cut off at 100.

- Active and Removed tabs. Removing a member bans the account and ends its sessions. The account keeps its id, so its audit rows still name a real person, and a restore unbans the same account with its password.
- The Removed tab's "Removed" date and "Removed by" name come from the newest `member.remove` row. An account banned outside the screen falls back to `updatedAt` and no name.
- "Added by" comes from the `member.add` row. "Last sign-in" is the newest admin session still on record. Better Auth deletes a session at sign-out, so the column shows a dash, never "Never".
- A member changes their own name (`PATCH /:id`, Better Auth's own `/update-user`) and password (`POST /:id/password` with `currentPassword`, through `changePassword`; "Sign out my other sessions" is on by default, and the route passes the fresh session cookie back). A superadmin also adds members, resets another member's password (`setUserPassword`, then `revokeUserSessions`), removes, and restores. The route answers 403 for each of those before Better Auth runs, and self-removal answers 400.
- The rank guard stands behind the route and is stricter: it refuses an `admin` any change to an admin-group account, so an `admin` who adds even an `admin` gets 403. The screen shows "Add member" and registers its command only for a superadmin; the 403 stays the server's rule.
- Adding the email of a removed member answers 409 `member_removed` with the member, and the dialog offers a superadmin "Restore <name>".
- The member panel lists the member's three newest changes as actor (`GET /admin/audit-events?actor=<id>&limit=3`) and links to `/activity?actor=<id>`. The remove asks first in an alert dialog, and every save reports in a toast.

## The Activity page

`src/routes/activity.tsx` lists `audit_events` newest first, 50 rows a page, through `useInfiniteQuery` and a "Load older" button. The api is `apps/api/src/routes/admin-audit.ts` at `/admin/audit-events`, with `adminGate` before the validator on both routes.

- `GET /admin/audit-events` takes `actor`, `area`, `q`, `from`, `to`, `cursor` and `limit`, and answers `{ events, counts, areas, nextCursor }`. The cursor is `<ISO time>~<id>`, and any other cursor answers 400. `counts` holds `all` and each area under the filter minus the area, so a chip keeps its number when another chip is pressed.
- `GET /admin/audit-events/people` lists the person menu: the admin group plus every actor in the log, removed admins marked.
- Each event carries `label`, the action's words from its action file, and `areas` carries each area's words. The page shows the label; the raw action key shows only in the detail panel. An action no module registers any more reads as its key.
- The person, area and range live in the address through `validateSearch` (`activitySearch` in `src/lib/activity.ts`). The search box narrows by target label 300 ms after the typing stops.
- A row opens the detail panel with the exact time, the actor and role, the target, the action key, and a "What changed" table of each stored field before and after.

## Extension seams

Some module files take a project's own code through a seed file under `src/extend/`. A seed file is written once and is then the project's: `saasaloy update` never changes it. A module file imports it, so keep it; if you delete it, `saasaloy update --restore <path>` writes it again. Put your change in the seed file and leave the module file alone, and it keeps taking updates with no merge (ADR 0060, ADR 0067).

| Seed file | Shipped by | Read by | What goes in it |
| --- | --- | --- | --- |
| `src/extend/root.tsx` | `admin` | `src/components/app-shell.tsx` | `rootWrappers`, components that take `children`. AppShell renders `ShellLayout` inside each one, the first entry outermost, so the sidebar, the header and every page can read what a wrapper provides. They render only for a signed-in admin, never on `/login` or the access-denied screen. |
| `src/extend/payments.ts` | `payment` | `src/routes/payments.tsx` | `paymentsSearchExtension`, a zod object shape. `payments.tsx` spreads it into its `validateSearch` schema, so a key added here is typed on `Route.useSearch()` and on every link to `/payments`. |

A search key such as `method: z.string().optional().catch(undefined)` keeps a malformed value in a pasted link from failing the screen. A key does nothing by itself: read it with `Route.useSearch()` in the screen, and that edit is the one change left in the managed file.

`__root.tsx` takes no edit for a wrapper; `app-shell.tsx` applies them. The dashboard, `index.tsx`, has no seam yet.

## The typed client

`src/lib/api.ts` is the only place `hc` is called:

```ts
export const api = hc<AppType>(apiBaseUrl, {
  headers: { "x-auth-audience": "admin" },
  init: { credentials: "include" },
});
```

Four properties are load-bearing:

- **`AppType` is `apps/api`'s route chain.** `api.health.$get()`, its path and its per-status
  response shape all come from the route file. Change a response schema in `apps/api` and this app
  stops typechecking. Turbo runs `typecheck` across every workspace, so CI catches it.
- **`apiBaseUrl` is imported from `src/lib/auth.ts`**, not re-read from `import.meta.env`. The
  session cookie is scoped to the api origin, so an api client bound elsewhere would send none.
- **A unit test may import `@admin/lib/api` and `@admin/lib/auth` with no `.env`.** With `PUBLIC_API_URL` unset, the import passes and the first use of `api`, `auth` or `apiBaseUrl` throws an error that names the key. In the running app, `src/main.tsx` calls `adminEnv()` before it renders, so an unset key stops the app at start with the same error in the console. Keep that call. A test that sends a request stubs every key `src/env.ts` requires first, with `vi.stubEnv("PUBLIC_API_URL", ...)`, then imports the file. A file of your own that calls `adminEnv()` at module scope still fails on import, so call it inside a function.
- **`init.credentials: "include"`** is why this file exists instead of a one-line `hc()` per call
  site. `fetch` omits cookies cross-origin by default, so without it every request from `:3001`
  arrives anonymous and the api answers 401.
- **`x-auth-audience: admin`** names which of the browser's two sessions each call means. The browser sends both cookies to the api host, the client one included when a client is signed in on another app in the same browser. The `requireAdmin*` gates read the admin session whatever the header says, but a generic gate (`requireSession`, `requireTenant`, `authFor(c)`) reads the session the header names. Without it, a teams or subscription screen here would act as the client in the other tab. Any value other than `client` or `admin` gets 400.

`@repo/api/client` is a **types-only** export (its `package.json` maps `./client` under a `types`
condition alone), which is why `@repo/api` is a `devDependency`. No Worker code enters this bundle.

### Why `@cloudflare/workers-types` is in this app's `types`

`tsconfig.json` lists `"types": ["@cloudflare/workers-types", "vite/client"]`, and the first entry
looks wrong in a browser-only SPA. It is not.

Importing `AppType` makes `tsc` read **apps/api's whole source graph**, because the type *is* that
graph. That graph includes the auth handler api mounts, which imports `cloudflare:workers` and
annotates a `D1Database`. Without the ambient Workers types, those declarations fail to resolve and
the errors surface **here**, in `apps/admin`, pointing at files in `apps/api` that admin never
bundles a byte of.

So: **an admin typecheck error whose path starts `apps/api/` is usually not an admin bug.** Add a
Worker-only dependency to the api and read the error where it is reported, not where it is thrown.
The fix is nearly always in `apps/api` (or in another ambient type this app must declare), never a
change to `src/lib/api.ts`. The entry is types only; there is no runtime dependency on the Workers
runtime in this app.

### Why the two TanStack Router pins carry different numbers

`@tanstack/react-router` is pinned at `1.170.32` and `@tanstack/router-plugin` at `1.168.35`, which reads like drift and is not. TanStack releases the two on independent version lines, and `router-plugin@1.168.35` names `"@tanstack/react-router": "^1.170.32"` in its own `peerDependencies` — the pins are the matching pair, they just do not share a number. Do not "fix" the mismatch by inventing a `router-plugin@1.170.32`; no such release exists. Check the plugin's `peerDependencies` against the router pin instead, and move both together when `pnpm deps:update` offers a bump.

## Loader + Query, and why both

`src/main.tsx` creates one `QueryClient` at module scope and puts it on the **router context**, so a
route's `loader` prefetches through the same cache the component then reads:

```tsx
const router = createRouter({ routeTree, context: { queryClient }, defaultPreload: "intent" });
```

`ensureQueryData` in the loader starts the request while the route resolves, and `defaultPreload:
"intent"` starts it on hover, so the cache is warm before the component mounts. The component still
reads through `useQuery` rather than the loader's return value, because `useQuery` **subscribes**:
an invalidation anywhere in the app re-renders the screen.

Refresh by **invalidating the key**, not by calling `refetch()`. `invalidateQueries({ queryKey })`
refreshes every screen holding that query, and it is the same call a mutation's `onSuccess` makes.

The scaffold's defaults are `retry: 1` and `staleTime: 30_000` — backoffice numbers, not universal
ones. An admin clicks between a handful of screens, so a short stale window keeps a revisit instant,
and one retry absorbs a dropped packet without sitting on a down api for seconds.

A data route needs no `errorComponent` of its own: the router's default renders the shell `ErrorState` for a loader's throw and for a render failure. Add one only when the words should say more, as `/users` and the dashboard do.

The dashboard at `/` has no loader. It renders the shell `Dashboard` block from nav data, and its chips read the same `["nav-count", to]` queries the sidebar runs, through `navCountQuery` in `src/lib/nav-count.ts`. For a screen whose cards read separate requests, call `prefetchQuery` in the loader and do not await it, so the page paints at once and each card shows its own skeleton, data or failure; await in the loader for a screen that is one list.

## Theme and font

**The admin app carries its own theme file.** This module writes `packages/ui/src/styles/admin.css`, beside the web app's `brand.css`. It imports the shared `globals.css`, which owns Tailwind's entrypoint, the `@source` globs and the base layer and holds no token values. `admin.css` then imports the `shell` module's `shell.css` and the base template's `toast.css`, and declares the `dark` custom variant, this app's `:root` and `.dark` values, and its own `@theme inline` colour mapping and radius scale. The variant and the mapping repeat `brand.css`'s on purpose: each theme file holds its own, so a shadcn preset aimed at `brand.css` never reaches this app.

That `shell.css` import is load-bearing. It holds the `@source` line for `components/shell/`, the colour mapping for the status tokens, and the skeleton motion. Drop it and every shell primitive renders unstyled with no error. See the `saasaloy-shell` skill.

`src/main.tsx` imports `@repo/ui/styles/admin.css` and the Inter font package, and nothing else. That import needs the `"./styles/*": "./src/styles/*"` export in `packages/ui/package.json`, which the base template ships from the theme split onward. A project made before the split lacks it, and the admin build then fails to resolve `@repo/ui/styles/admin.css`. Run `saasaloy update` for the base and follow the steps in [Finish the theme split](https://github.com/mimukit/saasaloy/blob/main/docs/wiki/runbooks/finish-the-theme-split.md) first. **No route imports a stylesheet.** Two Tailwind entrypoints in one bundle means two copies of the base layer and a token set whose winner depends on import order.

The palette is a three-step neutral ramp measured off the reference screenshots — canvas darkest, panel one step lighter, hover and selected one step lighter again — with alpha hairlines over it: white at 8 % on dark, black at 8 % on light, and inputs a step stronger. The measured values are written into the header comment of `admin.css` beside the roles they fill; change a value there and update the comment with it. Light is a mapped variant on a neutral grey canvas and is first-class, not a fallback.

`apps/admin/DESIGN.md` records these tokens and the rules behind them, and fingerprints `admin.css`. After you change `admin.css`, run the `saasaloy-design` skill's `update` flow for the admin app. A theme preset never targets `admin.css`; it reaches the web app only.

Beyond the shadcn set, `admin.css` sets this app's values for the tokens `shell.css` declares and maps: the status pairs the primitives read (`--success`, `--warning`, `--info` and `--destructive-foreground`, each a fill tone and a darker text tone) and two accents. Each one replaces a neutral default in `shell.css`, in `:root` and in `.dark`:

- `--status-open` (and `--status-open-foreground`) — the muted blue of `StatusPill`'s `open` tone and of a primary circular action.
- `--status-ok`, `--status-warn` and `--status-bad` (each with a `-foreground`) — `StatusPill`'s `ok`, `warn` and `bad` tones. They copy the `--success`, `--warning` and `--destructive` values, and they exist so a theme preset, which sets `--destructive` and `--destructive-foreground` with another meaning, never repaints a status. No preset sets a `status-*` key.
- `--accent-sort` — the orange on `DataTable`'s active sort header. It is reserved for one indicator at a time and for an AI surface. It is never a section background, and `StatusPill` deliberately has no orange tone.

**Dark by default, and every stored choice wins — `system` included.** `applyStartingTheme()` in `src/main.tsx` runs above `createRoot` and is one line: `setTheme(hasChosenTheme() ? getStoredTheme() : "dark")`.

The `theme` key alone cannot carry this. `setTheme("system")` DELETES it — that is how `@repo/ui`'s state machine spells "follow the OS", and the landing page depends on it — so a first visit and a deliberate `system` both read as an absent key. `hasChosenTheme()` separates them by reading a second key, `theme-chosen`, which `installThemeToggle()` writes on every press and nothing clears. Never chosen means dark; chosen with no `theme` key means `system`, resolved against the OS.

`index.html` emits no `THEME_INIT_SCRIPT` — that is the Astro host's mechanism, and there is no Vite plugin here. The trade is one frame of the light palette on an empty body before the entry module runs. `main.tsx` calls `installThemeToggle()` from `@repo/ui/lib/theme` instead, for the OS listener that script would otherwise install. The Theme submenu below sets the theme itself.

`ThemeMenuItem` is a "Theme" submenu (`MenuSub`, `MenuSubTrigger`, `MenuSubPopup`) with one `MenuRadioItem` per entry in its `THEME_OPTIONS` list. A pick calls `setTheme(value)` inside `revealTheme`, then writes `THEME_CHOICE_KEY`, so the starting-theme rule in `main.tsx` keeps the choice on the next load, `system` included. It does not use the delegated `[data-theme-toggle]` handler, because that handler only flips light and dark. The current choice is the `data-theme` attribute on `<html>`, which `setTheme` writes, read through a `MutationObserver`. To add a theme, teach `@repo/ui/lib/theme` to apply it, then add one entry to `THEME_OPTIONS`. `main.tsx` still calls `installThemeToggle()` for its OS listener, which repaints a visitor on `system` when the OS changes.

### The font this app adds

- **`@fontsource-variable/inter`** is a runtime `dependency` of this app, imported from `src/main.tsx` beside `admin.css`, and set as `--font-sans` in a `@theme` block in `admin.css`. The import stays in the app because Tailwind resolves a CSS `@import` from the stylesheet's own folder, and `packages/ui` does not depend on the font. It is the app's only face; no mono font is loaded. The body enables Inter's `cv11` and `ss01` sets; `shell.css` adds `tabular-nums`.

It is exact-pinned. Template and module-descriptor dependencies are invisible to pnpm, so move it with `pnpm deps:update` and never by hand-typing a version. `@tanstack/react-table` belongs to the `shell` module now; see `saasaloy-shell`.

## Ports and CORS

| Service | Port | Pinned in |
|---|---|---|
| `apps/web` (Astro) | **3000** | `astro.config.mjs` |
| `apps/admin` (this app) | **3001** | `vite.config.ts` (`DEV_PORT` with fallback 3001, `strictPort`) |
| `apps/api` (Worker) | **4000** | `vite.config.ts` and `wrangler.jsonc` (`dev.port`) |

These are the main checkout's ports, each the `devPort` on its row in `packages/env/src/services.ts`. A linked worktree takes its own block from `pnpm dev:ports`, which writes `DEV_PORT` into each service's `.env.local` and records the ports in `.devports.json`. Restart `pnpm dev` after it changes a value.

`3001` is not cosmetic. `pnpm dev:ports` writes the admin origin into the api's `CORS_ORIGINS`
(in `apps/api/.env.local`), the one list the api's CORS spine and better-auth's `trustedOrigins`
both read, so a drifting port turns into a CORS rejection that reads like a code bug. `strictPort` makes a busy port fail loudly instead of quietly
shifting to `3002`, the port `apps/app` holds.

In production the origin comes from `PUBLIC_API_URL`, and the api needs the admin origin in
`CORS_ORIGINS`. The prefix is `PUBLIC_` rather than Vite's default `VITE_` (`envPrefix` in
`vite.config.ts`), so the bundle only inlines a variable a human deliberately named `PUBLIC_*`, and
one env key spells the api origin for `web`, `admin` and `waitlist` alike. Unset or empty, it falls
back to `http://localhost:4000`.

Cookie behaviour is the `auth` module's (ADR 0004). Cross-origin dev works because api's `cors()` sets `credentials: true` for the allowlisted origins and the cookie is host-only on `localhost`. Cookies ignore the port, so `:3000` and `:3001` see the same jar; the names `client.session_token` and `admin.session_token` are what keep a client sign-in on the web app from replacing this app's session. In
production, put the api and the admin app on sibling subdomains and set `COOKIE_DOMAIN`.

## Run it

```sh
pnpm --filter @repo/api dev    # :4000 in the main checkout, the real workerd runtime
pnpm --filter @repo/admin dev  # :3001 in the main checkout
```

Both, in two terminals. Admin on its own serves a login screen that cannot sign anyone in.

## Deploy

Static assets on a Worker, exactly like `apps/web`:

```sh
pnpm --filter @repo/admin build           # vite build → dist/
pnpm --filter @repo/admin exec wrangler deploy --dry-run
```

`wrangler.jsonc` declares `assets.directory: "./dist"` with
`not_found_handling: "single-page-application"` and **no `main`**. The SPA fallback is what makes a
hard reload of `/login` work; without it the request 404s, because no such file exists in `dist/`.
There are no bindings, and there should not be — the session and the database are reached through
`apps/api` over HTTP.

Set `PUBLIC_API_URL` at **build** time, not on the Worker. Vite inlines it into the bundle, so a
runtime variable would arrive too late to matter.

`pnpm deploy:production` deploys this app with every other Worker. Its `deploy` script is
`env-deploy admin`, which builds with the `admin` service's production values in the
environment, so the bundle inlines the production `PUBLIC_API_URL` and the dev `.env` stays as it
is. The app is assets-only, so it gets no secrets.

`saasaloy add admin` appends `{ service: "admin", order: 20 }` to `DEPLOY_TARGETS` in `packages/tooling/src/targets.ts`, so the admin deploys after the api it calls and before the web. It also appends the `admin-home` smoke check, `GET /` with a 200, which runs once `apps/admin/wrangler.jsonc` has a `routes[]` entry with `custom_domain: true`. `pnpm deploy:production --only admin` deploys this app alone after the gates. See the `saasaloy-deploy` skill.

## Removing the module

`saasaloy remove admin` deletes the files **this module** installed and prunes the directories that
leaves empty. A route file another module dropped into `src/routes/` is that module's, so it
survives, and `apps/admin/` survives with it as a half-workspace: no `package.json`, no
`vite.config.ts`, a stale `src/routeTree.gen.ts`, and the `@admin` alias still in `saasaloy.json`
because its prefix directory did not vanish.

**Remove the feature modules that dropped routes first, then `admin`.** Otherwise delete the
leftovers by hand before re-adding, or the next `add admin` restores a workspace around orphaned
files.

## Conventions to honor

- **A screen is a file drop** under `src/routes/`, never a patch. Let the plugin rewrite
  `src/routeTree.gen.ts`; never hand-edit it.
- **`tanstackRouter()` stays ahead of `react()`** in `vite.config.ts`.
- **A screen composes the shell blocks.** Start from `PageHeader` and `PageLayout` or `PageBody`; do not write shell markup, table markup, padding, or a page width of your own.
- **Admin code imports the shell set only.** `@repo/ui/components/shell/*`, `blocks/shell/*` and `containers/shell/*`; the lint rule fails a base primitive.
- **A block takes plain props and callbacks.** Nothing in `@repo/ui` imports `@repo/api`, `hono/client`, `@admin/lib/api`, a router, or reads `import.meta.env`.
- **`@tanstack/react-table` is imported by `data-table.tsx` and by nothing else.** A route that imports a `ColumnDef` has skipped the wrapper the next screen depends on.
- **Every mutation reports through a toast** (`notify` from `@repo/ui/lib/notify`), a destructive one confirms in an `AlertDialog` first, and a create flow opens in a `Dialog`.
- **`NAV_AREAS` stays `as const`.** That literal type is what turns a nav entry for a missing route
  into a typecheck failure instead of a 404.
- **One theme file, `@repo/ui/styles/admin.css`, imported once from `src/main.tsx`.** A second Tailwind
  entrypoint duplicates the base layer and makes the token set order-dependent.
- **Dark is the default, and a stored choice wins.** Gate it on `hasChosenTheme()`. `getStoredTheme()`
  alone cannot tell an unset key from a deliberate `system`, because `system` is spelled as no key.
- **Orange is `--accent-sort` and nothing else.** One active sort indicator, or an AI surface. Never
  a section background and never a status pill.
- **Loading, not-found and error screens come from the app.** Inherit the router defaults and `__root.tsx`'s `notFoundComponent`; override a route's `errorComponent` only for better words, and do not write error markup outside the shell `ErrorState`.
- **One `hc` call, in `src/lib/api.ts`.** Import `api`; do not build a second client, and do not drop its `x-auth-audience: admin` header.
- **The auth client is `createAdminClient`.** `src/lib/auth.ts` exports it as `auth`; never swap in `createClient`.
- **`/admin/auth/*` belongs to the admin auth instance.** An api route or middleware this app adds under `/admin/*` must not claim or gate it.
- **One origin for api and auth**, from `src/lib/auth.ts`'s `apiBaseUrl`. A split origin loses the
  session cookie.
- **The guard lives in `__root.tsx`'s `beforeLoad`**, and it is default-deny. A per-route session
  check is redundant, because every deny there is a throw and no child loader runs after one. Keep
  it that way: a deny that returns instead of throwing silently re-opens the loaders it was meant to
  stop. Do not turn `AccessDenied` into a redirect either.
- **`adminGate` comes before every validator on an admin route.** A validator listed first answers a signed-out caller with a 400 that describes the input. `admin-gate.test.ts` fails on it.
- **Project code goes in `src/extend/`, not in a merged file.** A wrapper goes in `rootWrappers`, a payments search key in `paymentsSearchExtension`. An edit in place makes the file merge three ways on every update, and it can get conflict markers.
- **Every admin endpoint calls `requireAdmin` or `requireAdminApp`**, whatever the guard in `__root.tsx` does. The screen inheriting `beforeLoad` is not authorization; it is the reason a missing server check looks fine in a browser.
- **`forgetSession()` before `router.invalidate()`**, on every sign-in and sign-out path.
- **Describe a request once with `queryOptions`**, prefetch in the loader, read with `useQuery`,
  refresh by invalidating the key.
- **Browser env vars are `PUBLIC_*`.** A `VITE_*` name is not exposed here.
- **No bindings and no Worker entry.** Anything needing a database binding, R2 or a secret belongs in `apps/api`.

## Next

Run `saasaloy-feature` to build the first product entity end to end, with its list on an admin screen.
