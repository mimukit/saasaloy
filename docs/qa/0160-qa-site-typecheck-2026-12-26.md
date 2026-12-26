# QA Plan: Site typecheck in the gate

_Generated 2026-12-26 · against `1d27729c` (clean) · covers the `typecheck` script of `apps/web` and the five type errors it found (issue #455)_

## Summary

- `pnpm typecheck` checks the `.ts`, `.tsx` and `.astro` files of the public site.
- It works when a type error in any of those files makes the command fail, and the built site does not change.

## Environment

- Branch: `issue-455-typecheck-the-site-in-the-gate`
- No credentials, flags or services.

## Test cases at a glance

There are no manual cases. A script can assert every pass condition, and the built site is byte-identical, so no screen needs a human look and no screenshot was taken.

## Automated verification (by AI agent)

```sh
pnpm typecheck
```

- ✅ Exit 0, and Turborepo runs `@saasaloy/web#typecheck`.
- ✅ One deliberate error in a `.astro`, a `.ts` and a `.tsx` file each: exit 2, and the output names each file and line.
- ✅ A separate check put errors in the `.astro` frontmatter, a template expression, an Astro component prop, a React component prop and a `<script>`: each one fails the command.
- ✅ An error added after a cached green run is a cache miss, and the command fails.
- ✅ The added lines hold no `any`, no cast, no `ts-ignore` and no `ts-expect-error`.
- ✅ `astro build` before and after the change: every file in `dist` is identical, except the checkout path in `wrangler.json`.
- ✅ The resolved Vite config before and after the change is identical for `astro build` and `astro dev`.
- ✅ `pnpm typecheck` beside a running `astro dev`: no file in `node_modules/.vite` changes, and four pages still answer 200.

The three options, measured on an 8-core box that other jobs shared:

| Option | Time | Existing errors found | Deliberate `.astro` errors found |
| --- | --- | --- | --- |
| `astro sync`, then `tsc` with `@astrojs/ts-content-mapper` | 3.4 to 4.0 s | 5 | 5 of 5 |
| `astro check` with TypeScript 6.0.3 | 10.6 to 17.1 s | 5 | 5 of 5 |
| `astro sync`, then plain `tsc` | about 3 s | 4 | 0 of 5 |

The scripts of `pnpm gate`, each run on its own at `1d27729c`:

- ✅ `lint`, `typecheck`, `verify:content`, `verify:pins`, `docs:check` and `badges:check` exit 0.
- ✅ `turbo run test` (1494 CLI tests and 118 site tests), `test:modules`, `test:base`, `test:tooling` and `test:scripts` exit 0.

Before the rebase onto the latest `main`, `turbo run test` failed twice on one CLI test, `apply-run.test.ts` "merges, reports the once file and the deleted file", which passed its 5 s limit while the box had a load average of 14 to 17. The same suite passes on `main` and on this branch at the default limit. This change touches no file in `packages/`.

## Not covered / needs human judgment

- The CI `scaffold` job did not run locally, because the change ships nothing into a generated project.

## Overall result

- [ ] Pass: every case passed
- [ ] Fail: at least one case failed
- [ ] Partial: cases were skipped or not reached
