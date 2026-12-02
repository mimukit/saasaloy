---
title: The admin palette searches users, and modules can add search sources
---

This note needs `shell/0005-record-search` and `command/0003-record-search`. Apply them first.

## What update does

- A new table, `admin.searchSources`, written to `apps/admin/src/components/search-sources.generated.ts`. New seed file `src/components/search-sources.ts` holds the `SearchSource` type (`{ id, label, path }`) and `SEARCH_SOURCES`.
- `src/components/app-shell.tsx` provides `RecordSearchContext`: the sources, a `fetch` with the admin cookie and audience header, the navigation to a result, and the icon of the nav row that holds a result's path.
- `GET /admin/users/search?q=<text>&limit=<n>` answers `{ results: [{ id, title, subtitle, to }] }` for the users whose name or email holds `q`, behind the admin gate. `q` takes 1 to 100 characters after trimming; a missing, blank or longer `q`, or a `limit` over 10, answers 400. `%`, `_` and `\` in `q` match themselves.
- The row `{ id: "users", label: "Users", path: "/admin/users/search" }`. A result opens `/users?user=<id>`.
- `GET /admin/users/:id` answers `{ user }` in the shape of one `GET /admin/users` row, behind the admin gate, and 404 with the code `not_found` for an unknown id.
- `src/routes/users.tsx` reads the open panel from the `user` search param, so a link can open one user. A user outside the first 100 rows is read through `userQuery(id)` in `src/lib/users-query.ts`, so a search result opens any user.
- `src/components/commands.ts` gives a settings row's "Go to" command the id `admin.go-to-settings-<label>`, so a settings page named like a sidebar row no longer repeats an id. `goToId(label, source)` builds both forms.
- `src/routes/activity.tsx` writes the search text to the address only when the text changes. Before, leaving the Activity page by the palette, a key sequence or the Settings link sent you back to `/activity`.
- New files: `apps/api/src/lib/record-search.ts` (the shared query schema and result type) and `packages/db/src/repositories/record-search.ts` (`containsPattern` and `searchUsers`).

## What update merges

- `src/components/commands.ts` and `src/routes/activity.tsx`, if you edited them. Keep your edits and take the new id rule and the guard on the search effect.
- `src/components/app-shell.tsx` and `src/routes/users.tsx`, if you edited them. Keep your edits, add the context provider and read the panel from the search param.
- `apps/api/src/routes/admin-users.ts`, if you edited it. Keep your edits and add the search route and the by-id route after it.
- `src/lib/users-query.ts`, if you edited it. Keep your edits and add `userQuery`.

## What you do

Nothing.

## Verify

```sh
pnpm typecheck
pnpm test
```

Type a part of a user's email in the admin palette. The user shows under "Users", and Enter opens their panel.
