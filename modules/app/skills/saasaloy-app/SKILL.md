---
name: saasaloy-app
description: Runbook for the app capability — the customer SPA at apps/app on port 3002, where every signed-in user lands. Use when adding a product screen (a list or a form) to apps/app, putting a screen in the sidebar or in Settings (app.settings, the Profile and Security pages), changing the dashboard on the home screen (count chips, quick actions), adding a record search source (app.searchSources), protecting a screen by session or by role, calling the api from the app with the typed hc client and TanStack Query, wiring the sign-in and sign-up routes, changing the app's canvas in app.css, debugging the :3002 → :4000 cookie and CORS flow (including COOKIE_DOMAIN and the workers.dev case), deploying the static bundle to Workers, or removing the module.
---

# app — the customer SPA

`apps/app` is the product a signed-in user sees: a TanStack Router + Vite SPA on port 3002, built on the `shell` frame with the web brand tokens, light first. `apps/web` keeps the public pages; `apps/admin` is the backoffice for the admin group. Any signed-in account may open `app`. See ADR 0047 for why the product lives here and not in `web` or `admin`.

`saasaloy add app` installs `api`, `auth` and `shell` first, and needs no `admin`. It writes:

| Path | What it is |
|---|---|
| `apps/app/` | the SPA: `vite.config.ts` (`DEV_PORT`, fallback 3002, `strictPort`), `wrangler.jsonc` (assets only), `src/env.ts` |
| `apps/app/src/routes/__root.tsx` | the one guard: no session sends the visitor to `/sign-in?redirect=…`; it also mounts the one Sonner `<Toaster />`, so every screen raises a toast with `notify` from `@repo/ui/lib/notify` |
| `apps/app/src/routes/sign-in.tsx`, `sign-up.tsx` | the `auth` module's `SignInCard` and `SignUpCard`, with the calls to the client instance |
| `apps/app/src/routes/index.tsx` | the home screen: the shell `Dashboard` block (greeting, search box, count chips, quick actions) |
| `apps/app/src/routes/settings.tsx`, `profile.tsx`, `security.tsx` | `/settings` redirects to the first settings page; Profile (`/profile`) edits the name; Security (`/security`) changes the password and lists the active sessions |
| `apps/app/src/components/nav.ts` | the sidebar's nav data and `NAV_GROUPS` |
| `apps/app/src/components/settings.ts` | the settings pages, `SETTINGS`, and `settingsFor(pathname)` |
| `apps/app/src/components/nav-counts.ts` | the sidebar's live counts, `NAV_COUNTS`, empty until a module adds a row |
| `apps/app/src/components/quick-actions.ts` | the dashboard's quick action sources and `QUICK_ACTION_ORDER` |
| `apps/app/src/components/search-sources.ts` | the palette's record search sources, `SEARCH_SOURCES`, empty as shipped |
| `apps/app/src/lib/auth.ts`, `api.ts`, `redirect.ts` | the auth client and session cache, the typed api client, the safe-destination check |
| `packages/ui/src/styles/app.css` | the app's one stylesheet: `brand.css`, `shell.css`, two canvas values |

It also appends an `app` row to `packages/env/src/services.ts`, a deploy target and a smoke check to `packages/tooling/src/targets.ts`, and a `PUBLIC_API_URL` entry for `app` to `packages/env/.env.example`. The `auth` module's blocks under `packages/ui/src/blocks/auth/` arrive in the same run: `auth` ships them with `when: { installed: ["shell"] }`, so the `shell` this module brings writes them.

## Wire-up

After `saasaloy add app`:

1. Run `pnpm install`.
2. Run `saasaloy env`, then `pnpm env:setup`. `apps/app/.env` gets `PUBLIC_API_URL` (`http://localhost:4000` in dev).
3. Run `pnpm db:seed` if the database is empty, then `pnpm dev`. Open `http://localhost:3002` and sign in as `member@example.test` with the password `saasaloy-dev-password`, or create an account on `/sign-up`.
4. **In dev, run `pnpm env:setup` after the add.** It runs `pnpm dev:ports`, which puts the app's origin into the api's `CORS_ORIGINS` in `apps/api/.env.local`. Until then every call from the app fails CORS (see Failure modes).
5. **In production**, add the app's origin to `CORS_ORIGINS`, the one list the api CORS spine and `auth`'s `trustedOrigins` both read: `CORS_ORIGINS=https://x.com,https://app.x.com,https://admin.x.com`. There is no localhost fallback, so name every frontend. Put the app and the api on sibling subdomains of one domain you own, and set `COOKIE_DOMAIN=.x.com` when the derived one does not match. Set `PUBLIC_API_URL` for the `app` service to the api's origin.

## Add a screen

Drop `src/routes/<screen>.tsx` with a `createFileRoute` whose id matches the file path. The file is a child of `src/routes/__root.tsx`, so it gets the shell and the session guard with no work of its own. `@tanstack/router-plugin` rewrites `src/routeTree.gen.ts` on the next `pnpm dev` or `pnpm build`, and `pnpm typecheck` runs `tsr generate` first, so a new route typechecks before Vite has run. Both read the generator options in `tsr.config.json`. Never edit `src/routeTree.gen.ts` by hand.

A screen an anonymous visitor must open, such as a second sign-in screen, needs a row in `AUTH_SCREENS` in `src/lib/redirect.ts`. The root guard lets an anonymous visitor in on those paths and sends a signed-in one to `/`, and `resolveDestination()` never returns to one. A module adds its row to the `app.authScreens` table (`"entry": { "path": "/phone/sign-in" }`), as `auth-phone` does, and the CLI writes it into `src/lib/redirect.generated.ts`. A row of your own goes after the spread in `redirect.ts`, never in the generated file.

Then put it in the sidebar: add a row to `NAV_AREAS` in `src/components/nav.ts`. The `to` is checked against the route tree, so a typo fails `pnpm typecheck`. A row takes an optional `shortcut`, `G` then a letter written as `"G P"`; pick the letter by hand and keep it unique, because the tool repo's `commands.test.ts` fails on two rows with one shortcut. A row also takes an optional `quickAction` that puts it on the dashboard; see [The dashboard](#the-dashboard). A page a person uses to configure the account, not to do daily work, goes in Settings instead; see [Add a settings page](#add-a-settings-page). Every row becomes a "Go to <label>" command in `src/components/commands.ts`, which `AppShell` declares next to sign out and the three theme choices. `signOut` from `useSignOut()` resolves `false` when the api call fails: the account menu shows the hook's `error` inline, and the palette, which closes on run, shows the same words in a `notify.error` toast. A screen declares its own with `useCommands(commands, { scope: "route", label })`. They do nothing until the `command` module is installed, which appends itself to `src/components/shell-extensions.ts`.

```ts
{
  label: "Workspace",
  items: [
    { to: "/projects", label: "Projects", icon: FolderIcon, shortcut: "G P" },
  ],
},
```

Every row names one group of `NAV_GROUPS` in `nav.ts`. The sidebar shows the groups in this order:

| Group | Rows |
|---|---|
| Work | Home |
| Workspace | Agents (`agent`), Notifications (`notification`) |
| Account | Settings |

A row that names another group fails `pnpm typecheck`, throws when the nav loads, and fails the tool repo's `nav.test.ts`, which reads every module's `app.nav` rows. A new group needs a change to `NAV_GROUPS`, at the position the sidebar should show it. A module adds its row with an `app.nav` table row (`area`, `group`, `entry` and the icon `import`), which the CLI writes into `src/components/nav.generated.ts`. Settings is always the last row of the last group: `withRows` moves it there after it adds the module rows.

### Add a settings page

Settings is one sidebar row that opens a frame with a column of settings pages. The app ships Profile (`/profile`, `G S`, quick action "Edit your profile") and Security (`/security`). The `notification` module adds Notifications (`/notification-settings`) and `api-keys-user` adds API keys (`/api-keys`).

Drop the route file as for any screen, then add a row to `SETTINGS` in `src/components/settings.ts`, not to `NAV_AREAS`. A module adds its row with an `app.settings` table row, which the CLI writes into `src/components/settings.generated.ts`:

```json
{
  "table": "app.settings",
  "area": "/",
  "group": "General",
  "order": 10,
  "entry": { "to": "/notification-settings", "label": "Notifications" },
  "import": { "name": "BellIcon", "from": "lucide-react" }
}
```

- A row is `{ to, label, icon, group, shortcut?, quickAction? }`. `group` is the section heading; every shipped row uses "General", and the headings show only when the rows name two or more. `order` sorts the module rows, which come after Profile and Security. A row of your own goes after the spread in `settings.ts`.
- The page keeps its own route path, such as `/profile`, never `/settings/profile`. It has no sidebar row: the Settings row is active on every settings page.
- `AppShell` calls `settingsFor(pathname)`, which matches a row's path and every path under it, and wraps the page in the shell's `SettingsLayout`. The page path reads "Settings / <page>". Below 768 px the column becomes a Select above the page.
- `/settings` redirects to the first row.
- Each row becomes a "Go to <label>" command, with its `shortcut` when it has one.

The Security page shows the password section only when the account has a credential login, and always lists the active sessions, through Better Auth's `changePassword` and `listSessions`.

### The dashboard

`src/routes/index.tsx` renders the shell's `Dashboard` block. The `saasaloy-shell` skill describes the block. The app's side:

- **Chips.** A `NAV_COUNTS` entry with a `chip: { one, other }` field shows a chip such as "3 unread notifications" while its live count is above 0. The chip links to the entry's `to`.
- **Quick actions.** A nav row, a settings row or a command with `quickAction: true` shows on the list under its label or title; `quickAction: "Open notifications"` shows that text. `QUICK_ACTION_ORDER` in `src/components/quick-actions.ts` sets the order by a row's `to` or a command's `id`. A key whose module is absent is skipped. As shipped the list is Open notifications (`G N`), Open agents (`G A`), Edit your profile (`G S`) and Show all shortcuts (`?`), each when its module is installed.
- Without the `command` module, the search box and the keycaps hide, and the rest still renders.

### Add a record search source

`SEARCH_SOURCES` in `src/components/search-sources.ts` lists the record lists the command palette searches. The app ships it empty, because no shipped module owns a record list a customer searches. With no source, the palette searches commands only and its trigger reads "Search commands…". A module adds a source with an `app.searchSources` row, `{ "table": "app.searchSources", "entry": { "id": "projects", "label": "Projects", "path": "/projects/search" } }`, which the CLI writes into `src/components/search-sources.generated.ts`. A source of your own goes after the spread.

The api route at `path` answers `GET <path>?q=<text>&limit=<n>` with `{ results: [{ id, title, subtitle?, to }] }`. It must filter to the session user's own records, escape `%` and `_` before its `ILIKE`, and answer 400 to a `q` over 100 characters. "Record search" in the `saasaloy-shell` skill has the full contract.

### Add a live count to a nav row

A static `count` in `NAV_AREAS` is a number fixed at build time. A number that changes, such as how many notifications are unread, is a live count. `NAV_COUNTS` in `src/components/nav-counts.ts` lists them, one `{ to, path }` per row. `to` is the row's `to` in `NAV_AREAS`. `path` is an api path that answers `{ count: number }` behind the user's session.

A module adds its entry with a row of the `app.navCounts` table. The CLI writes it into `src/components/nav-counts.generated.ts`, and `NAV_COUNTS` spreads that file:

```json
{
  "table": "app.navCounts",
  "entry": {
    "to": "/notifications",
    "path": "/notifications/unread-count",
    "chip": { "one": "unread notification", "other": "unread notifications" }
  }
}
```

`chip` is optional. With it, the dashboard shows the count as a chip too; see [The dashboard](#the-dashboard). A count of your own goes after the spread in `nav-counts.ts`, never in the generated file. The CLI overwrites that file, and `saasaloy update` refuses when it was edited.

`AppShell` runs one TanStack query per entry under the key `["nav-count", to]` and passes the numbers to `ShellLayout` as `counts`. Each query fetches `PUBLIC_API_URL` plus `path` with the session cookie. It refetches every 60 s while the tab is visible, on every window focus (`refetchOnWindowFocus: "always"`, so a count fetched inside the 30 s `staleTime` still refetches), and on a `pageshow` with `persisted` set, which is a back-forward cache restore. A live count replaces the row's static `count`, and a live 0 hides the badge.

A failed fetch (a network error, a non-OK answer or a body without a numeric `count`) throws, so TanStack Query keeps the last count it read. The badge never drops to 0 or disappears because of a failure. Before the first success the row keeps its static `count`. A screen whose action changes a count invalidates the key after the mutation, so the badge follows with no reload:

```ts
await queryClient.invalidateQueries({ queryKey: ["nav-count", "/notifications"] });
```

Every screen renders inside the shell's page frame, which owns the width, the background and the gutter. Never set a page's own `max-w-*`, padding or background. Compose from the `shell` set only: `@repo/ui/components/shell/*`, `@repo/ui/blocks/shell/*`, `@repo/ui/containers/shell/*`. The base `oxlint.config.mjs` makes a base primitive under `apps/app/**` a lint error. `saasaloy-shell` lists the blocks.

### The list recipe

A list reads the api through TanStack Query, and the loader fills the cache before the first paint. The route below assumes an api route `GET /projects` that answers `{ projects, total }`; the `saasaloy-feature` skill builds one.

```tsx
// src/routes/projects.index.tsx  →  /projects
import { queryOptions, useQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { FolderIcon } from "lucide-react";

import { DataTable } from "@repo/ui/blocks/shell/data-table";
import type { DataTableColumn } from "@repo/ui/blocks/shell/data-table";
import { EmptyState } from "@repo/ui/blocks/shell/empty-state";
import { PageHeader } from "@repo/ui/blocks/shell/page-header";
import { Button } from "@repo/ui/components/shell/button";
import { StatusPill } from "@repo/ui/components/shell/status-pill";
import { PageLayout } from "@repo/ui/containers/shell/page-layout";

import { api } from "@app/lib/api";

const projectsQuery = queryOptions({
  queryKey: ["projects"],
  queryFn: async () => {
    const res = await api.projects.$get();
    if (!res.ok) {
      throw new Error(`The api answered ${res.status}.`);
    }
    return res.json();
  },
});

type Project = Awaited<ReturnType<NonNullable<typeof projectsQuery.queryFn>>>["projects"][number];

const COLUMNS: readonly DataTableColumn<Project>[] = [
  { id: "name", header: "Name", value: (project) => project.name },
  {
    id: "status",
    header: "Status",
    value: (project) => project.status,
    cell: (project) => <StatusPill label={project.status} tone={project.status === "active" ? "ok" : "neutral"} />,
  },
  {
    id: "updated",
    header: "Updated",
    value: (project) => project.updatedAt,
    cell: (project) => new Date(project.updatedAt).toLocaleDateString(),
  },
];

export const Route = createFileRoute("/projects/")({
  loader: ({ context }) => context.queryClient.ensureQueryData(projectsQuery),
  component: Projects,
});

function Projects() {
  const { data } = useQuery(projectsQuery);
  return (
    <PageLayout>
      <PageHeader
        title="Projects"
        count={data?.total}
        actions={<Button render={<Link to="/projects/new" />}>New project</Button>}
      />
      <DataTable
        caption="Projects"
        columns={COLUMNS}
        rows={data?.projects ?? []}
        rowId={(project) => project.id}
        emptyState={<EmptyState icon={FolderIcon} title="No projects yet" description="Create the first one." />}
      />
    </PageLayout>
  );
}
```

`value` is what a column sorts on and shows when it has no `cell`. Read `data` through `?.` even after the loader ran: `useQuery` types it as `T | undefined`, and the repo compiles with `strict`. Check `DataTableColumn`, `PageHeader` and `StatusPill` against their files under `packages/ui/src/` when a prop does not type-check; the shell owns them.

### The form recipe

A form posts through a TanStack Query mutation, then refreshes the list and navigates back. The server validates again; the form's checks are for the person typing.

```tsx
// src/routes/projects.new.tsx  →  /projects/new
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import type { SubmitEvent } from "react";

import { PageHeader } from "@repo/ui/blocks/shell/page-header";
import { Button } from "@repo/ui/components/shell/button";
import { Field, FieldError, FieldLabel } from "@repo/ui/components/shell/field";
import { Form } from "@repo/ui/components/shell/form";
import { Input } from "@repo/ui/components/shell/input";
import { Textarea } from "@repo/ui/components/shell/textarea";
import { PageBody } from "@repo/ui/containers/shell/page-body";
import { notify } from "@repo/ui/lib/notify";

import { api } from "@app/lib/api";

export const Route = createFileRoute("/projects/new")({ component: NewProject });

function NewProject() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const create = useMutation({
    mutationFn: async (input: { name: string; description: string }) => {
      const res = await api.projects.$post({ json: input });
      if (!res.ok) {
      throw new Error(`The api answered ${res.status}.`);
    }
      return res.json();
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["projects"] });
      notify.success("Project created");
      await navigate({ to: "/projects" });
    },
    onError: (error) => {
      notify.error("The project was not created", { description: error.message });
    },
  });

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const name = data.get("name");
    const description = data.get("description");
    create.mutate({
      name: typeof name === "string" ? name : "",
      description: typeof description === "string" ? description : "",
    });
  }

  return (
    <>
      <PageHeader title="New project" />
      <PageBody>
        <Form onSubmit={submit} className="flex max-w-xl flex-col gap-4">
          <Field>
            <FieldLabel>Name</FieldLabel>
            <Input name="name" required />
            <FieldError />
          </Field>
          <Field>
            <FieldLabel>Description</FieldLabel>
            <Textarea name="description" />
          </Field>
          <Button type="submit" loading={create.isPending} className="self-start">
            Create project
          </Button>
        </Form>
      </PageBody>
    </>
  );
}
```

A form's `max-w-*` is the field column's width inside the page, not the page's width, so it does not fight the frame.

## Protect a screen

**The session.** Every route under `__root.tsx` already needs one. The guard reads `loadSession()` once per page load; a visitor with none goes to `/sign-in?redirect=<the page>`, and the sign-in screen sends them back after a sign-in. `src/lib/redirect.ts` keeps that `redirect` on this origin and on a route this app has, or falls back to `/`.

**A role.** Ask the api, not the session object. The client session this app holds is not typed with `role`: `adminClient()` rides on the admin client only (see `saasaloy-auth`). So a role-gated screen calls a route the api guards with `requireRole`, in its `beforeLoad`, and sends the visitor home on a `403`:

```tsx
export const Route = createFileRoute("/subscription")({
  beforeLoad: async () => {
    const res = await api.subscription.$get();
    if (res.status === 403) {
      throw redirect({ to: "/" });
    }
  },
  component: Subscription,
});
```

An organization role from the `teams` module is a different question with its own helper, `can()` from `@repo/auth/permission-rules`; `saasaloy-teams` covers it.

**The api is the real gate.** Hiding a screen protects nothing. Every api route the screen calls checks the session or the role itself, with `requireSession(c)` or `requireRole(c, …)` from `@repo/auth/server` (see `saasaloy-auth`). A request from `app` carries the client session, because `src/lib/api.ts` sends no `x-auth-audience` header.

## Follow the session

A module that must know who is signed in, on the auth screens too, adds an `app.sessionObservers` row. It names a function that answers with a `SessionObserver` from `src/lib/session-observers.ts`. The observer gets the user's id, or `null`, each time `loadSession()` has an answer from the api: on the first load, after a sign-in and after a sign-out. A request that failed calls no observer, because it says nothing about the session. An observer never blocks the page. `mobile-webview` uses it to tell the mobile app who is signed in.

## Call the api

`src/lib/api.ts` exports `api`, an `hc<AppType>` client: `api.<route>.$get()` returns the route's own response type, with no hand-written fetch. It sends the session cookie (`credentials: "include"`) to `PUBLIC_API_URL`. Wrap each call in `queryOptions` for a read and `useMutation` for a write, as the recipes above do.

A unit test may import `@app/lib/api` and `@app/lib/auth` with no `.env`. With `PUBLIC_API_URL` unset, the import passes and the first use of `api`, `auth` or `apiBaseUrl` throws an error that names the key. In the running app, `src/main.tsx` calls `appEnv()` before it renders, so an unset key stops the app at start. Keep that call. A test that sends a request stubs every key `src/env.ts` requires first, with `vi.stubEnv("PUBLIC_API_URL", ...)`, then imports the file.

An api route a screen calls is the `api` module's business: add it under `apps/api/src/routes/` and gate it there. `saasaloy-api` has the route recipe, and `saasaloy-feature` builds a table, a route and a screen together.

## Theme and stylesheet

`src/main.tsx` imports `@repo/ui/styles/app.css`, the app's one Tailwind entrypoint. It imports `brand.css` (the web brand tokens, which import `globals.css`), then `shell.css` (the shell primitives' `@source` line, status tokens and motion), then sets two canvas values per theme: `--sidebar` and `--sidebar-accent`. Those are the round 2 values the approved mockup settled on, so the white panel stands off the canvas. A shadcn preset applied to `brand.css` repaints `app` and the landing page together; `admin` keeps its own theme in `admin.css`.

The app starts light on a first visit and keeps the visitor's choice after that, `system` included. The theme menu sits in the shell's account menu.

## Ports and CORS

| Service | Port |
|---|---|
| `apps/web` | 3000 |
| `apps/admin` | 3001 |
| `apps/app` (this app) | **3002**, with `strictPort` |
| `email-react` preview | 3003 |
| `apps/api` | 4000 |

These are the main checkout's ports, each the `devPort` on its row in `packages/env/src/services.ts`. A linked worktree takes its own block from `pnpm dev:ports`, which writes `DEV_PORT` into each service's `.env.local` and records the ports in `.devports.json`. Restart `pnpm dev` after it changes a value.

`pnpm dev:ports` writes `http://localhost:3002` (and the `DEV_HOST` origin) into the api's `CORS_ORIGINS`, which the CORS spine and `auth`'s `trustedOrigins` both read. `strictPort` makes a busy port fail at once rather than move to 3003, where nothing allows it. Cookies ignore the port, so the app at :3002 and the api at :4000 share the `localhost` jar, and the client cookie (`client.session_token`) never replaces the admin app's `admin.session_token`.

## Deploy

`apps/app/wrangler.jsonc` serves `dist/` as Workers static assets with `not_found_handling: "single-page-application"`, so a hard reload on `/projects` gets `index.html` and the router takes over. `pnpm deploy:production` deploys it after the api and admin (`order: 25`) through the `deploy` script, `env-deploy app`, and smoke-checks `/` when the Worker has a custom domain route. Set the production `PUBLIC_API_URL` for `app` and add the app's origin to `CORS_ORIGINS` first (step 5 of Wire-up). `saasaloy-deploy` has the full run.

## Removing the module

`saasaloy remove app` deletes `apps/app`, `app.css` and the rows in `services.ts` and `targets.ts`, and leaves `shell` and `auth` installed. Take the app's origin out of `CORS_ORIGINS`, and run `pnpm install` so the lockfile drops the workspace. `saasaloy remove shell` then removes the auth blocks too, unless `admin` still needs `shell`.

## Failure modes

- **The browser console says the request was blocked by CORS, or sign-in answers `403` with `INVALID_ORIGIN`.** The origin is not in the list. In dev, run `pnpm env:setup` (or `pnpm dev:ports`) so the app's origin joins `CORS_ORIGINS` in `apps/api/.env.local`, then restart `pnpm dev`. In production, add the app's origin to `CORS_ORIGINS` and redeploy the api; there is no localhost fallback, so the list has to name every frontend.
- **Sign-in succeeds, then the guard sends the visitor straight back to `/sign-in`.** The browser did not keep the session cookie, or does not send it to the api. The app and the api must be same-site: sibling subdomains of one domain you own, such as `app.x.com` and `api.x.com`. Set `COOKIE_DOMAIN=.x.com` when the domain derived from `BETTER_AUTH_URL` is not the shared parent.
- **The same loop on `*.workers.dev`.** `workers.dev` is on the public suffix list, so `app.<account>.workers.dev` and `api.<account>.workers.dev` are two different sites, and no `COOKIE_DOMAIN` can join them. Browsers treat the session cookie as third-party and drop it. Put both Workers on custom domains of one zone.
- **The app is a blank page, and the console names `PUBLIC_API_URL`.** `apps/app/.env` lacked it at build time. Run `saasaloy env` and `pnpm env:setup`; for a deploy, set it for the `app` service.
- **`pnpm dev` fails with "Port 3002 is already in use".** Another process holds it, often an older `email-react` preview from before it moved to 3003. Stop that process with `pnpm dev:stop` if it belongs to this checkout; do not change the port. To run a second checkout beside this one, use a linked worktree and `pnpm dev:ports`.
- **The pages render with no styles.** `src/main.tsx` no longer imports `@repo/ui/styles/app.css`, or `app.css` lost its `shell.css` import. Restore both.
- **The sign-in card renders unstyled.** The blocks are missing: `packages/ui/src/blocks/auth/` is empty because `shell` was installed before `auth`'s blocks existed. Run `saasaloy update`.

## Next

Run `saasaloy-feature` to build the first product feature end to end: the table, the api route, the screen here, and its test.
