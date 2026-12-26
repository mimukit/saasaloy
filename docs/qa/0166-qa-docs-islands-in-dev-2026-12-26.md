# QA Plan: Docs islands under astro dev

_Generated 2026-12-26 · against `d130c5d7` (clean) · covers the React blocks of the docs pages under `astro dev` (issue #456)_

## Summary

- The docs pages mount their command, graph and providers blocks under `astro dev`.
- It works when each block mounts, the console shows no "can't detect preamble" error, and the built site does not change.

## Environment

- Branch: `issue-456-mount-the-docs-islands-under-astro-dev`
- No credentials, flags or services.

## Test cases at a glance

There are no manual cases. A script can assert every pass condition, and the built site is byte-identical, so no shipped screen needs a human look.

## Automated verification (by AI agent)

```sh
cd apps/web && ASTRO_DEV_BACKGROUND=1 DEV_PORT=4456 pnpm exec astro dev
```

### Browser checks

Driven with Playwright and headless Chromium at 1280 by 900.

Before the fix, on `main` at `1023931a` (cold and warm Vite cache) and at `4a979609` (cold cache):

- ❌ `/docs/modules/database` and `/docs/reference`: the command block keeps its plain list, and the console shows "@vitejs/plugin-react can't detect preamble" at `docs-command.tsx`.
- ❌ `/docs/modules` at `4a979609`: the graph block fails with the same error at `docs-graph.tsx`.

After the fix, on a cold and on a warm Vite cache, and again at the revision above:

- ✅ `/docs/modules/database`: the command block mounts.
- ✅ `/docs/modules` and `/docs/architecture`: the graph block mounts.
- ✅ `/docs/modules/email`: the command and the providers blocks mount.
- ✅ `/docs/reference` (not tried on a cold cache): the command block mounts.
- ✅ The console shows no error on any of these docs pages.
- ✅ `/`: the navbar and the hero command field still hydrate.

The built site, served from `dist/client`:

- ✅ The same five docs pages mount the same blocks, with no console error.
- ✅ `diff -r` of `dist` before and after the change finds no difference (compared on `4a979609`, before the last rebase; the one later commit on `main` that touches `apps/web` changes only the text in `landing.ts`).

### Commands

- ✅ `react-preamble.test.ts` fails without the import and passes with it.
- ✅ `lint`, `typecheck`, `verify:content`, `verify:pins`, `docs:check` and `badges:check` exit 0.
- ✅ The 120 site tests, `test:modules`, `test:base`, `test:tooling` and `test:scripts` exit 0.
- ✅ The full CLI suite passes 1495 of 1495 tests with a 60 s test limit (`--testTimeout=60000`).
- ❌ At the default 5 s limit the CLI suite did not pass on this box, which other jobs held at a load average of 17 to 40. One full run had 4 timeouts and a second had 1, all in `apply-run.test.ts`. That file alone passed once and timed out on one test once. This change touches no file in `packages/`, so the CI `gate` job settles this point.

## Not covered / needs human judgment

- `/` logs a hydration warning under `astro dev` about the label of the theme toggle. `main` logs it too, and this change does not touch it.
- A hot update of a docs block file was not tested.
- The CI `scaffold` job did not run locally, because the change ships nothing into a generated project.

## Overall result

- [ ] Pass: every case passed
- [ ] Fail: at least one case failed
- [ ] Partial: cases were skipped or not reached
