
# Saasaloy agent overview

**Want to build a product with Saasaloy, not change Saasaloy?** Read [`llms.txt`](llms.txt) instead. This file is for agents that develop this repo. Each rule below is short; the link after it holds the reasons.

## Capabilities: providers and drivers

- **Cloudflare is a provider, not the architecture.** A capability that wraps an external service ships a neutral core plus provider modules, so a project swaps the vendor without a change to the core or a consumer. `email` + `email-cloudflare` / `email-plunk` / `email-console` is the reference shape. See [ADR 0033](docs/adr/0033-adr-transient-state-capabilities-take-providers-2026-09-08.md).
- **Pick providers or drivers with the three-question test.** Who owns the data, does a swap move data ([ADR 0033](docs/adr/0033-adr-transient-state-capabilities-take-providers-2026-09-08.md)), and does an alternate implementation add one file or replace files the core owns ([ADR 0037](docs/adr/0037-adr-an-alternate-implementation-that-adds-one-file-is-a-provider-2026-09-08.md))? Adds one file: provider. Replaces core files: driver. Read both ADRs before you pick.
- **These capabilities take providers:** `ai` (model vendors), `email`, `kv`, `logger`, `payment`, `queue`, `sms`, `storage` and `subscription`. Each declares a `<cap>.providers` table in its `registry-item.json`.
- **These take drivers:** `database` (`database-postgres`, [ADR 0026](docs/adr/0026-adr-database-driver-split-2026-08-28.md); Postgres is the only dialect since [ADR 0065](docs/adr/0065-adr-postgres-is-the-only-sql-dialect-2026-11-20.md)), `api-keys` (`api-keys-organization` or `api-keys-user`, [ADR 0055](docs/adr/0055-adr-an-api-key-owner-is-a-driver-chosen-at-add-time-2026-10-22.md)) and the `ai` framework (`ai-sdk`, [ADR 0072](docs/adr/0072-adr-ai-frameworks-are-drivers-model-vendors-are-providers-2026-11-28.md)). The core names its drivers in `requiresOneOf`, two drivers exclude each other with `conflictsWith`, and the owner picks one at `add` time, never with an env var. See "Driver module" in [`CONTEXT.md`](CONTEXT.md).
- **`config` takes neither.** It wraps no external service.
- **A capability owns its vendor packages.** No other workspace imports them. See [ADR 0020](docs/adr/0020-adr-capability-owns-its-vendor-packages-2026-07-24.md).

## Provider rules

Full procedure: [`.agents/skills/create-provider/`](.agents/skills/create-provider/SKILL.md).

- **The core is vendor-blind.** `packages/<cap>` has zero runtime dependencies, no vendor SDK and no Workers binding. It exports `provider.ts` (the contract), `define.ts` (`define<Cap>({ providers })`), a `create<Cap>(env)` factory and one error type with stable codes. Trap: a type-only import of a shared spec package is allowed (`ai` imports `LanguageModelV4` from `@ai-sdk/provider`), and `scripts/ai-spec-imports.test.ts` fails on a value import.
- **`env` goes in whole.** The factory takes the Worker environment as an opaque object, so a caller never learns which key a provider reads. Never read `process.env` ([ADR 0041](docs/adr/0041-adr-runtime-capability-code-never-reads-process-env-2026-09-20.md)).
- **A provider is one runtime file plus one `entries` row.** The file goes in the core's `providers/` folder. The row goes in the `<cap>.providers` table, which the CLI writes to `providers.generated.ts`. A Workers handler registers as a row of the `worker.handlers` table, never through the deploy tooling. The provider owns only what differs per vendor: a binding, an npm dependency, a secret. A provider that needs a Workers binding may carry several descriptor patches. If a provider needs a second runtime file or its own scaffold, fix the contract: Cloudflare is the default, never the assumption.
- **`<CAP>_PROVIDER` selects the provider at runtime, and it is required.** An unset or unknown value throws at construction, even with one provider installed. Never fall back to a default. A list such as `PAYMENT_PROVIDER=manual,sslcommerz` names providers in priority order; an empty list or one unknown name throws.
- **`LOGGER_PROVIDER` is the one optional key.** Unset selects the first registered provider; an unknown name still throws. The reason: an outage that the observability layer causes is worse than one absent setting. See the `saasaloy-logger` skill. `scripts/provider-selection.test.ts` checks every core against these rules.
- **A provider normalizes its own failures.** Map the vendor code onto the capability's error codes, keep the raw code in `providerCode`, and set `retryable` honestly.
- **Ship a local provider** (`-console` or `-memory`), so a project develops and tests the capability with no vendor account and no network.

## Repo tooling

- **pnpm 11.** Put every non-auth setting in `pnpm-workspace.yaml` (camelCase), never in `.npmrc`. Versions are exact (`saveExact`).
- **Run the `saasaloy` CLI only inside `.dev/`.** See "Manual QA" in [`CONTRIBUTING.md`](CONTRIBUTING.md#manual-qa-the-devplayground).
- **The done-gate is `pnpm gate`.** It runs the scripts of the CI `gate` job in `.github/workflows/ci.yml`, in the same order. See [Before you push](CONTRIBUTING.md#before-you-push).
- **`pnpm lint` runs four passes** over everything we ship, `packages/cli/templates/base/**` and `modules/*/files/**` included. Trap: never run `oxlint --fix-suggestions`, because it rewrites `a[i++]` to `a[i += 1]` and the tests still pass. Always pass `-c oxlint.config.mjs`. See [Linting and formatting](CONTRIBUTING.md#linting-and-formatting) and the ADRs on the [lint toolchain](docs/adr/0035-adr-generated-projects-ship-a-lint-and-hook-toolchain-2026-08-09.md) and [the compiler we ship](docs/adr/0025-adr-the-linter-runs-on-the-compiler-we-ship-2026-08-09.md).
- **Template and descriptor deps are invisible to pnpm.** Update them with `pnpm deps:update`, then `pnpm deps:verify`. Pins are exact and stay within the major unless you pass `--allow-major`. There is no release-age cooldown ([ADR 0016](docs/adr/0016-adr-in-script-cooldown-gate-for-invisible-manifests-2026-07-24.md), amended 2026-10-01). `pnpm deps:check` is a read-only drift report that the scheduled `modules` workflow runs. The repo's own workspace deps use `pnpm outdated` and `pnpm update`. See [Updating dependencies](CONTRIBUTING.md#updating-dependencies).
- **A descriptor, command or ADR change runs `pnpm docs:generate`.** Never edit `docs/wiki/generated/` by hand; CI runs `pnpm docs:check`. See [Generated docs and the wikimap](CONTRIBUTING.md#generated-docs-and-the-wikimap).
- **A change to a path under `documents:` in `docs/wiki/.wikimap.yaml` checks the pages that cover it** in the same PR, and runs `pnpm docs:stale`. Use the `docs: none` label only when no page needs a change.
- **Every `docs/` artifact is `NNNN-<type>-<slug>-YYYY-MM-DD.md`**, with a serial that counts up per directory and is never reused. `docs/adr/` keeps the decision number; `docs/wiki/` has no serials. See [Serial numbers in `docs/`](CONTRIBUTING.md#serial-numbers-in-docs).

## What we ship into a project

- **`@root` writes at the project root, and it needs a stated reason.** Use it only for a file that a developer runs by hand from the root, such as `compose.yaml`. Two modules that write the same root file collide. See [Writing at the repo root](CONTRIBUTING.md#writing-at-the-repo-root-with-root).
- **Every scaffolded workspace ships a `clean` script** backed by an exact-pinned `rimraf`, never `rm -rf`. See [The `clean` script](CONTRIBUTING.md#the-clean-script-of-a-scaffolded-workspace).
- **A checked-in value goes in `config`, a per-deployment value goes in `env`.** Test: if two deployments of the same project can differ on the value, it is `env`. `@repo/config` imports nothing, `@repo/env` included. A section file lives at `packages/config/src/sections/<key>.ts` and registers as a `config.sections` row. The section key is the module name, and `saasaloy add` refuses two modules that claim one key. Trap: a section in the capability's own package makes the package graph cycle. The owner edits only `packages/config/src/project.ts`, which merges one level below the section. See [ADR 0052](docs/adr/0052-adr-config-owns-checked-in-values-and-env-owns-per-deployment-ones-2026-09-20.md) and the `saasaloy-config` skill in the template.
- **Every environment value goes through `packages/env`.** A descriptor declares its readers in `envServices`; without it, the `PUBLIC_` prefix rule decides, with a warning. A capability with `envVars` ships a matching `src/env-preset.ts`, and `scripts/env-presets.test.ts` fails when they disagree. Nothing writes `.dev.vars`. See ADRs [0039](docs/adr/0039-adr-env-owns-per-deployment-values-config-owns-checked-in-ones-2026-09-20.md), [0040](docs/adr/0040-adr-a-scaffolded-project-writes-env-never-dev-vars-2026-09-20.md) and [0041](docs/adr/0041-adr-runtime-capability-code-never-reads-process-env-2026-09-20.md), and the `saasaloy-env` skill in the template.
- **Every table name is plural snake_case**, Better Auth's included, and the Drizzle export key is the camelCase plural. Trap: `usePlural: true` makes the auth adapter look up `<model>s`, so `modelName: "X"` needs the export `Xs`; a singular key compiles and then fails every auth call. See the `## Table names` section of [`saasaloy-database`](modules/database/skills/saasaloy-database/SKILL.md) and [ADR 0038](docs/adr/0038-adr-table-names-are-plural-snake-case-2026-09-12.md).
- **Every module name is singular** (`payment`, `subscription`), while its tables stay plural (`subscriptions`).
- **A code comment says why, never what.** Keep a short JSDoc on a public contract that ships into a project. See [Code comments](CONTRIBUTING.md#code-comments).

## Process

- **A UI plan gets its mockup approved before any build.** Phase 1 is the mockup, and the plan records the approved round. A later change goes through a new mockup round. See [UI mockups come first](CONTRIBUTING.md#ui-mockups-come-first).
