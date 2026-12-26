# QA Plan: Production env check and dev-only rows

_Generated 2026-12-26 · against `061e25a2c1803b3c1fc32c1c8228fad4a0ba3f3d` (clean) · covers issue #422_

## Summary

- The production env check skips a `dev` row that names no file, such as `dev-ports`.
- `INFISICAL_FOLDERS_DEV_PORTS` selects the Infisical folders of `dev-ports`, and the dashed name still works.

## Test cases at a glance

There is no manual case. Each pass condition is command output, and the agent ran each check.

## Automated verification (by AI agent)

_The project under test is a fresh `.dev/playground` with `env-infisical` added. A stub `infisical` command on `PATH` answers each export and records the folder. No real Infisical account was used._

```sh
pnpm gate
```

```sh
ENV_SOURCE=infisical node packages/env/src/deploy.ts --check
```

```sh
ENV_SOURCE=local node packages/env/src/deploy.ts --check
```

- ✅ `pnpm gate` → every step passes. The steps ran in two parallel streams at this revision. Two tests in `apply-run.test.ts` passed the 5 second limit in that run, and the full suite passed (1490 tests) when it ran again alone.
- ✅ C1 · `ENV_SOURCE=infisical`, no `DEV_HOST` → "Every service has its production values (source: infisical).", exit 0, and no export of `/dev-ports`
- ✅ C1 · `ENV_SOURCE=local`, no `DEV_HOST` in `.env.prod` → "Every service has its production values (source: local).", exit 0
- ✅ C1 · the same project with `deploy.ts` from `main` → "dev-ports has no production value for DEV_HOST.", exit 1, so the check reproduces the issue (run before the rebase onto `d11f2a51`, which changed none of these files)
- ✅ C2 · blank `web` values → "web has no production value for PUBLIC_API_URL, PUBLIC_SITE_URL.", exit 1
- ✅ C2 · blank deploy token with no login → covered by "stops on a blank token with no wrangler login" in `deploy.test.ts`
- ✅ C3 · `export INFISICAL_FOLDERS_DEV_PORTS=/new` works in bash and zsh → the source exports `/new`
- ✅ C4 · `env 'INFISICAL_FOLDERS_DEV-PORTS=/old'` → the source exports `/old`
- ✅ C4 · both names set → the underscore name wins, covered by "reads a dashed service through an exportable name" in `infisical.test.ts`

## Not covered / needs human judgment

- A real Infisical account and a real production deploy.
