# QA Plan: Wiki pages link env key requirements to the generated reference

_Generated 2026-12-26 · against `dbff6385f44a009c8147b3ac4c7cbdece3368b30` (clean) · covers issue #393_

## Summary

- A hand-written wiki page no longer states whether a key is required, optional or conditional. It links to the generated module page or to `docs/wiki/generated/env.md`.
- A module skill points at the comment above the key in `packages/env/.env.example`, because a project has no `docs/wiki/`.
- The `email` and `queue` skills are unchanged. Issues #110 and #419 edit them.

## Test cases at a glance

There is no manual case. The agent ran each check.

## Automated verification (by AI agent)

- ✅ C1 · no sentence in a hand-written wiki page holds both a key of the reference and a status word → a script over every page finds none. The `BETTER_AUTH_SECRET` production trap stays on purpose.
- ✅ C2 · the 26 relative links in the added wiki lines → every file and every heading anchor exists
- ✅ C3 · `pnpm docs:check` → exit 0, 73 generated files are current
- ✅ C3 · `pnpm docs:stale` → exit 0. It lists 12 pages whose covered code changed after their stamp. The command is a report and does not fail.
- ✅ C4 · a scratch edit moves `PLUNK_API_URL` from `envOptional` to `envRequiredWhen`, then `pnpm docs:generate` runs → only the descriptor, `generated/env.md` and `generated/modules/email-plunk.md` change. On `main`, `reference.md` said that this key "is optional", so the same edit made that page wrong. The edit is reverted.
- ✅ C5 · the changed skills state no `<CAP>_PROVIDER` condition for a vendor key → a script finds none in the 10 skills
- ✅ C5 · `packages/env/.env.example` in two existing projects, read only → the vendor keys carry their description and a `# @required-when` line (8 directives in each file)
- ✅ `pnpm gate` → exit 0
- ✅ A separate reviewer agent compared each removed fact with the pages, the skills and the descriptors → no fact is lost

## Not covered / needs human judgment

- `pnpm scaffold:check` did not run, because no file under `packages/cli/templates/base/` or `modules/*/files/` changed.
- The rendered docs site was not opened in a browser.
