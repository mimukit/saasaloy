# QA Plan: Small defects left open on 2026-11-13

_Generated 2026-12-26 · against `445aa1860654f1cb266ed5b61c7b02f1ac4f5e5f` (clean) · covers seven items of issue #338_

## Summary

- Eight fixes, one commit each: the bell's first focus, the sitemap and robots.txt origin, three cms faults, the file list cursor, the admin query cache, and the empty card list.
- Two items stay open for the owner: the light first frame of the dark admin, and the cms Link button that opens `window.prompt`.

## Test cases at a glance

| ID | Case | Who |
| --- | --- | --- |
| M1 | The bell with a screen reader | human |

## Automated verification (by AI agent)

_The route tests, the builds and the browser checks ran in a generated project with `admin`, `app`, `cms`, `file-uploads`, `notification` and `storage-memory`, on its own ports and its own Postgres container._

```sh
pnpm gate
SCAFFOLD_DATABASE_SERVER=postgres://postgres:postgres@127.0.0.1:<free port>/postgres pnpm scaffold:check
SCAFFOLD_DATABASE_SERVER=postgres://postgres:postgres@127.0.0.1:<free port>/postgres pnpm scaffold:check --modules=cms,file-uploads,notification,admin,app,queue-memory,storage-memory --keep
```

- ✅ C1 · on the first open of the bell, with the rows held back 1.5 s, focus is on the popup. Once the rows show, Tab goes to "Mark all read" and then to the first row → headless Chromium. On the old code focus is on "View all notifications", and one Tab closes the menu
- ✅ C2 · a build with `PUBLIC_SITE_URL=https://shop.test` names that host in `robots.txt`, `sitemap.xml` and the canonical URL → `astro build`. The old files name `https://example.com`
- ✅ C2 · with a project's own `public/robots.txt` in place, Astro serves that file and warns that it skips the route → `astro build`
- ✅ C3 · the plan box and the result lines share one label, "left deleted" → `packages/cli/src/commands/apply-run.ts`, since `23eb842d`
- ✅ C4 · unpublish, a new slug and a new publish answer 301 from the old slug, and an entry that took the slug keeps it → `cms.test.ts`. The first case answers 404 on the old code
- ✅ C5 · a body that ends in a list or an image renders no `<p></p>`, and an empty paragraph the author typed stays → `renderer.test.ts`
- ✅ C6 · Save on an empty new post says "title: Enter a title." → `validators/cms.test.ts` and headless Chromium. The old code names the slug rule
- ✅ C7 · 25 files with one database timestamp all show across two pages, and `9e20.x` answers the first page → `files.test.ts`. The old code lists 20 of 25, and answers 500
- ✅ C8 · after a sign-out, the next admin's Users screen sends its own request → `admin-query-cache.test.tsx` and headless Chromium. The old code sends none and shows the cached rows
- ✅ C9 · the empty Archived list at 375 px holds no `<div>` inside a `<p>`, and React logs no nesting error → `data-table-cards.test.tsx` and headless Chromium. The old code logs two
- ✅ each fix has a test that fails on the old source
- ✅ `pnpm scaffold:check`, the CI job → 486 of 486 tests pass
- ❌ `pnpm gate` in one run → three tests of `apply-run.test.ts` hit the 5 s timeout on a box with a load of 23. With `--testTimeout=60000` all 1511 CLI tests pass, and every other gate step passes on its own
- ❌ `pnpm scaffold:check` with the touched modules → 536 of 537 tests pass. The failure is "two organizations" in `files.test.ts`, which this branch does not change and which also fails with the repository file from `main`. The project's build passes

The gate steps ran after the rebase onto `68c39ae5`. The browser checks, the builds and both `scaffold:check` runs came before it, on the same eight commits.

## Manual cases

### M1 · The bell with a screen reader

1. Turn on a screen reader and sign in to the app.
2. Move to the bell and press Enter.

**Expected:** the reader says "Notifications" for the open menu. Tab then reaches the first row.

## Not covered / needs human judgment

- No update of a real project ran. The three update notes list what `update` merges.
