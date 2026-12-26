# Plan: dependency upgrades, December 2026

## Context

On 2026-12-24, `pnpm deps:check` reported 193 outdated pins in the template and module descriptors, 14 of them across a major. `pnpm -r outdated` reported 55 outdated workspace packages, 6 of them across a major. This plan records the within-major update that branch `hotfix-upgrade-npm-packages` applies, and plans the majors and the held packages as separate changes.

## Phase 0: within-major update (this branch)

Done in the working tree, not committed.

- `node scripts/update-deps.ts --yes` bumped 192 template and descriptor pins in 48 files.
- `pnpm -r update --latest` with the six majors excluded bumped the workspace. The workspace `minimumReleaseAge: 4320` (3 days) held `wrangler` at 4.176.1, `@cloudflare/vite-plugin` at 1.72.3 and `oxlint` at 1.98.0.
- The template `oxlint` pin follows the root at 1.98.0, because `verify-pins` requires one version.

Code changes the new versions forced:

- `oxlint` 1.86 to 1.98 turns on `unicorn/prefer-string-replace-all`, `eslint/no-div-regex`, `vitest/padding-around-test-blocks` and `typescript/consistent-return`. Fixed in `packages/cli/src/lib/{tui,gitignore}.ts`, four `scripts/` files and six module files (`email`, `cms`, `storage`, `validators`, `kv-upstash`).
- `oxlint-tsgolint` 7.1 adds `typescript/no-generated-empty-object-type`. `createEnv` in `packages/cli/templates/base/packages/env/src/define.ts` keeps its `Record<never, never>` defaults with a scoped disable and the reason.
- `@clack/prompts` 1.9 narrows `isCancel` to `typeof CANCEL_SYMBOL`, so a wrapper typed `T | symbol` no longer narrows to `T`. `packages/cli/src/lib/prompts.ts` exports `Cancelled`, and `init.ts` and `init.test.ts` use it.
- The `@repo/ui` template peer `react` was 19.2.8 against a 19.3.x install. It is now 19.3.1.

Pins held back:

- `better-auth`, `@better-auth/api-key` and `@better-auth/stripe` stay at 1.7.7. See Phase 2.
- Pins published less than one day ago were stepped back one release: `vite` 8.4.5, `@tanstack/react-router` 1.171.0, `router-cli` 1.168.2, `router-plugin` 1.170.1, `ai` 7.1.17, `@ai-sdk/react` 4.0.213, `@ai-sdk/openai-compatible` 3.0.111, `react-email` and `@react-email/ui` 6.11.21. pnpm 12 applies a default one-day `minimumReleaseAge` in a generated project, and the first `pnpm install` then writes `minimumReleaseAgeExclude` into the project's `pnpm-workspace.yaml`, which fails `format:check`.
- The template `@cloudflare/vite-plugin` pin is 1.72.4. It passed the one-day age on 2026-12-24 at 15:26 UTC, and it matches the `miniflare` that `wrangler` 4.177.0 uses.
- `@cloudflare/workers-types` 5.20261024.1 and later add `mapVirtualHost` to `ExecutionContext`. The member names `Request`, so the imported `ExecutionContext` no longer matches the ambient one in `apps/api`, and a full scaffold fails `apps/api/src/worker.ts`. `CloudflareHandlerSet` in `modules/queue-cloudflare/files/cloudflare.ts` now types `ctx` as `unknown`, because neither handler reads it.

Verification:

- `pnpm gate`: lint, typecheck, `verify:content`, `verify:pins`, `docs:check`, `badges:check` and `docs:stale` pass.
- `pnpm test`: 1 to 6 tests in `packages/cli/src/commands/apply-run.test.ts` time out at 5 s when the box load average is above 20. An unchanged `HEAD` worktree fails the same way under the same load (2 and 8 failures). The file passes 24 of 24 alone.
- `pnpm deps:verify` passes on a fresh playground with `PUBLIC_SITE_URL` and `PUBLIC_API_URL` set. Without them the web prerender fails, on `HEAD` as well.

## Phase 1: low-effort majors

Done on 2026-12-24 on branch `hotfix-upgrade-npm-packages`, together with the Phase 0 fixes below the table. `scaffold-check --all` passes both full projects (64 modules each, 797 and 795 tests).

| Package | From → to | Breaking changes that touch us | Work |
|---|---|---|---|
| `tsup` | 8.5.1 → 9.0.0 | Node ≥ 22.18; debug logger moves to `obug`; esbuild 0.28. `packages/cli/tsup.config.ts` uses no changed option. | Bump, `pnpm --filter saasaloy build`, smoke-test the bin. |
| `hono` | 4.13.28 → 5.0.5 | ESM only; `c.req.routePath` removed; `c.req.json()` returns `unknown`; `c.json(undefined)` throws; non-`Error` throws reach `onError`; signed cookies include the name. Only `modules/ratelimit/files/api/middleware/ratelimit.ts:132` uses a removed API. | Use `routePath(c)` from `hono/route`, update the mock in `ratelimit.test.ts`, bump `api`, `app`, `auth`, `admin`, `waitlist`. 5.0.3 and 5.0.5 are security fixes. |
| `@tanstack/react-hotkeys` | 0.16.0 → 1.1.0 | `RawHotkeyChord.key` is `LogicalKey`, not `string`; `Shift+<symbol>` strings are rejected; Cmd+Shift+symbol on macOS fires only bindings that name Shift. | Type `Chord.key` in `modules/command/files/ui/lib/command/registry.ts` as `LogicalKey`, fix `rawChord()` in `engine.ts`, check `?` on a Mac. |

What the work found beyond the table:

- The ratelimit repo test cannot load `hono/route`, because `hono` is not a repo dependency. Its resolve hook maps `hono/route` to a stand-in that reads the fake context's `req.routePath`.
- `rawChord()` keeps an `as LogicalKey` cast with a scoped `no-unsafe-type-assertion` disable. `validateHotkey` accepts any string, so the package offers no guard.

## Phase 2: better-auth 1.7.7 → 1.7.32

A patch range, but the repo records 1.7.7 behaviour in five places, and the schema snapshot tests fail on purpose until each one is re-checked:

- The `apiKeySchema()` columns in `modules/api-keys-{organization,user}/files/db/schema/api-keys.ts`.
- The `getAuthTables()` columns with `admin()` in `modules/auth/files/db/schema/auth.ts`.
- `ADMIN_PATHS` in `modules/auth/files/src/authorize.ts`, which fails closed on an endpoint it does not list.
- The copied `verifyPhoneNumberOTP` and `setPassword` logic in `modules/auth-phone/files/auth/plugins/phone-account.ts`.
- The plugin init order note in `modules/auth/files/src/plugins/reset-password-mail.ts` and the organization create note in `modules/auth/files/src/auth.ts`.

Diff the 1.7.7 and 1.7.32 sources for each, update the headers, then bump all three packages in one PR.

Done on 2026-12-24 on branch `hotfix-upgrade-npm-packages`. What the diff found:

- The auth tables, the `admin()` schema and its 15 endpoints, the api-key schema, `setPassword`, `runPluginInit` and the organization create are the same. `@better-auth/stripe` adds `input: false` to some fields and moves no column.
- The `phoneNumber()` plugin stores codes under new identifiers: `phone-number-otp-<phone>` for a sign-up or sign-in code and `phone-number-reset-<phone>` for a reset. A new code deletes the old row first. `login-code-rules.ts`, `check-reset-code` and two route tests read the new identifiers.
- `verifyPhoneNumberOTP` keeps an expired row, consumes the row before it checks the tries, and writes the row back with its creation time. `check-reset-code` follows it.

## Phase 3: postgres 3.4.11 → 4.3.0

- The server decides parameter types (`infer: false`). Outside UTC, a `Date` written to `timestamp` is taken as UTC.
- ESM only; `sql.array()` removed (unused here).
- A server-rolled-back COMMIT rejects; an unsafe `BEGIN` outside `sql.begin` or a reserved connection rejects with `UNSAFE_TRANSACTION`. `scripts/query.ts` runs `begin read only` on a reserved connection, which v4 allows.
- `drizzle-orm` 0.45.4 peers `postgres >=3`. Drizzle issue #6686 reports a type error for a `sql.reserve()` client passed to `drizzle()`; the repo passes the pool only.

Work: bump `database-postgres` and `cms`, run the `database-postgres` suites with `TZ=America/New_York`, check round-trips of `timestamp` columns through Drizzle.

Done on 2026-12-24. Every module column is `timestamptz`, and no module query passes a `Date` where the server cannot decide its type. `drizzle-orm` 0.45.4 still sets its date parsers through `client.options.parsers`, which v4 accepts. The one break: v4 types `CLOSE` on the pool only, so `scripts/query.ts` returns `sql.CLOSE` from its cursor on a reserved connection.

## Phase 4: lint stack (one PR)

These must move together: `ultracite` 8 peers `stylelint ^18`, and `stylelint-config-standard` 41 peers `stylelint ^18`.

| Package | From → to | Breaking changes that touch us |
|---|---|---|
| `stylelint` | 17.16.0 → 18.3.0 | Node `^22.22.2 \|\| ^24.15.0 \|\| >=26`; CLI moves to `util.parseArgs` (our `--fix` and `--max-warnings 0` stay valid); new `value-no-invalid` and `selector-no-invalid` checks can flag Tailwind CSS. |
| `stylelint-config-standard` | 40.0.0 → 41.1.0 | Base `stylelint-config-recommended` 19 adds five rules. |
| `ultracite` | 7.12.4 → 8.4.1 | The Stylelint preset drops Prettier and `stylelint-config-idiomatic-order`, and orders properties through `stylelint-order` with its own list, so `stylelint --fix` reorders declarations. Oxlint core turns `sort-keys` off. |
| `stylelint-config-idiomatic-order` | remove | No release since 2023; depends on `stylelint-order` 6, which peers stylelint ≤ 16. This is the peer warning `pnpm peers check` shows today. |
| `stylelint-prettier` | remove | Ultracite 8 no longer uses it. |
| `stylelint-order` | add 9.0.0 | Peers `stylelint ^16.18 \|\| ^17 \|\| ^18`. |

Apply to the root and `packages/cli/templates/base`, accept the CSS reorder in one commit, review the comments in `oxlint.config.mjs` that name 7.10 and 7.12 rules, and update `scripts/verify-pins.ts`. Template pins go through `pnpm deps:update --allow-major`, then `pnpm deps:verify`.

Done on 2026-12-24, with `stylelint` 18.2.0 and `ultracite` 8.4.0: 18.3.0 and 8.4.1 were younger than the repo's 3-day release age, and the root and the template keep one pin each. What changed:

- No CSS moved: ultracite 8's property order matches the idiomatic order the files already had.
- The preset allows every Tailwind v4 at-rule, so both `stylelint.config.js` files drop their at-rule overrides.
- Ultracite 8's Vitest preset adds six `padding-around-*` rules. `oxlint --fix` added 1,336 blank lines in test files.
- `promise/always-return` and `promise/catch-or-return` came on. The first is off in both configs, because it flags fire-and-forget `.then` chains in UI handlers. The second runs with `allowFinally`.
- `jsx-a11y/label-has-associated-control` now sets `labelComponents: ["Label"]`, so it is off for `apps/web/src/illustrations/**`, whose `Label` draws SVG text.

`scaffold-check --all` passes both full projects after Phases 2 to 4 (797 and 795 tests), with `TZ=America/New_York`.

## Phase 5: Cloudflare build stack (own plan and ADR)

Not started. Tracked in #463.

`@astrojs/cloudflare` 15.0.0 depends on `@cloudflare/vite-plugin ^2.0.3`, so they move together. This is an architecture change, not a bump:

- Configuration comes only from `cloudflare.config.ts`. The plugin no longer reads `wrangler.jsonc`, and the build fails when a Wrangler file exists without `cloudflare.config.ts`.
- Wrangler cannot deploy a v2 build. Deploys move to `cf deploy` (`cf` 1.4.0, Node ≥ 22.19).
- `configPath` is removed; the entry Worker environment is `ssr`; output moves to `.cloudflare/output/v1/`; `CLOUDFLARE_ENV` no longer picks env files (use `--mode`); `WRANGLER_HYPERDRIVE_LOCAL_CONNECTION_STRING_*` becomes `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_*`.

Scope: `apps/web`, the template's `apps/web`, the `api`, `app` and `admin` modules, 26 descriptors that patch `wrangler.jsonc`, the CLI patch engine (`lib/patch/jsonc.ts`, `engine/json-merge.ts`, `lib/doctor.ts`, `commands/init.ts`, `commands/env.ts`), `packages/env/src/deploy.ts` (`wrangler deploy --secrets-file`) and the `infra-ci-deploy` workflow. 1.72.4 is the last 1.x plugin release, so plan this before the 1.x line falls behind `wrangler` 4.

## Follow-ups found during Phase 0

- `deps:update` has no release-age floor (ADR 0016), but pnpm 12 applies a one-day default in a generated project. Add a one-day floor to the resolver, or set `minimumReleaseAge` in the template's `pnpm-workspace.yaml`.
- `deps:update` does not scan `peerDependencies`, which let the `@repo/ui` react peer drift.
- `deps:verify` fails on `HEAD` unless `PUBLIC_SITE_URL` and `PUBLIC_API_URL` are set. `play:init` should seed them or run `pnpm env:setup`.
- `apply-run.test.ts` cases run near the 5 s default under load. Give the file a longer timeout.
- `play:init --force` keeps a stale `pnpm-workspace.yaml` from an earlier playground.
- `deps:verify` scaffolds the base only, so it missed the `workers-types` break. Run `scaffold-check --all` after a descriptor bump.
- `scaffold-check --all` fails on `main` since the mobile modules landed. `apps/mobile`'s tsconfig loads Expo's globals and then type-checks Worker and Node code: `packages/payment` providers through the api client types meet React Native's `FormData`, and `mobile-eas`'s `scripts/env-sync.ts` reaches `env-infisical`, whose `spawnSync` env then needs Expo's `NODE_ENV`. After the rebase onto `main`, the check passed every module except `mobile` and `mobile-eas`.
- `scaffold-check` keeps a red run's database, and the next run on the same server fails `db:migrate`, because the new scaffold's migration has a new timestamp. Drop the database at the start of a run.
- `release-order.test.ts` and `escape-hatches.test.ts` failed after Phase 0 and Phase 1, and the gate did not run before those commits. Run `pnpm gate`, not only `test:modules`, after a dependency bump.
- `scaffold-check` without `SCAFFOLD_DATABASE_SERVER` uses whatever Postgres listens on 127.0.0.1:5432. On this box that is another project's container, which holds `full_api_keys_*` databases from earlier runs, and the migration fails on their old schema.
