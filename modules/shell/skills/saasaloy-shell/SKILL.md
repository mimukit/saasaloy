---
name: saasaloy-shell
description: Runbook for the shell capability — the frame, the coss primitive set, the page blocks, the command contract, the shell extension seam and shell.css under @repo/ui/*/shell that every signed-in SPA (admin, app) renders. Use when adding a nav entry or an area, declaring a screen's commands or keyboard shortcuts with useCommands, adding a shell extension, using the shell in a new app, wiring ShellLayout (areas, link, account, signOut, counts, subtitle, trail, root), using SettingsLayout, Dashboard or RecordSearchContext, composing a page from PageHeader, PageLayout, PageBody, DataTable, DetailPanel, FilterChips, EmptyState, ErrorState or StatusPill, adding a date picker, a password input, an attention menu or a grouped table, replacing the brand mark, picking a primitive, setting the status, sort-accent or motion tokens an app stylesheet overrides, fixing an unstyled primitive or a transparent status pill, upgrading a project that installed admin before the shell moved out of it, or removing the module.
---

# shell — the frame every signed-in app renders

`shell` writes one UI kit into `@repo/ui`: the app frame (layout, sidebar, nav, account menu, theme submenu), the page frame and layouts, the page blocks, about 40 primitives adapted from coss ui on Base UI, three helpers, the brand mark, and one stylesheet layer. `admin` and `app` both depend on it, so a project gets it through either one, or alone with `saasaloy add shell`.

It holds **no auth logic and no router**. Each app reads its own session and router and passes them in as props: `admin` guards on the role, `app` on the session. It depends on no module, imports no app stylesheet, and reads semantic tokens only, so it renders in the admin theme and in the web brand theme alike.

| Folder in `packages/ui/src/` | What it holds |
|---|---|
| `components/shell/` | the primitives, `RouteError` (the router default error component) and `NOTICE.md` (the MIT notice the copy needs) |
| `blocks/shell/` | `PageHeader`, `DataTable`, `DetailPanel`, `FilterChips`, `AttributeList`, `EmptyState`, `ErrorState`, `PageSkeleton`, `AttentionMenu`, `BrandMark`, `ThemeMenuItem`, `Dashboard` |
| `containers/shell/` | `ShellLayout`, `ShellSidebar`, `ShellNav` types, `PageFrame`, `PageLayout`, `PageBody`, `SettingsLayout` |
| `lib/shell/` | `withLiveCounts`, `useMediaQuery`, the segmented-control variants, `attentionRows`, `groupRows`, `updatedLabel`, the command contract and the key-hint context (`commands.ts`), the sidebar's hint split (`shortcut-hints.ts`), the extension seam (`extensions.ts`), the dashboard rules (`chipText` and `dashboardChips` in `nav-counts.ts`, `quick-actions.ts`, `greeting.ts`), the record search contract (`record-search.ts`), and the app glue both signed-in apps share: `initialsOf` (`initials.ts`), `resolveDestination` and `toInternalPath` (`destination.ts`), `recordIcon` (`record-icon.ts`) and `onRestoredPage` (`restored-page.ts`) |
| `assets/shell/` | `brand-mark-light.svg` and `brand-mark-dark.svg` (replace both with your own mark, see [The brand mark](#the-brand-mark)) and `assets.d.ts` |
| `styles/shell.css` | the `@source` line for the primitives, the status and sort tokens with defaults, the skeleton motion |

It also adds `@tanstack/react-table` to `packages/ui/package.json`, for `DataTable` alone.

## Use the shell in a new app

A new signed-in app is a Vite SPA like `apps/admin` or `apps/app`. Four steps put it in the frame:

1. **Make one stylesheet** at `packages/ui/src/styles/<app>.css` and import it once from the app's `src/main.tsx`. It imports a theme, then `shell.css`, then sets any value it changes:

   ```css
   @import "./brand.css"; /* the web brand tokens, or "./globals.css" plus a token block of its own */
   @import "./shell.css";

   :root {
     --sidebar: oklch(0.97 0 0);
   }
   ```

2. **Add the app to the lint rule.** Add `apps/<app>/**` to the twin-primitive rule's `files` in `oxlint.config.mjs`, so a base primitive there is an error.

3. **Write an `AppShell`** in the app's `src/components/app-shell.tsx` that reads the router and the session and renders `ShellLayout`. `apps/admin/src/components/app-shell.tsx` is the worked example:

   ```tsx
   <ShellLayout
     areas={NAV_AREAS}
     area={areaFor(pathname)}
     currentPath={pathname}
     link={ShellNavLink}
     account={{ name, email: session.user.email, initials: initialsOf(name) }}
     signOut={signOut}
     subtitle={null}
   >
     {children}
   </ShellLayout>
   ```

   | Prop | What it takes |
   |---|---|
   | `areas`, `area` | the app's `NAV_AREAS` and the area of the current path |
   | `currentPath` | the router's pathname; the sidebar marks the active row with it |
   | `link` | a component that renders the router's `Link` and sets `aria-current` |
   | `account` | `name`, `email` and `initials` for the account menu |
   | `signOut` | `{ signOut, pending, error }`; a success navigates to the app's sign-in route |
   | `counts?` | live nav counts keyed by a row's `to` (see `saasaloy-admin`) |
   | `subtitle?` | the line under the product name; `"Admin"` by default, `null` hides it |
   | `trail?` | `readonly { label: string; to?: string }[]`, the page path after the area when it goes deeper than the nav label, for example Projects / New project. A step with `to` renders through `link`; the last step is the current page |
   | `root?` | `{ label: string; to?: string }`, the first step of the page path in place of the area label. On a settings page `AppShell` passes `{ label: "Settings" }` with no `to`, because the sidebar's Settings row is already the link, and the page path reads "Settings / Flags" |
   | `organizationPicker?` | the #141 organization picker slot |
   | `extensions?` | the app's `shellExtensions` list; see [Shell extensions](#shell-extensions) |
   | `attention?` | a node rendered last in the header, after the extension headers; the admin passes an `AttentionMenu` (see [The attention menu](#the-attention-menu)) |

4. **Wrap the routes** in `PageFrame` in the root route, and set the router's `defaultPendingComponent` to `PageSkeleton` and `defaultErrorComponent` to `RouteError` from `components/shell/route-error`, which renders `ErrorState` with a retry. Mount `<Toaster position="bottom-right" />` from `@repo/ui/components/sonner` once, beside the branches, so a toast outlives a sign-in or a sign-out.

The guard stays in the app's root `beforeLoad`. The shell renders whatever the app hands it and never checks a session.

## Add a nav entry

The nav data lives in the app, in `src/components/nav.ts`, as `NAV_AREAS` with `as const`. The shell reads it through the structural types in `containers/shell/shell-nav.tsx`, where `to` is a plain string, because `@repo/ui` imports no router.

- **A row** is one `{ to, label, icon, count?, shortcut?, quickAction? }` in a group's `items`. A module adds it with a row of the `<app>.nav` table (`area`, `group`, `entry` and the icon `import`), which the CLI writes into `apps/<app>/src/components/nav.generated.ts`. The row's `group` must be one label of the app's `NAV_GROUPS` list in `nav.ts`: another label fails `pnpm typecheck`, and `withRows` throws when the nav loads. When the area has no group with that label yet, `withRows` adds it, sorts the groups in `NAV_GROUPS` order, and moves the Settings row to the end of the last group. Removing a group's last row removes the group too. A row of your own goes in `nav.ts`, never in the generated file.
- **`shortcut`** is the row's key sequence, the same string as its "Go to …" command's `shortcut` (`"G U"`). The sidebar matches a hint to a row by that string, so a row whose `shortcut` differs from its command's gets no hint, and the command shows in the "Also" panel instead. See [Key hints in the sidebar](#key-hints-in-the-sidebar).
- **`quickAction`** puts the row on the dashboard's quick action list: `true` shows the row's label, and a string shows that text in its place, such as "Find a user" for the Users row. See [The dashboard](#the-dashboard).
- **A group** is one `{ label, items }` in an area's `groups`. Its label comes from the app's fixed `NAV_GROUPS` list, so modules cannot grow a catch-all group. `saasaloy-admin` and `saasaloy-app` list each app's groups.
- **An area** is one entry in `NAV_AREAS`. The header's page path starts with its label.

Keep the `as const`: it holds every `to` at a literal type the router checks, so a row for a missing route fails `pnpm typecheck`. `saasaloy-admin` has the full nav and live-count recipe.

A configuration page does not take a nav row. It takes a settings row; see [Settings pages](#settings-pages).

## Settings pages

Each app keeps its settings pages in `src/components/settings.ts` as `SETTINGS`, and the sidebar shows one Settings row for all of them. A module adds a page with a row of the `<app>.settings` table (`admin.settings` or `app.settings`). The table has the `nav` shape: `area` is `"/"`, `group` is the section heading (every shipped row uses `"General"`), `order` sorts the rows, and the icon comes as `import`. The CLI writes the rows into `src/components/settings.generated.ts`, and `SETTINGS` spreads that file between the app's own first and last rows.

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

- **A row** is `{ to, label, icon, group, shortcut?, quickAction? }`. `shortcut` and `quickAction` work as on a nav row: the row becomes a "Go to <label>" command with that key, and `quickAction` puts it on the dashboard.
- **A settings page keeps its own route path.** `/flags` stays `/flags`, never `/settings/flags`, so a module that moves a page into Settings moves no route file. `settings.ts` checks every `to` against the route tree, so a row for a missing route fails `pnpm typecheck`.
- **A settings page has no sidebar row.** The sidebar's Settings row is active on every settings page. Do not add a nav row for the same `to`.
- **`settingsFor(pathname)`** returns the row that owns a path: the row's own path and every path under it. `AppShell` calls it and, when a row matches, wraps the page in `SettingsLayout`, and passes `root={{ label: "Settings" }}` and `trail={[{ label: row.label }]}` to `ShellLayout`, so the page path reads "Settings / <page>". The page itself imports nothing of the frame.
- **`/settings`** has no page of its own. `src/routes/settings.tsx` redirects to `FIRST_SETTINGS_PATH`, the first row.

`SettingsLayout` (`containers/shell/settings-layout`) takes `items` (`{ to, label, icon, section }[]`), `current` (the `to` of the page on screen), `link`, `onSelect` (the router's navigate), an optional `title` ("Settings" by default) and `children`. From `md` up it draws the rows as a column beside the page. Below `md` the rows become a `Select` above the page. The section headings show only when the rows name two or more sections.

## The dashboard

`Dashboard` (`blocks/shell/dashboard`) is the first screen of an app. Both apps render it from `routes/index.tsx`. It shows four parts:

- **A greeting**, centred: "Good morning" before 12:00, "Good afternoon" before 18:00, "Good evening" after, from the local hour, plus the first word of the session name. A blank name gives a greeting with no name. The rule is `greeting` in `lib/shell/greeting.ts`.
- **A search box** that opens the palette, with the palette's keycaps.
- **Chips** under "Needs attention": one chip for each live count above 0 whose `NAV_COUNTS` entry carries a `chip`. The chip reads `<count> <text>` and links to the entry's `to`.
- **Quick actions**: the nav rows, settings rows and (in admin) action rows marked `quickAction`, plus the commands marked `quickAction`, each with its key sequence.

It takes `name`, `countSources` (the app's `NAV_COUNTS`), `counts` (the live counts keyed by `to`, from the same `["nav-count", to]` queries the sidebar runs), `actions` (`quickActionRows(QUICK_ACTION_SOURCES)`), `order` (`QUICK_ACTION_ORDER`) and `link`. Each app keeps the two lists in `src/components/quick-actions.ts`.

**A chip** comes from an optional `chip: { one, other }` field on a `<app>.navCounts` entry:

```json
{
  "table": "admin.navCounts",
  "entry": {
    "to": "/shop/orders",
    "path": "/admin/shop/orders/awaiting-call-count",
    "chip": { "one": "order awaiting a call", "other": "orders awaiting a call" }
  }
}
```

`chipText(count, chip, locale)` picks the form with `Intl.PluralRules` in `config.app.locale`, and every form other than `one` takes `other`. A zero count, a count still loading and a count whose last fetch failed show no chip. A count with no `chip` shows its sidebar badge and no chip.

**A quick action** comes from `quickAction?: true | string` on a nav row, a settings row, an admin action row or a command. `true` shows the row's label or the command's title, and a string shows that text. `QUICK_ACTION_ORDER` lists the keys in the order the list shows them: a row's `to` or a command's `id`. A key whose module is not installed is skipped, and an action the list does not name goes after the rest. The tool repo's `commands.test.ts` fails when a descriptor marks a quick action that the list does not name.

**Without `command`** the search box and the keycaps hide, and commands add no quick actions. The greeting, the chips and the row quick actions still render, because they read only the app's own data. The block detects `command` through `useShortcutHints() === null`.

## Record search

The palette can list records, such as a user or an order, above the commands. The contract lives in `lib/shell/record-search.ts`, and the `command` module's palette reads it. The shell itself does no search.

- **`RecordSearchContext`** holds a `RecordSearch`: `sources` (`{ id, label, path }[]`), `request(path, signal)` (one GET with the app's api origin, cookie and headers), `open(to)` (the router's navigate) and an optional `iconFor(to)`. Each app's `AppShell` provides it around `ShellLayout`. With no provider, or no source, the palette searches commands only.
- **A source** is a row of the `<app>.searchSources` table (`admin.searchSources` or `app.searchSources`, `objects` shape). The CLI writes it into `src/components/search-sources.generated.ts`, and `SEARCH_SOURCES` in `src/components/search-sources.ts` spreads that file. A source of your own goes after the spread.

```json
{
  "table": "admin.searchSources",
  "entry": { "id": "orders", "label": "Orders", "path": "/admin/shop/orders/search" }
}
```

**The endpoint contract.** `path` is an api path that answers `GET <path>?q=<text>&limit=<n>` behind the app's session with `{ results: [{ id, title, subtitle?, to }] }`. `to` is the app path that opens the record, and it must start with one `/`; the palette drops a source whose answer holds another `to`. Every endpoint keeps these rules:

- It sits behind its own module's existing gate. In admin that is the admin session gate of the router it joins. An app source filters to the session user.
- It escapes `%` and `_` before the `ILIKE`, so a query of `%` matches only a literal `%`. Admin's `containsPattern` in `packages/db/src/repositories/record-search.ts` is the shared escape.
- It answers 400 to a missing or blank `q`, a `q` over 100 characters after trimming, or a `limit` outside 1 to 10. The default limit is 5. The shared zod schema is `searchQuery` in admin's `apps/api/src/lib/record-search.ts`.
- It runs one bounded query through its module's repository and writes nothing, so it records no audit action.

**Failure isolation.** A source that answers a status other than 2xx, fails on the network, or sends a body of the wrong shape drops out of the list on its own and shows no error. The other sources still show. The `saasaloy-command` skill has the palette's timing rules.

## The primitive set and the page blocks

This module writes the whole UI kit of the signed-in apps into `packages/ui/src/`, and their code uses nothing else:

- **`components/shell/`** holds the primitives: 41 components adapted from coss ui on Base UI, plus `StatusPill`, the date pickers, `OverflowTooltip` and `PasswordInput` (see [Dates, overflow and passwords](#dates-overflow-and-passwords)). Alert, alert dialog, autocomplete, avatar, badge, breadcrumb, button, card, checkbox, collapsible, combobox, command, dialog, empty, field, fieldset, form, group, input, input group, kbd, label, menu, meter, popover, radio group, scroll area, select, separator, sheet, sidebar, skeleton, spinner, switch, table, tabs, textarea, toggle, toggle group and tooltip. There is no shell toast: a toast is the base template's Sonner `Toaster`, raised through `notify` (see below). The names are coss's: `*Popup` and `*Panel` for the parts shadcn calls `*Content`, `Menu*` for the dropdown menu, and a `render` prop instead of `asChild`. A few shadcn aliases (`DialogContent`, `DropdownMenu*`, `TabsTrigger`) are exported too. `NOTICE.md` in the folder carries the MIT notice the copy needs; keep it there.
- **`blocks/shell/`** holds the page blocks below, plus `AttentionMenu`, `BrandMark`, `ThemeMenuItem` and `ErrorState`. `ThemeMenuItem` (in `theme-toggle.tsx`) and `ErrorState` are the shell twins of the base blocks; the theme control is a row in the sidebar's account menu, not a header button.
- **`containers/shell/`** holds `ShellLayout`, `ShellSidebar`, `PageFrame`, `PageLayout` and `PageBody`.
- **`lib/shell/`** holds the helpers the primitives and blocks use, and **`assets/shell/`** holds the brand mark pair.

A lint rule in `oxlint.config.mjs` fails any import of a base `@repo/ui/components/*`, `@repo/ui/blocks/error-state` or `@repo/ui/blocks/theme-toggle` under `apps/admin/**`, `apps/app/**` and the `shell/` folders of `@repo/ui`. Both sets have a `button`, and without the rule an editor's autocomplete picks the wrong one with no error.

The copy is frozen. Nothing syncs from coss: a fix or a new component is a hand edit in `components/shell/`, from coss's MIT registry folder only and never from its AGPL `packages/ui`.

The page blocks take plain props and callbacks. None imports `@repo/api`, `hono/client`, an app's `lib/api` or `import.meta.env`.

| Block | Import | Props | Notes |
|---|---|---|---|
| `PageHeader` | `blocks/shell/page-header` | `title`, `count?`, `total?`, `countLabel?`, `badges?`, `description?`, `status?`, `updated?`, `actions?` | The page's only `h1`. See [The page header](#the-page-header). |
| `PageBody` | `containers/shell/page-body` | `children`, `aside?` | The padded, scrolling body under the header, for cards, forms and editors. With `aside`, the body is two columns at `lg` and up (the main column and a `20rem` aside, `gap-6`), the aside sticks to the top, and below `lg` it stacks under the main column. Without it the body is one column. A list page that hands its height to `DataTable` does not need it. |
| `PageLayout` | `containers/shell/page-layout` | `children`, `detail?`, `detailLabel?`, `onDetailClose?` | Puts a list beside its detail. `detail` docks as a column at `md` and up and opens as a bottom sheet below it; the same node either way. Passing `undefined` closes both. The docked panel fades and slides in and out, and the slide drops under reduced motion; the leaving panel stays mounted and `inert` until its transition ends. Pass `onDetailClose`: below `md` it runs when the sheet is dismissed, and at `md` and up when a click lands on the list column outside a row and outside a control. A click in a menu, a dialog or a toast does not run it. `DataTable` marks its clickable rows with `data-detail-trigger`; put the same attribute on any other non-button element that opens the panel, so its click switches the panel without a close first. |
| `DataTable` | `blocks/shell/data-table` | `columns`, `rows`, `rowId`, `caption`, `onRowClick?`, `selectedId?`, `onDismiss?`, `emptyState?`, `groupBy?`, `initialSort?` | See below. |
| `DetailPanel` | `blocks/shell/detail-panel` | `title`, `onClose`, `description?`, `media?`, `status?`, `banner?`, `attributes?`, `groups?`, `tabs?`, `actions?`, `footer?`, `onOpenInNew?` | A header with the record's avatar, name and second line, optional tabs, then the attributes, collapsible groups and the record's actions. `status` renders after the title in the header, for one `StatusPill` or two; when the header shows the status, drop the status attribute row. `banner` renders under the header and above the tabs and does not scroll; pass an `Alert` from `components/shell/alert`. `footer` is pinned under the scrolling body behind a hairline, for the record's main decision such as Confirm and Reject. `actions` stays inside the scrolling body, for in-body controls such as a role select. A panel with none of the three renders as before. It draws no border; `PageLayout` supplies the edge. |
| `FilterChips` | `blocks/shell/filter-chips` | `chips`, `selectedId`, `onSelect`, `label` | Each chip is a real `button` with `aria-pressed`. Filtering is the route's. |
| `AttributeList` | `blocks/shell/attribute-list` | `items` | A `dl` of label and value. An empty value renders as an em dash. |
| `EmptyState` | `blocks/shell/empty-state` | `title`, `description?`, `icon?`, `action?` | The filler for `DataTable`'s `emptyState`. Write different words for an empty list and a list filtered down to nothing. |
| `ErrorState` | `blocks/shell/error-state` | `code`, `title?`, `description?`, `detail?`, `primaryAction?`, `secondaryAction?` | The error screen, with the words from `content/errors.ts`. |
| `StatusPill` | `components/shell/status-pill` | `label`, `tone?`, `icon?` | Five tones: `neutral` (the default), `open` (the solid fill of a live state), `ok` (settled, such as paid or verified), `warn` (waiting on someone, such as pending or open) and `bad` (a failure, such as site closed). Use it for a value that is a state; a tag such as a plan name, a flag type or a count stays a `Badge`. The route maps a value onto a tone. |

`DataTable` is the only file that imports `@tanstack/react-table`, and that is the point: a caller describes its screen with `columns` and `rows` and never sees a `ColumnDef` or a sorting state. A column is:

```tsx
{ id, header, value, cell?, sortable?, align?, card?, grow?, pin? }
```

`value(row)` is both the sort key and the cell content when `cell` is absent, so the two cannot fall out of step. `cell(row)` renders anything richer. `rowId(row)` keys the rows, matches `selectedId`, and is what `onRowClick` should store, because an index breaks the moment a sort reorders the table. Sorting is client side and two-state, and the active header is the one place `--accent-sort` appears. Empty cells render `—`, a boolean renders `Yes`/`No`, and a `Date` renders through `toLocaleDateString()`.

Three opt-ins shape a wide table, and each works in the card view too:

- **`grow: true`** on one column gives it the width the others leave, and its content truncates there, so a long title cannot push the other columns off the panel. Render its text with `truncate` or `OverflowTooltip`.
- **`pin: "end"`** on the last column keeps it at the right edge while the table scrolls sideways, for the row's actions.
- **`groupBy: { key, header }`** draws the sorted rows under group header rows. `key(row)` names the group, and the groups keep the order of their first row. `header(key, rows)` returns the header line. Below `md` each group is one list item with its header and its own cards. The rule is `groupRows` in `lib/shell/group-rows.ts`.

`initialSort: { id, desc? }` sets the sort the table opens with, before anyone presses a header.

Below `md` the same rows render as a `<ul>` of cards, so a list has no sideways scroll at 360 px. The table and the card list never mount together: `DataTable` reads the width through `useMediaQuery("md")` from `lib/shell/use-media-query`, the same call `PageLayout` makes. A card is a title row over a `<dl>` of label and value lines, each label the column's `header`. The column's `card` hint picks its place: `title` heads the card, `trailing` sits at the right of the title row (an amount, a status, a role), `line` is a label and value line, and `hidden` leaves the column out. With no column hinted `title`, the first column is the title, and every other unhinted column is a line, so a page with no hints still gets usable cards. The cards keep the order the table's sort state gives and show no sort control. With `onRowClick`, each card is one `<button>` with `aria-current` on the selected one and the table's focus ring; the selected card takes the same accent fill as the selected row. The empty state and the caption carry over. The slot rule is `cardSlots(columns)` in `blocks/shell/data-table-cards.ts`, JSX-free so `pnpm test:modules` covers it in this repo. Set `card: "trailing"` on the one column a reader scans for, and `card: "hidden"` on a column that only makes sense beside the others in a table.

## The page header

`PageHeader` is a `header` with the page's only `h1`, padded with `--page-gutter`.

- **The count.** `count` renders beside the title in tabular figures and stays out of the heading text; `0` renders, `undefined` does not. With `total` set and `count` below it, the header reads "3 of 6". Pass `countLabel={(count, total) => ...}` to say it in other words, such as "3 of 6 orders" or another language.
- **`badges`** sit after the title and outside the heading, for a copy button or a `StatusPill`.
- **The status line.** `status` is the second line, which the page builds, usually links to the queues that follow from the page's state. It replaces `description` when both are set. A page with neither keeps no second line. The line wraps, so a long link is never cut.
- **`updated`, not a Refresh button.** Pass `updated={{ at: query.dataUpdatedAt, refreshing: query.isFetching, onRefresh: () => query.refetch(), words }}`. The header ends the status line with "Updated 12s ago" as a button that refetches, and redraws it every 5 seconds. `at: 0` shows nothing. When a refetch fails, pass its message as `error` (`query.isRefetchError ? query.error.message : null`): the header shows it beside the button with `role="alert"`, and the page keeps its last data. `words` holds `justNow`, `seconds`, `minutes`, `hours` (with `{n}` where the number goes), `refreshing` and `refresh`, from the app's content. Do not add a separate Refresh button to `actions`.
- **`actions`** hold the page-level buttons, such as New. The title block has a 12rem basis and the actions row wraps, so on a phone the actions move under the title and the `h1` stays visible.

## The attention menu

`AttentionMenu` (`blocks/shell/attention-menu`) is the "Needs attention" bell for the header's `attention` slot. A badge shows the total, and the menu lists each queue with work in it as a link. It takes `rows`, `total`, `link`, `title` and `emptyText`; the app fetches the counts. Build `rows` and `total` with `attentionRows(sources, counts)` from `lib/shell/attention`: `sources` is a `{ to, label }[]` in menu order, and `counts` is keyed by `to`. A queue with a count of zero, or an unknown count, is left out. The admin builds its sources from `NAV_COUNTS`, with each label from its nav row, so a module that adds a nav count gets a menu row with no second patch:

```tsx
const attention = attentionRows(ATTENTION_SOURCES, counts);

<ShellLayout
  attention={
    <AttentionMenu
      rows={attention.rows}
      total={attention.total}
      link={ShellNavLink}
      title="Needs attention"
      emptyText="Nothing waits for you."
    />
  }
/>
```

## Dates, overflow and passwords

- **`DatePicker`, `DateRangePicker` and `DateTimePicker`** (`components/shell/date-picker`) take and return the strings a native field holds: `YYYY-MM-DD`, `YYYY-MM-DDTHH:mm`, and `""` for empty. A page swaps a native date field for one and its URL params and payloads keep their shape. Each is a text field with a calendar button; a person types a day or picks one, and typed text applies on Enter or blur. Each takes `min?`, `max?`, `required?`, `disabled?`, `size?`, `aria-invalid?`, `calendarLabel?` and `weekStartsOn?`. `DateRangePicker` adds `quickChoices` (Today, Last 7 days, Last 30 days, This month) and `clearable`. The fields show and read days in `config.app.locale`, and the calendar starts the week on that locale's first weekday; `weekStartsOn` (0 is Sunday) overrides it. `Calendar` (`components/shell/calendar`) is the grid alone. The logic is in the base `lib/calendar.ts`, `lib/date-picker.ts` and `lib/date-field.ts`, and the words in `content/date-picker.ts`.
- **`OverflowTooltip`** (`components/shell/overflow-tooltip`) renders one line that truncates with an ellipsis, and shows the whole text in a tooltip only while the ellipsis shows. Use it in a `grow` column or a long heading.
- **`PasswordInput`** (`components/shell/password-input`) is an input with a show and hide button. It takes the `Input` props plus `showLabel` and `hideLabel`, the button's names, from the app's content. It is the shell twin of the base `PasswordField`.

## The brand mark

`BrandMark` renders `assets/shell/brand-mark-light.svg` on the light theme and `brand-mark-dark.svg` on the dark one, as two `<img>` that the `dark:` classes switch. `variant="icon"` (the default) is the square mark alone, with the product name as its `alt`. `variant="full"` adds `config.app.name` as text beside the mark. Pass `decorative` when the caller already shows the name as text beside the mark, as the sidebar and the sign-in card do, so a screen reader reads the name once. The sidebar, the mobile header, the sign-in card and the admin's access-denied screen render it. The admin and app builds also use the light file as the favicon, and take the tab title from `config.app.name`.

To use your own mark, replace the two SVG files and keep their names and their square shape; the icon box is `size-7`. Each file carries real colours: the light file must read on a light background and the dark file on a dark one. For a wordmark that already holds the name, add a `brand-wordmark-light.svg` and `brand-wordmark-dark.svg` pair beside them and render the pair in the `full` branch of `blocks/shell/brand-mark.tsx` in place of the icon and the text, with `alt={siteName}`.

## Build a page

Inside a page, build every control from the primitive set: `Field` with `FieldLabel` and `Input`, `Select` or `Checkbox` in a form, with a `placeholder` on every text field that shows an example value (`you@example.com`, never the label); `Switch` for an on/off setting; `Dialog` for a create flow; `AlertDialog` before a revoke, a delete or a cancel; and `notify.success(title, { description })` or `notify.error(title, { description })` from `@repo/ui/lib/notify` for the result of every mutation (`notify.info` and `notify.warning` exist too). Never import `sonner` in a page: only `components/sonner.tsx` and `lib/notify.ts` may, and a Saasaloy script test fails on any other import. Each app mounts the `Toaster` once in its `__root.tsx`. An error toast stays 8 seconds, has a close button and shows a red line along its bottom edge that empties as the time runs out; the others stay 4 seconds. Pass `duration` in milliseconds to change either.

## Declare a screen's commands

A screen declares what it can do with `useCommands` from `@repo/ui/lib/shell/commands`. The shell holds the contract and no engine. The `command` module mounts the provider that turns each declared command into a palette row, a key binding and a line in the `?` shortcut sheet. With no provider mounted, `useCommands` does nothing, so a screen declares its commands whether or not `command` is installed and needs no dependency on it.

```tsx
import { useCommands } from "@repo/ui/lib/shell/commands";

useCommands(
  [
    {
      id: "admin.show-admins",
      title: "Show admins",
      group: "page",
      keywords: ["role", "filter"],
      run: () => {
        setRoleFilter("admin");
      },
    },
  ],
  { scope: "route", label: "Users" }
);
```

A command is `{ id, title, group, keywords?, icon?, shortcut?, when?, active?, quickAction?, run(ctx) }`:

- `id` is `<module>.<verb>`, for example `admin.go-to-users`. It is unique across the app.
- `group` is `page`, `navigation`, `actions` or `preferences`. The palette shows the page group first, under the registration's `label`.
- `shortcut` is a logical key, so it follows the typed character on every layout: `Mod+K` (Cmd on macOS, Ctrl elsewhere), `?`, `J`, `Enter`, `Escape`, or a sequence written with spaces, such as `G U`. A key exists only on a command, so the palette and the sheet can never miss one.
- `when` hides the command and disables its key while it returns `false`. `run` receives `{ source: "palette" | "shortcut" }`.
- `active` marks the current choice of a set, such as the theme in use. The palette reads it when it renders and shows "Current" in place of the keycap.
- `quickAction` puts the command on the dashboard's quick actions while it is available: `true` shows its title, and a string shows that text, such as "Show all shortcuts". See [The dashboard](#the-dashboard).

`useCommands` registers in an effect and unregisters when the component unmounts. A new `run` or `when` closure on each render does not register again; the registered command calls the latest one. A change to an id, a title, a group, a shortcut, the keywords or the scope does register again, under the same registration id, and the provider replaces the entry in its place. `icon` is read at registration time, so pass a module-level icon component.

The `scope` says how long a registration lives and which keys may overlap:

| Scope | What it holds | Lives while |
|---|---|---|
| `global` | the app's own commands: navigation, theme, sign out, the sidebar | the shell is mounted |
| `route` | the current page's commands, listed first in the palette under `label` | the page is mounted |
| `data-table` | the table keys `DataTable` declares | a `DataTable` is mounted |

The shell declares two sets itself. `SidebarProvider` declares `shell.toggle-sidebar` on `Mod+B` in `global`; it keeps its raw Cmd/Ctrl+B listener only while `useCommandProvider()` is `false`, so the key works with or without `command` and never toggles twice. `DataTable` declares `J` (next row), `K` (previous row), `Enter` (open the highlighted row, the same call a row click makes) and `Escape` (drop the highlight) in `data-table`. The highlight takes the rows' hover tone, so it never reads as the selection. The route owns the selection: pass `onDismiss` and Escape also calls it while a row is selected, so the page closes its detail panel (`routes/users.tsx` in admin does). With no `onDismiss`, Escape only drops the highlight. The four keys stand down while a button, a link, a field or an ARIA widget outside the table has the focus, so Enter on a filter chip presses the chip; a focus move to such a control also drops the highlight. The rule is `tableKeysLive` in `blocks/shell/data-table-highlight.ts`. A screen mounts one `DataTable` at a time: every table declares the same four command ids, and `command` throws on a repeated id in development. Tabs that unmount the inactive panel, as `TabsPanel` does by default, keep that rule. The ids and keys live in `lib/shell/shell-keys.ts`; change a key there, not in `sidebar.tsx` or `data-table.tsx`.

### Key hints in the sidebar

The sidebar reads key data through `useShortcutHints()` from `@repo/ui/lib/shell/commands`. The `command` module's provider fills `ShortcutHintsContext`; with no provider mounted the hook returns `null`, and the sidebar draws no keys and no menu item, exactly as before. The shell never imports `lib/command/*`. The context holds `keycaps(shortcut)`, `pending`, `sheetKeycaps`, `openShortcuts`, `paletteKeycaps`, `openPalette` and `quickActions` (the available commands marked `quickAction`); the dashboard reads the last three.

With `command` mounted:

- A row with a `shortcut` shows its label and keycaps in a tooltip, in the open sidebar and the icon strip. The tooltip stays hidden below `md`. A row with no `shortcut` keeps the label-only tooltip of the icon strip.
- While a sequence waits for its next key (the person pressed `G` and paused for 300 ms), each row it reaches shows that key in place of its count. In the icon strip the key sits on the icon's corner.
- A command the sequence reaches that has no row, such as a "Go to New order" with no nav entry, is listed in an "Also" panel beside the sidebar footer, over the page.
- The next keys and the panel show at desktop only. Below `md` the sidebar is a sheet, and the panel would sit outside its edge.
- The account menu gets a "Keyboard shortcuts" item, between Theme and Sign out, that shows the sheet key and opens the shortcut sheet.

`sidebarHints(rowShortcuts, pending)` in `lib/shell/shortcut-hints.ts` splits the pending hints between the rows and the panel. It is JSX-free, so `pnpm test:modules` covers it in this repo. The `saasaloy-command` skill says when a sequence counts as pending and when the hints close.

Before you bind a key, read the reserved key table in the `saasaloy-command` skill. `C`, `E`, `Mod+Backspace`, `/` and `G` then a letter carry one meaning each across every app. Use a reserved key only for its meaning, or pick an unreserved key. Two bindings that clash in overlapping scopes throw in dev.

## Shell extensions

A module adds itself to every shell app through `defineShellExtensions` from `@repo/ui/lib/shell/extensions`, not by editing the shell. Each app holds its list in `src/components/shell-extensions.ts` and passes it to `ShellLayout` as `extensions`:

```ts
export const shellExtensions = defineShellExtensions({ extensions: [...appShellExtensions] });
```

An extension is `{ id, Provider, header? }`. `Provider` wraps the whole layout, the first entry outermost. `header` renders at the right of the header, after the page path. A module ships a factory such as `commandExtension()`, and the app's descriptor adds a bare call to it as a row of the `<app>.shellExtensions` table, gated on the module being installed. The CLI writes the row into `shell-extensions.generated.ts`, and an extension of your own goes after the spread in `shell-extensions.ts`. Two entries with one `id` throw at load. With an empty list, `ShellLayout` renders exactly what it rendered before the prop existed.

## Tokens and motion

`shell.css` declares and maps every token the shell reads beyond the shadcn set a theme file defines:

- `--success`, `--warning` and `--info`, each with a `-foreground` text tone, and `--destructive-foreground`. A pair is a fill tone and the darker text on an 8 % tint of it, never a contrast colour for a solid fill.
- `--status-ok`, `--status-warn`, `--status-bad` and `--status-open`, each with a `-foreground`: `StatusPill`'s tones. The first three copy the pairs by default. They are names of their own so a theme preset, which sets `--destructive` with another meaning, never repaints a status.
- `--accent-sort`: `DataTable`'s active sort header, one indicator at a time.
- `auth-pattern`: the canvas behind the signed-out screens, small plus marks on a 40 px grid that fade out toward the viewport edges. `apps/admin/src/routes/login.tsx` and the signed-out branch of `apps/app/src/routes/__root.tsx` put it on their `<main>`. The marks are a mask over a fill that derives from `--foreground`, so they follow the theme. Set `--auth-pattern-color` to change the fill, or to `transparent` to turn the pattern off. Put the class on the `<main>` of any new signed-out screen.
- `--animate-skeleton`, with its keyframes. The toast's look (the icon chip, the close button, the error countdown line) is in the base template's `toast.css`, which `admin.css` and `app.css` import after `shell.css`.

The defaults are the neutral values of the approved `app` mockup: Tailwind's emerald, amber and blue at the steps the base theme uses for its red, and neutral greys for `status-open` and `accent-sort`. They sit in `:where(:root)` and `:where(.dark)`, at zero specificity, so a theme file's values and an app's own `:root` and `.dark` blocks always win. `admin.css` replaces each one with its measured backoffice value.

Two rules follow:

- **Override a token in `:root` and in `.dark` together.** An override in `:root` alone also wins under `.dark`, because the default it beats has zero specificity.
- **A shell file reads only a token the base theme or `shell.css` defines.** `scripts/shell-tokens.test.ts` in the Saasaloy repo checks it, so the shell renders in any app with no admin token file.

## Wire-up

After `saasaloy add shell`:

1. Run `pnpm install`, for `@tanstack/react-table`.
2. Import `shell.css` from each app stylesheet, after the theme, as [Use the shell in a new app](#use-the-shell-in-a-new-app) shows. `admin` and `app` ship that import already.
3. Run `pnpm typecheck` and `pnpm lint`.

## Upgrade a project that installed admin before shell

Before `shell`, the `admin` module wrote this kit under `@repo/ui/*/admin`. Move a project across in one pass:

1. Commit or stash your work, so the update's changes are the only change in the tree.
2. Update every installed module in one run: `saasaloy update`. The new `admin` depends on `shell`, so the run installs `shell`, removes each unchanged file under `components/admin/`, `blocks/admin/`, `containers/admin/` and `lib/admin/`, and writes the new imports into `admin` and every module with an admin screen (`teams`, `subscription`, `payment`, `feature-flags`, `multitenant`, `file-uploads`, `api-keys-organization`).
3. Work the update report. A shell file you edited under the old path stays there, no longer tracked, and the report lists it. Move your edit into the file at the new path and delete the old file. Resolve the conflict markers in each file the report lists, and delete every marker line. A replaced logo is the common case: the mark is now a light and dark pair, so make your old `packages/ui/src/assets/brand-mark.svg` into `assets/shell/brand-mark-light.svg` and `brand-mark-dark.svg` as the `shell/0002-brand-pair-and-new-blocks` update note says, then delete the old file.
4. Change the imports in your own files. The pattern skips `blocks/admin/feature-flags`, the one admin-only block, which the update already points at the right place:

   ```sh
   grep -rlE '@repo/ui/(components|blocks|containers|lib)/admin/' apps packages/ui/src \
     | xargs perl -pi -e 's#\@repo/ui/(components|blocks|containers|lib)/admin/(?!feature-flags)#\@repo/ui/$1/shell/#g'
   ```

5. Copy the new `oxlint.config.mjs` twin-primitive rule from the base template, or change its globs and its `!@repo/ui/components/admin/*` line to `shell` by hand.
6. Run `pnpm install`, then `pnpm check`. A project made before `pnpm check` runs `pnpm typecheck`, `pnpm lint`, `pnpm test` and `pnpm build` instead.

## Removal

`saasaloy remove shell` refuses while `admin` or `app` is installed, because both depend on it. Remove them first. Then the remove deletes every file this module wrote; an app stylesheet that still imports `shell.css` fails its build, so delete that import too.

## Failure modes

- **Every primitive renders unstyled, with no error.** The app stylesheet does not import `shell.css`, so Tailwind never scans `components/shell/`.
- **A status pill or an alert has no fill.** A token is missing: the stylesheet imports `shell.css` before its theme instead of after, or a shell file reads a token no file defines. Run the token check.
- **Dark mode shows a light status colour.** An app overrides that token in `:root` and not in `.dark`.
- **A button looks like the landing page's.** A base primitive slipped in. `pnpm lint` names the import.
- **The brand mark shows black on black in dark mode.** The dark file is a copy of the light one, or a one-colour mask file. Give `brand-mark-dark.svg` colours that read on a dark background.
- **A select shows the raw value, such as `standard`.** Pass `items` to `Select`.
- **`failed to resolve import @tanstack/react-table`** after an update. pnpm linked the package without its React peers; run `pnpm install --fix-lockfile` once.

## Conventions to honor

- **No auth, no router, no IO in the shell.** A container takes its data, links and callbacks as props.
- **Semantic tokens only.** A shell file names no app's token file and no value.
- **One primitive set.** Signed-in app code imports `@repo/ui/components/shell/*`, never a base primitive.
- **`@tanstack/react-table` is imported by `data-table.tsx` and by nothing else.**
- **A shortcut lives on a command.** Declare it through `useCommands`, never with a raw `keydown` listener. The sidebar's fallback listener is the one exception, and it stands down while a command provider is mounted.
- **The copy is frozen.** A fix is a hand edit, from coss's MIT registry folder only.

## Next

Run `saasaloy-app` to add the customer screens that render inside the shell, or `saasaloy-admin` for staff screens.
