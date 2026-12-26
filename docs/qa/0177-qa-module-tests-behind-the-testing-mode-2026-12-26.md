# QA Plan: modules ship their tests behind the testing mode

_Generated 2026-12-26 · against `c01f278f` (clean), merged with `origin/main` in a scratch worktree · covers issue #243_

## Summary

- A project with testing on gets each installed module's unit tests and route tests, and a schema check that runs before Vitest.
- A project with testing off gets none of these files and no new script or dependency.
- A test the owner already wrote at one of these paths stays as it is.

## Baseline (issue #243 is two months old)

| | On `origin/main` before this change | After |
|---|---|---|
| Module tests on `node:test`, repo only | 161 files | 16 files |
| Module tests on Vitest | 59 files, 56 shipped | 217 files, 214 shipped |
| Mounted api endpoints a shipped test requests | not measured by a guard | 105 of 119 |
| Files that needed a shim change to run on Vitest | | 0 shims added. Nine per-test resolve hooks and one stub are gone, and one plugin replaces them |

## Automated verification (by AI agent)

Every database run used its own Postgres container on port 55243.

| # | Check | Result |
|---|-------|--------|
| A1 | `pnpm test:modules` runs the shipped unit tests in place with no scaffold: 2295 pass on Vitest and 117 on `node:test` | ✅ |
| A2 | `scaffold:check` on all 66 modules with `api-keys-organization`: `pnpm check` passes, 3020 tests | ✅ |
| A3 | `scaffold:check` on all 66 modules with `api-keys-user`: `pnpm check` passes, 3051 tests, at the commit before the last one | ✅ |
| A4 | `scaffold:check` on the MVP modules: `pnpm check` passes, 1051 tests | ✅ |
| A5 | `scripts/module-tests.test.ts` fails when a descriptor drops one test entry, and when a new logic file ships alone | ✅ |
| A6 | `scripts/route-tests.test.ts` fails when a descriptor drops one route test | ✅ |
| A7 | Six of seven faults put into the routes turn the new route tests red. The seventh, `requireAdmin` taken out of the staff payment routes, stays green because `adminGate` still refuses the caller | ✅ |
| A8 | A column added with no `db:generate`: `pnpm test` exits 1 at `db:check`, prints the missing SQL, and Vitest does not start | ✅ |
| A9 | After `db:generate`, the package's `test` script passes | ✅ |
| A10 | A renamed column fails the check, although drizzle-kit exits 0 on it | ✅ |
| A11 | `update` on a project with testing off writes no new file and leaves each `package.json` as it was | ✅ |
| A12 | `update` on local clones of five real projects: all 49 tests the owners wrote at a module's path keep their bytes | ✅ |
| A13 | Repo checks: lint, typecheck, CLI tests with coverage, scripts, tooling, base, docs, content, pins, badges | ✅ |

## Not covered / needs human judgment

- [ ] The moved tests have not run inside the five real projects. Where an owner changed a module's code, that module's new test can fail. Run `pnpm test` after the first update of one project and read what fails.

## Overall result

- [ ] Pass
