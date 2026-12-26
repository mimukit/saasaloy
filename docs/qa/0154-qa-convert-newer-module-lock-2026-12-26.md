# QA Plan: Convert a version 1 lock with newer modules

_Generated 2026-12-26 · against `a426043e` (clean) · covers `saasaloy update` on a version 1 project (issue #421)_

## Summary

- `saasaloy update` converts a version 1 project whose lock holds a module newer than the lock's `cliVersion`.
- "Working" means that the update does not refuse, and that each edit of the owner stays in its file.

## Environment

- Branch: `issue-421-convert-a-version-1-lock-whose-modules-are-newer`
- No service, credential or browser is necessary. The change is in the CLI only.

## Test cases at a glance

No case needs human judgment. Every check has a result that a test asserts.

## Automated verification (by AI agent)

_Checks the agent ran itself. No action needed from the tester; listed here for context and sign-off._

```sh
cd packages/cli && pnpm exec vitest run src/commands/apply-run.test.ts --testTimeout=60000 --hookTimeout=60000
```

- ✅ C1: a lock at 0.2.0 that holds `sms-khudebarta`, first shipped in 0.4.0 → `--dry-run` exits 0 and leaves the tree clean; `--yes` writes a version 2 project at the running release
- ✅ C1: the same test without the fix → exits 2 with `Unknown module "sms-khudebarta" — the payload mimukit/saasaloy@v0.2.0 holds no descriptor for it.`
- ✅ C1: a lock whose release cannot render the set, because a prerequisite excluded an installed driver → converts with a warning; without the fix it exits 2
- ✅ C2: an edited file with a base in 0.4.0 → a clean three-way merge that keeps the edit
- ✅ C2: real payloads of the release tags, lock at 0.2.0 with `multitenant` (47 edited files) and with `teams` (41 edited files), at `0ba42238` → no edit is lost, and `--abort` leaves a clean tree
- ✅ C2: an edited file with no base in any release → conflict markers that keep the edit, and the report names the file
- ✅ C3: a locked module that no release holds → exits 2 with `Unknown module "ghost" — no ghost/registry-item.json in the registry.` and leaves the tree clean
- ✅ C4: the tests fill a local payload cache → a hook on `fetch` and sockets recorded no network call
- ✅ 27 of 27 tests in the file pass

The other scripts of `pnpm gate`, each run at `0ba42238`. Commit `a426043e` replaces that commit and changes one comment line. Prettier, oxlint, tsc and the test file above ran again at `a426043e`.

- ✅ `lint`, `typecheck`, `test:modules`, `test:base`, `test:tooling`, `test:scripts`, `verify:content`, `verify:pins`, `docs:check`, `badges:check` → exit 0
- ✅ `vitest run --coverage --testTimeout=60000 --hookTimeout=60000` in `packages/cli` → 77 of 77 files and 1491 of 1491 tests pass, and the coverage thresholds hold
- ❌ `turbo run test` with the default limit of 5 seconds → exit 1: 7 existing tests in `apply-run.test.ts` time out. No assertion fails. The load average of the shared machine was about 30 on 8 cores, and the run above passes the same tests with a longer limit.

## Not covered / needs human judgment

- A project that an old CLI wrote. The tests render a project with the current engine and then write it back as version 1.

## Overall result

- [ ] Pass: every case passed
- [ ] Fail: at least one case failed
- [ ] Partial: cases were skipped or not reached
