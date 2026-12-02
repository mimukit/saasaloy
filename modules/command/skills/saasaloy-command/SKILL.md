---
name: saasaloy-command
description: Runbook for the command module, the Cmd/Ctrl+K command palette, the G-then-letter navigation keys, the ? shortcut sheet and the key registry behind them in the admin and app SPAs. Use when adding a command or a keyboard shortcut to a screen, marking a command as a dashboard quick action, picking a key, reading a binding conflict error, changing the palette or the sheet, debugging the palette's record search (search sources, the 200 ms wait, a source that drops out), or debugging a key that does not fire.
---

# command: the command palette and the keyboard shortcuts

`command` is a **feature module** (`saasaloy:feature`). It depends on `shell`, which `add` resolves and installs first. It takes neither providers nor drivers: it wraps no external service.

A project gets one keyboard model for every signed-in SPA on the shell. Cmd+K (Ctrl+K off macOS) opens a palette of every command the current screen and the app declare. `G` then a letter moves between screens, single keys act on the page, and `?` opens a sheet that lists every binding. A screen declares its commands once, through `useCommands` from the shell, and the palette row, the key binding and the sheet line all come from that one declaration.

## What it installs

| File | Lands at |
| --- | --- |
| `files/ui/lib/command/registry.ts` | `packages/ui/src/lib/command/registry.ts`: the pure rules. It merges the registrations, parses shortcuts, finds conflicts, and builds the palette groups, the sheet sections and the pending-sequence hints (`pendingShortcuts`) |
| `files/ui/lib/command/engine.ts` | `packages/ui/src/lib/command/engine.ts`: the only file that imports `@tanstack/react-hotkeys`. It also reports the sequences in progress (`usePendingSequences`) |
| `files/ui/lib/command/filter.ts` | `packages/ui/src/lib/command/filter.ts`: the palette filter on `@leeoniya/ufuzzy` |
| `files/ui/lib/command/record-search.ts` | `packages/ui/src/lib/command/record-search.ts`: the record search rules. It decides when the palette asks (`recordQuery`, `scheduleRecordSearch`), builds each request (`sourceUrl`), reads an answer (`parseResults`) and keeps a failed source to itself (`searchRecords`) |
| `files/ui/blocks/command/keycaps.tsx` | `packages/ui/src/blocks/command/keycaps.tsx`: a shortcut drawn as shell `Kbd` caps |
| `files/ui/blocks/command/command-palette.tsx` | `packages/ui/src/blocks/command/command-palette.tsx`: the palette |
| `files/ui/blocks/command/shortcut-help.tsx` | `packages/ui/src/blocks/command/shortcut-help.tsx`: the `?` sheet |
| `files/ui/containers/command/command-root.tsx` | `packages/ui/src/containers/command/command-root.tsx`: the provider, the two bindings that open the views, the key hints, the palette opener and the quick action commands it puts in the shell's `ShortcutHintsContext`, the record search effect, the header trigger, and `commandExtension()` |
| `files/e2e/specs/command-keyboard.spec.ts` | `packages/e2e/specs/command-keyboard.spec.ts`, only when `e2e` is installed: the keyboard flow in admin and app. See "The keyboard e2e flow" below |

It also adds two exact-pinned dependencies to `packages/ui/package.json`: `@tanstack/react-hotkeys` and `@leeoniya/ufuzzy`. Run `pnpm install` after `add`.

## Wire-up

You do nothing by hand. The `admin` and `app` descriptors each carry a row of their `<app>.shellExtensions` table gated on `command`, so `saasaloy add command` writes this call into `apps/admin/src/components/shell-extensions.generated.ts` and `apps/app/src/components/shell-extensions.generated.ts`, with the import above it:

```ts
import { commandExtension } from "@repo/ui/containers/command/command-root";

export const appShellExtensions = [commandExtension()];
```

`shell-extensions.ts` spreads that list into `extensions`. Install order does not matter. When `admin` or `app` lands after `command`, the render writes the row in that run, because it writes every entry whose `when` holds (ADR 0054). `ShellLayout` wraps the layout in the extension's provider and renders the header trigger at the right of the header, after the page path.

A new SPA on the shell gets the same model in two steps. Copy `src/components/shell-extensions.ts` from `admin`, pass the list to `ShellLayout` as `extensions`, and add `commandExtension()` to it. Then declare the app's own commands from a child of `ShellLayout`, as `AdminCommands` in `apps/admin/src/components/app-shell.tsx` does. A `useCommands` call in the component that renders `ShellLayout` runs above the provider and registers nothing.

## Add a command

Declare it where the state it acts on lives, with `useCommands` from `@repo/ui/lib/shell/commands`:

```tsx
import { useCommands } from "@repo/ui/lib/shell/commands";

useCommands(
  [
    {
      id: "admin.show-admins",
      title: "Show admins",
      group: "page",
      keywords: ["role", "filter"],
      when: () => roleFilter !== "admin",
      run: () => {
        setRoleFilter("admin");
      },
    },
  ],
  { scope: "route", label: "Users" }
);
```

The fields:

- `id` is `<module>.<verb>`: the module that declares it, a dot, then what it does in kebab case. `admin.go-to-users`, `admin.sign-out`, `shell.toggle-sidebar`, `command.open-palette`. The id is unique across the app. A repeated id is reported the way a conflict is: it throws in development, and in production it warns once and the first command keeps the id.
- `title` is the palette row and the sheet line. Start with a verb: "Go to Users", "Show admins", "Sign out".
- `group` is `page`, `navigation`, `actions` or `preferences`. The palette lists the groups in that order, and the page group takes the registration's `label` as its heading. Inside a group, the shell's commands come first, then this module's, then every other owner's in declaration order (`PALETTE_OWNER_ORDER` in `lib/command/registry.ts`, read from the id prefix).
- `keywords` are extra words the filter matches. The filter is fuzzy, so "usr" finds "Users" without a keyword.
- `icon` is a module-level lucide component, drawn at 16 px in the muted tone.
- `shortcut` is optional. Most commands are palette-only. See the key map below before you add one.
- `when` hides the row and makes the key pass through while it returns `false`. It is read when the palette opens and when the key is pressed, so it may close over fresh state.
- `active` marks the current choice of a set, such as the theme in use. The palette reads it when it renders and shows "Current" in place of the keycap.
- `quickAction` puts the command on the dashboard's quick actions while it is available: `true` shows its title, and a string shows that text. This module marks `command.show-shortcuts` as "Show all shortcuts". The order comes from the app's `QUICK_ACTION_ORDER`; see "The dashboard" in the `saasaloy-shell` skill.
- `run` receives `{ source: "palette" | "shortcut" }`. The palette closes before `run` is called.

A navigation command per nav row comes from `NAV_AREAS`: give the item a `shortcut` in `src/components/nav.ts` and `commands.ts` turns it into "Go to …" with that key. Never derive the letter from the label. Each settings row in `src/components/settings.ts` becomes a "Go to <label>" command too, with the id `<app>.go-to-settings-<slug>`, so `G M` still opens Members in admin. In admin, each row of the `admin.actions` table becomes a command in the row's `group` (a palette group, usually `actions`) that opens the row's `to`, such as ecommerce's "Add a product" on `C P`. The tool repo's `commands.test.ts` fails on two ids or two shortcuts across the shipped rows and every module's nav, settings and action rows.

## Scopes

The `scope` says how long a registration lives. The palette lists `global` and `route` commands. The `data-table` keys are bindings only, and the sheet lists them under Data table.

| Scope | What it holds | Lives while |
|---|---|---|
| `global` | the app's own commands: navigation, theme, sign out, the sidebar, and this module's two | the shell is mounted |
| `route` | the current page's commands, first in the palette under `label` | the page is mounted |
| `data-table` | `J`, `K`, `Enter` and `Escape` from `DataTable` | a `DataTable` is mounted |

Every mounted scope overlaps the others: a page's table, the page and the shell are on screen together. So a key may appear once among every registration that is mounted at the same time.

## Default key map

| Key | Command | Where |
|---|---|---|
| `Mod+K` | open and close the palette (`command.open-palette`) | everywhere, also inside a text field |
| `?` | open the shortcut sheet (`command.show-shortcuts`) | everywhere outside a text field; `?` typed into an empty palette search does the same |
| `Mod+B` | toggle the sidebar (`shell.toggle-sidebar`) | everywhere |
| `G` then a letter | go to a nav row or a settings row: `G O` Dashboard, `G U` Users and `G M` Members in admin, `G H` Home and `G S` Profile in app | outside a text field |
| `J` / `K` | next / previous table row | while a `DataTable` is mounted |
| `Enter` | open the highlighted row | while a row is highlighted |
| `Escape` | drop the row highlight, and close the detail panel when the page passes `onDismiss` to `DataTable` | while a row is highlighted or selected |

`Mod` is Cmd on macOS and Ctrl elsewhere, and the keycaps follow the platform: `⌘ K` on a Mac, `Ctrl K` on Windows and Linux. Every key is logical, so it follows the typed character: `?` works on every keyboard layout. A single key or a sequence never fires inside a text field. A chord that holds Mod, Ctrl or Alt does. While a dialog or an alert dialog is open, every binding is off, Mod+K included. While the palette or the sheet is open, only Mod+K and `?` act, to switch or close them. Sign out, the theme choices and the page filters are palette-only.

## Sequence hints

A sequence such as `G U` allows 2500 ms between its steps (`SEQUENCE_TIMEOUT_MS` in `engine.ts`), so a person has time to read the hints. The shell sidebar shows them; see "Key hints in the sidebar" in the `saasaloy-shell` skill.

- `usePendingSequences()` in `engine.ts` reads the engine's own state through `useHotkeyRegistrations()`: every sequence binding with `matchedStepCount > 0`, by its binding id. There is no second key listener.
- The provider waits 300 ms (`HINT_DELAY_MS` in `command-root.tsx`) with the same set in progress before it publishes the hints, so a person who types `G U` without stopping sees none.
- `pendingShortcuts(bound, ids, platform)` in `registry.ts` turns the ids into `{ shortcut, title, rest }`, where `rest` holds the keycaps still to press. It is pure and tested in `registry.test.ts`.
- The hints close when the sequence completes, on a key that matches no next step (Escape included), at the timeout, on a pointer press anywhere, and when the window loses focus. The last two call `resetSequenceProgress()`, so the next letter typed does not jump to a screen. The click itself still lands.

A nav row's `shortcut` must equal its command's `shortcut`, or its hint lands in the "Also" panel rather than on the row. The admin and app `commands.ts` files derive both from the same `NAV_AREAS` field, so they match by construction.

**This version needs the matching `shell`.** `command-root.tsx` imports `ShortcutHintsContext` from the shell's `lib/shell/commands.ts`, so `command` updated alone against an older `shell` fails `pnpm typecheck`. Run `saasaloy update` with no module name, which moves every installed module together. The update note `command/0001-shortcut-hints-need-shell` says the same.

## Reserved keys

These keys carry one meaning in every app. Use a reserved key only for that meaning, or pick a key that is not in this table.

| Key | Meaning |
|---|---|
| `C` | create a record of the page's kind, usually by opening the create dialog |
| `E` | edit the selected record |
| `Mod+Backspace` | delete the selected record, always behind the shell `AlertDialog` confirm |
| `/` | focus the page's filter or search field |
| `G` then a letter | go to a screen; the letter is set on the `NAV_AREAS` row |

`J`, `K`, `Enter` and `Escape` belong to the data table while one is mounted, so a page with a table cannot bind them. They act only while no control outside the table holds the focus.

## Conflicts

Two bindings conflict when they are the same chord or sequence, or when one is a prefix of the other (`G` against `G U`), in overlapping scopes. `Ctrl` counts as `Mod` in this check, because Mod is Control on Windows and Linux, so `Ctrl+B` conflicts with `Mod+B`. A command whose `when` is false still owns its key. In development a conflict throws, and the error names both command ids, the first of which keeps the key. In production it warns once in the console, the first-declared binding keeps the key, and the second command stays in the palette with no key.

In your project the development-mode throw is the check: open the app with `pnpm dev` after you add a key, and a conflict stops the page with both command ids. The saasaloy repo guards the shipped defaults with its own tests, which run the app's commands, this module's two keys, `Mod+B` and the four table keys through `findConflicts`; those tests stay in the saasaloy repo and never reach a project.

## The palette and the sheet

The palette follows the approved mockup in plan 0084, Phase 1: 576 px wide, 12vh from the top (8 px below 640 px), a 48 px search row, a list capped at `min(480px, 60vh)`, 34 px rows and a 40 px footer of key hints. Matched letters are semibold and underlined. Keycaps inside both popups take a 1 px `input` hairline with no fill. The sheet groups the bindings under General, one heading per page that binds keys, Navigation, and Data table, in two columns from 640 px.

The trigger sits in the header: a 256 px field with the palette's keycaps from 640 px up, and a 32 px search icon button below. It reads "Search records or commands…" when the app has a search source, and then widens to 320 px from 1024 px up. Each width fits its full label beside the "Ctrl K" keycaps; a narrower header truncates the label. With no source it reads "Search commands…". The palette input's accessible name follows the same rule.

## Record search

The palette lists records above the commands when the app provides `RecordSearchContext` with one or more sources. The contract, the `<app>.searchSources` table and the endpoint rules are in "Record search" in the `saasaloy-shell` skill. The palette's side:

- It asks only for a query of 2 to 100 characters after trimming (`RECORD_SEARCH_MIN_LENGTH`, `RECORD_SEARCH_MAX_LENGTH`). A longer query sends nothing, because every endpoint answers 400 to it.
- It waits 200 ms after the last key (`RECORD_SEARCH_DELAY_MS`), then asks every source at once with `GET <path>?q=<query>&limit=5` (`RECORD_SEARCH_LIMIT`) through the context's `request`. A new key aborts the requests in flight.
- Each source's results show under the source's label, in the order of the sources, above the command groups. A row shows the title, the subtitle and the icon `iconFor(to)` picks. Enter or a click calls `open(to)`.
- The record groups show only while they answer the query now in the box. While a newer query waits, they hide, so Enter never opens a record of an older query.
- A source that answers a status other than 2xx, fails on the network, or sends a body of the wrong shape (a `to` that does not start with one `/` included) drops out with no error. The other groups still show.
- When every source answered 2xx with no result, one muted line reads "No records match “<query>”." above the commands. If any source failed, the line stays hidden.

The rules are pure and live in `lib/command/record-search.ts`, which `record-search.test.ts` covers in the tool repo. `command-root.tsx` only runs them in an effect.

**This version needs the matching `shell`.** `command-root.tsx` imports `RecordSearchContext` from the shell's `lib/shell/record-search.ts`. Run `saasaloy update` with no module name. The update note `command/0003-record-search` says the same.

## The keyboard e2e flow

With `e2e` installed, `pnpm e2e` runs `command-keyboard.spec.ts` in each SPA the project has. It signs in once, then uses the keyboard only. It reads the nav rows from the sidebar at run time, so a row a module adds is covered with no change to the spec. It fails when a row cannot be reached through its "Go to" palette row, when a row's `G` sequence in the `?` sheet does not move to the row, when no row has a `G` sequence, or when a palette row with keycaps is missing from the sheet or has other keys there. In admin it also drives the users table with J, K, Enter and Escape, and types a seeded user's email into the palette, expects the user under "Users", and opens the user with Enter. A nav row with no `shortcut` is checked through the palette only. The Settings row is expected to land where a direct visit to `/settings` lands, because `/settings` redirects to the first settings page.

## Swapping the engine

`@tanstack/react-hotkeys` is pre-1.0, so `engine.ts` is the only file that imports it, and `pnpm deps:update` treats a `0.y` to `0.z` bump as a major you opt into. To move to another key library, rewrite `engine.ts` against the same `EngineBinding` shape and change the dependency patch in this module's descriptor. Nothing else changes.

## What `remove` leaves behind

`saasaloy remove command` deletes the files above and takes `commandExtension()` and its import back out of each app's `shell-extensions.ts`. It leaves the two dependencies in `packages/ui/package.json` with a warning; delete them by hand and run `pnpm install`. The commands each screen declares stay, and do nothing with no provider mounted. `Mod+B` falls back to the sidebar's own listener.

## Next

Run `saasaloy-app` to register commands for the customer screens.
