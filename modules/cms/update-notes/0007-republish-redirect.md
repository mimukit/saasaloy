---
title: An old post link survives an unpublish, and a post loses its empty last paragraph
---

## What update does

- A publish now redirects from the last slug the entry was live at, even when the entry was unpublished or archived in between. Before, unpublish, a new slug and a new publish left the old link on 404. If another entry took the old slug in the meantime, that entry keeps it.
- The renderer drops the empty paragraph the editor adds after a last image or list, so the html no longer ends in `<p></p>`. An empty paragraph between two others stays.
- A save with an empty title answers `title: Enter a title.` instead of the slug rule.

## What update merges

- `packages/db/src/repositories/cms.ts`, `packages/cms/src/renderer.ts` and `packages/validators/src/cms.ts`, if you edited them. Keep your edits and take the changed parts of `publishEntry`, `renderRichText` and `entryFields`.

## What you do

1. Run `pnpm cms:rerender` once to clean the html of posts that are already live. A post you publish again is clean without it. For production, call `POST /admin/cms/rerender` as an admin.
2. A link that broke before this update gets no redirect on its own. Give the post its old slug, publish, give it the new slug, and publish again.

## Verify

```sh
pnpm typecheck
pnpm test
```
