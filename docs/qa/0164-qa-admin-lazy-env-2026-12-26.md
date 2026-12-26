# QA Plan: Admin and app read the environment on first use

_Generated 2026-12-26 · against `edc3c53655d6d888d0a3b6ce7db1ccd9bf88003d` (clean) · covers issue #295_

## Summary

- A unit test can import `@admin/lib/api` and `@admin/lib/auth` with no `.env`. The same holds for `@app/lib/*`.
- With `PUBLIC_API_URL` unset, the first use of `apiBaseUrl`, `auth` or `api` throws an error that names the key, and the running app stops at start with that error.
- With the key set, `apiBaseUrl` is the same plain string as before.

## Test cases at a glance

There is no manual case. The agent ran each check.

## Automated verification (by AI agent)

_The project under test is a fresh `.dev/playground` with `database-postgres`, `admin` and `app`, and no `.env` file._

```sh
pnpm gate
```

```sh
SCAFFOLD_DATABASE_SERVER=postgres://postgres:postgres@127.0.0.1:<free port>/postgres pnpm scaffold:check
```

```sh
# in the playground
pnpm vitest run apps/admin/src/lib/auth-env apps/app/src/lib/auth-env
```

- ✅ C1 · with the key unset, the auth client and the api client import → `auth-env.test.ts` passes in both apps. With the old `auth.ts`, 4 of the 6 tests fail with `EnvValidationError`.
- ✅ C2 · with the key unset, a template string, `new URL`, `loadSession()` and `api.health.$get()` each throw an error that names `PUBLIC_API_URL`, and `fetch` is never called → `auth-env.test.ts`
- ✅ C3 · the built admin app and customer app, built with the key unset, in headless Chromium → `#root` stays empty, the page error names `PUBLIC_API_URL`, and the scripts send no api request
- ✅ C3 · `main.tsx` calls `adminEnv()` or `appEnv()` before `createRouter()` → `scripts/app-env-start.test.ts`
- ✅ C4 · both apps built with `PUBLIC_API_URL=http://localhost:19999` → the session call goes to that origin, and the login and sign-in screens render
- ✅ C5 · `git merge-file` of the new `auth.ts` and `main.tsx` onto five projects made with Saasaloy → every file merges clean, except one `auth.ts` in `apps/app` that passes a second argument to `createClient`
- ✅ `auth-env.test.ts` with an extra required key, `PUBLIC_SITE_URL`, added to `src/env.ts` → 6 of 6 tests pass, so a project with its own keys keeps a green CI
- ✅ `pnpm gate` → every step passes. The steps ran in two parallel streams at this revision.
- ✅ `pnpm scaffold:check` on a separate Postgres container → a fresh project with 15 modules passes `pnpm check`

The browser and merge checks ran before the rebase onto `4a979609`. That rebase and the later test commit changed neither `auth.ts` nor `main.tsx`.

## Not covered / needs human judgment

- `vite build` passes with the key unset, on `main` and on this branch. `pnpm deploy:production` checks the production values before it builds.
- `apps/admin/index.html` preloads `%PUBLIC_API_URL%/admin/auth/get-session`. With the key unset, the browser requests that literal path on the admin's own origin. `main` does the same.
