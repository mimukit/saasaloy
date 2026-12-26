# QA Plan: every `ci:prepare` step runs on pnpm 12

_Generated 2026-12-26 · against `8196d828` (clean) · covers the `ci` module's `ci:prepare` command, issue #461_

## Summary

- `pnpm ci:prepare` runs `ci:prepare:env` first, then every other `ci:prepare:<name>` script in the root `package.json`.
- It works when each step runs once and a failed step fails the command.

## Test cases

No manual case is left. Every check has a result that a command can assert.

## Automated verification (by AI agent)

```sh
node --test scripts/ci-module-prepare.test.ts
```

- ✅ C5 · on the old descriptor → 2 of 6 tests failed: the module steps list was `[]`, and a step with `exit 3` gave exit 0. On the new descriptor → 6 of 6 pass.
- ✅ C1 · the test projects run pnpm 12.3.4, the base template's pin → every `ci:prepare:<name>` step that a module patches in runs, and so do `ci:prepare:e`, `ci:prepare:en` and `ci:prepare:env-extra`.
- ✅ C2 · `ci:prepare:env` is first in the run log and appears once.
- ✅ C3 · a step with `exit 3` gives exit 3, and the later step does not run. A failed `ci:prepare:env` gives its own exit code before any other step.
- ✅ C4 · with `ci:prepare:env` as the only step → exit 0.

A real project in `.dev/`, scaffolded with `init --testing=tests-after` and `add ci database-postgres` from the modules of `eb52751f`:

- ✅ C6 · `saasaloy update` replaces the old `ci:prepare` command and creates `packages/tooling/src/ci-prepare.ts`.
- ✅ `pnpm ci:prepare` → exit 0, both `.env` files written, and the `postgres` container `Up (healthy)`. A compose override moved the host port, because another process held 5432.
- ✅ `pnpm ci:prepare` with a compose file that does not exist → `ci:prepare: ci:prepare:database failed.`, exit 1.
- ✅ `pnpm lint` and the `@repo/tooling` typecheck in that project → exit 0.
- ✅ `saasaloy remove ci` → deletes `ci-prepare.ts`, the workflow and the skill.
- ✅ `saasaloy.json` gains the `@tooling` alias on update, and `remove ci` takes it out again.

The container run and that project's lint and typecheck ran before the script's target moved from the `@root` alias to `@tooling`. The script text and its path in the project did not change.

The repo gate, run as its separate parts:

- ✅ `lint`, `typecheck`, `test`, `verify:content`, `verify:pins`, `docs:check` and `badges:check` → exit 0. The CLI suite ran with a 30 s limit per test, because this shared machine was loaded and `apply-run.test.ts` went past the default 5 s limit there. No assertion failed.

## Not covered

- A run on a GitHub Actions runner. The checks above run the same command with the same pnpm version.
- Windows. The runner starts pnpm through a shell there, as the `e2e` module does.
