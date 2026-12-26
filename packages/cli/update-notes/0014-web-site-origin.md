---
title: The sitemap and robots.txt take their origin from PUBLIC_SITE_URL
version: 0.17.0
---

## What update does

- `apps/web/astro.config.mjs` sets `site` from `PUBLIC_SITE_URL`, the key the canonical URLs already read. The template used to ship the literal `https://example.com`, so a deploy that set only the key listed that host in `/sitemap.xml`.
- `apps/web/public/robots.txt` goes, and `apps/web/src/pages/robots.txt.ts` serves `/robots.txt` from the text in `apps/web/src/lib/robots.ts`. The rules are the same: every crawler may read every page. The `Sitemap:` line names the host of `PUBLIC_SITE_URL`.

## What update merges

- `apps/web/astro.config.mjs`, if you set `site` to your own domain. Take `site: PUBLIC_SITE_URL` and the `loadEnv` call above it, and check that `PUBLIC_SITE_URL` holds that domain at your value source for production. If you keep your literal, the sitemap and robots.txt keep naming it.

## What you do

If you edited `apps/web/public/robots.txt`, `update` keeps your file and reports it as `kept, untracked`. Move your rules into `robotsTxt()` in `apps/web/src/lib/robots.ts`, then delete `apps/web/public/robots.txt`. Until then Astro serves your file as it is, and the build warns that it skips `src/pages/robots.txt.ts`.

If you already have your own `apps/web/src/pages/robots.txt.ts`, keep it and delete `apps/web/src/lib/robots.ts` with its test.

## Verify

```sh
pnpm typecheck
PUBLIC_SITE_URL=https://shop.example pnpm --filter @repo/web build
grep -h shop.example apps/web/dist/client/robots.txt apps/web/dist/client/sitemap.xml
```

Each file names `https://shop.example`.
