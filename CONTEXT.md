# Saasaloy

Ubiquitous language for Saasaloy — an open-source, composable SaaS accelerator (a CLI + module system, not a boilerplate). This is a glossary of what terms mean in this project; the settled *decisions* and their reasoning live in [`docs/adr/`](docs/adr/).

## Overview

### What it is
An open-source CLI and module registry for SaaS projects on Cloudflare. `saasaloy init` scaffolds a small base, and `saasaloy add` copies each capability and feature into the project as source the owner keeps.

### Who it is for
Technical founders who want to test a SaaS idea before they build auth, billing and tenancy. Also the coding agents that build in a generated project, through its `AGENTS.md`, `DESIGN.md` and module skills.

### The problem it solves
Every SaaS needs the same parts (API, database, auth, admin, billing, email, jobs), and building them first uses up the time that idea validation needs. A boilerplate delivers all of them on day one, so the owner deletes code before testing the idea. See the README section [Why Saasaloy exists](README.md#why-saasaloy-exists).

### Core capabilities
- Scaffold a base with an Astro landing page and a `@repo/ui` design layer, and no services.
- Add a module with its `dependsOn` chain resolved and installed first.
- Swap a vendor at runtime through a provider module, with a local `-console` or `-memory` provider for offline work, or pick a database at `add` time through a driver module.
- Collect every environment value into one gated key list, and deploy every Worker with one checked command.
- Remove a module by a render without it, and update the base and modules with a three-way merge of edited files.
- Ship agent context in every project: `AGENTS.md`, `CLAUDE.md`, `DESIGN.md` and a skill per installed module.
- Author a module with `saasaloy new`, and serve it from any GitHub repo that has a `modules/` directory.

### Non-goals
- No runtime library. A generated project imports nothing from a Saasaloy package.
- No hosted service. The owner deploys the project to their own Cloudflare account.
- No data migration. A provider swap lets a project start on a new vendor, and it moves no data already written.

## The product

### Saasaloy
An open-source **composable SaaS accelerator**: a CLI + module system that scaffolds a near-inert base and installs everything churny — API, database, auth, admin, features — on demand, borrowing shadcn's copy-in (you-own-the-code) distribution mechanics.
_Avoid: boilerplate, starter template._

### Base
The scaffold `saasaloy init` produces: `apps/web` (Astro), `packages/ui`, `packages/config`, `packages/env`, `packages/tooling` and `packages/tsconfig`, and nothing churny. It is inert on *functional* surfaces — no services, auth, database or network dependencies — which is where the anti-rot thesis actually bites. It is not bare, though: `packages/ui` owns the **design layer** (the Tailwind 4 theme, the vendored shadcn primitives, and the [blocks](#block) the landing page is composed from), because presentation dependencies rot aesthetically before they rot dangerously — a smaller blast radius than auth's, not an exemption from dependency auditing ([ADR 0022](docs/adr/0022-adr-design-layer-ships-in-the-base-2026-08-06.md)). Base files are recorded at `init` under the reserved module name `base` in `.saasaloy/manifest.json`, with a `base` record in `saasaloy-lock.json` naming the CLI version and template hash, so `outdated`, `update` and `doctor` treat the base like a module that ships with the CLI ([ADR 0032](docs/adr/0032-adr-the-base-carries-provenance-and-updates-through-the-module-path-2026-09-06.md)). Files the template declares as seed or owned are [`once`](#file-class) files: written when new, then never updated.

### Block
A marketing-page composition in `packages/ui/src/blocks/` (for example `navbar`, `hero`, `pricing-table`, `faq` and `footer`), each entirely self-contained in one props-driven `.tsx` with its own copy defaults, and reachable only at its own `@repo/ui/blocks/<name>` subpath (never re-exported from the package root). A block composes vendored shadcn primitives; a primitive is the single control it composes. Filenames are semantic kebab-case, not shadcn's registry-style `{category}-{NN}` numbering. A [module](#module) that ships page UI ships it as a block under `@ui/blocks/`, and the owner places it by hand ([ADR 0030](docs/adr/0030-adr-module-ui-ships-as-a-ui-package-block-2026-09-02.md)); the base blocks read their copy from `content/landing.ts`, a module's block carries its own. The `shell` and `command` modules also ship [containers](#container) and components. A block is presentational: one that has to reach the network takes a function prop, and a small island under `apps/web/src/components/` supplies it, so `packages/ui` imports no api package.
_Avoid: section, which is a [config section](#section); the `sections/*.astro` glob was retired by ADR 0030. Avoid component, which is a primitive._

### Container
A shell or layout in `packages/ui/src/containers/` that places blocks and components on a page. It takes data, links and callbacks as props. The base ships none, and `shell` adds `containers/shell/`.
_Avoid: layout component, wrapper._

### Wire-up
The manual step a [block](#block)-shipping module leaves for the owner: the import line and the tag that put the module's UI on a page (the app-side island, when the block takes injected behaviour). It lives in a required `## Wire-up` section of the module's skill, which is the only place the steps exist — `saasaloy add` prints a pointer to it, never the steps, and never edits a page ([ADR 0030](docs/adr/0030-adr-module-ui-ships-as-a-ui-package-block-2026-09-02.md)). `saasaloy remove` deletes the block file and leaves the wire-up standing, because nothing recorded where it went.
_Avoid: placement, install step._

### Module
A unit of capability or feature installed by `saasaloy add`.

### Capability module
A module that scaffolds an app or package **and** establishes convention-based extension points: for example `api`, `database`, `auth`, `admin`, `app`, `shell`, `email`, `queue`, `storage`, `kv` and `subscription`. A capability built on a vendor SDK encapsulates it: the scaffolded workspace owns the npm dependency and exports project-facing utilities; no other workspace imports the vendor package directly ([ADR 0020](docs/adr/0020-adr-capability-owns-its-vendor-packages-2026-07-24.md)). A capability with more than one possible implementation scaffolds only the neutral part and leaves the rest to a [provider module](#provider-module) or a [driver module](#driver-module); the system-of-record test picks which ([ADR 0033](docs/adr/0033-adr-transient-state-capabilities-take-providers-2026-09-08.md)). `database` splits from `database-postgres` on the driver side ([ADR 0026](docs/adr/0026-adr-database-driver-split-2026-08-28.md), superseded in part by [ADR 0065](docs/adr/0065-adr-postgres-is-the-only-sql-dialect-2026-11-20.md)), `email` from `email-cloudflare`, `email-plunk` and `email-console` on the provider side.

### Feature module
A module that drops files into a capability's conventions and declares its `dependsOn`: `waitlist`, `teams`, `multitenant`, `api-keys`, `file-uploads`, `feature-flags`, `command`, …

### Stage
One step in a SaaS project's life, and the step that usually earns a module: `validate`, `mvp`, `teams`, `money` or `scale`, in that order. A descriptor names it in its `stage` field (`MODULE_STAGES` in `packages/cli/src/lib/schema.ts`), and `saasaloy list` shows it. The README stage table maps each stage to the modules it adds.
_Avoid: phase. Avoid tier, which is the module kind (capability, feature, provider, driver)._

### Needs
A descriptor's list of what a module requires outside the code: `cloudflare-paid`, `stripe`, `domain` or `vendor-account` (`MODULE_NEEDS` in `packages/cli/src/lib/schema.ts`).

### `shell`
The capability that owns the app frame every signed-in app renders (layout, nav, user menu and theme toggle) and the primitives, page blocks and `shell.css` tokens those apps compose, under `@repo/ui/*/shell`. It holds no auth logic, so each app keeps its own guard ([ADR 0047](docs/adr/0047-adr-the-signed-in-product-lives-in-an-app-module-on-a-shared-shell-2026-10-21.md)).
_Avoid: admin shell, layout._

### `app` module
The capability at `apps/app` that holds every screen a signed-in end user sees: the product UI home. It renders the `shell` and the `auth` sign-in blocks, and guards on the session, where `admin` guards on the role. `web` keeps only public pages ([ADR 0047](docs/adr/0047-adr-the-signed-in-product-lives-in-an-app-module-on-a-shared-shell-2026-10-21.md)).
_Avoid: customer panel, dashboard, portal._

### Command
One thing a person can do in a signed-in app, declared as `{ id, title, group, keywords?, icon?, shortcut?, when?, active?, quickAction?, run }`. `quickAction` lists it on the app's dashboard. The `id` is `<module>.<verb>`, for example `admin.go-to-users`. A screen, block or module declares its commands with `useCommands(commands, { scope })` from `@repo/ui/lib/shell/commands`, which does nothing when no provider is mounted, so the screen needs no dependency on the `command` module. When `command` is installed, its provider turns every declared command into a palette row, a key binding when it has a [shortcut](#shortcut), and an entry in the `?` sheet. The contract lives in `shell` and the engine in `command` ([ADR 0056](docs/adr/0056-adr-ui-contract-and-seam-in-shell-engine-in-command-2026-10-24.md)).
_Avoid: action, menu item. Avoid hotkey for the command itself, which is the shortcut._

### Shortcut
The optional key binding on a [command](#command): a logical key that follows the typed character on every layout, such as `Mod+K` (Cmd on macOS, Ctrl elsewhere), `?`, `J`, or a sequence written with spaces, `G U` for G then U. A shortcut exists only on a command, so the palette and the `?` sheet can never miss one. Two shortcuts conflict when they are the same chord, or one is a sequence prefix of the other, in overlapping [scopes](#command-scope); in development a conflict throws with both command ids, and in production it warns once and keeps the first. Bindings are fixed defaults in code, and the reserved key table in the `saasaloy-command` skill says which keys keep one meaning across modules. Only `lib/command/engine.ts` imports the binding library.
_Avoid: hotkey, keybinding as separate things. A `G` letter on a nav row is declared on the `NAV_AREAS` item, never derived from the label._

### Command scope
How long a `useCommands` registration lives, and so which [shortcuts](#shortcut) may overlap: `global` for the app's own commands (navigation, theme, sign out, the sidebar), `route` for the current page's commands, which the palette lists first under the page's label, and `data-table` for the `J`, `K`, Enter and Esc keys a mounted `DataTable` declares. An open dialog or alert dialog takes an exclusive scope, so no command key fires behind it, Mod+K included.
_Avoid: context, layer._

### Shell extension
A module's part of every shell app, declared as `{ id, Provider, header? }`: `Provider` wraps the whole layout and `header` renders in the header's right slot. Each app holds its own frozen list in `src/components/shell-extensions.ts`, built with `defineShellExtensions({ extensions: [...adminShellExtensions] })` and passed to `ShellLayout`; the first entry is the outermost provider. A module ships a factory, such as `commandExtension()`, and each app's own descriptor carries a [table row](#table-row) in its `<app>.shellExtensions` table, gated `when: { installed: ["<module>"] }`, that calls it, so the module names no app ([ADR 0056](docs/adr/0056-adr-ui-contract-and-seam-in-shell-engine-in-command-2026-10-24.md)). Two entries with one `id` throw at module load.
_Avoid: plugin, slot._

### Search source
One record list the command palette searches in a signed-in app, declared as `{ id, label, path }` in a row of the app's `<app>.searchSources` [registration table](#registration-table) (`admin.searchSources`, `app.searchSources`). `path` is an api route of the module that owns the records; it answers `GET <path>?q=&limit=` with `{ results: [{ id, title, subtitle?, to }] }` behind that module's own gate. The app hands its sources to the palette through `RecordSearchContext` from `@repo/ui/lib/shell/record-search`, the palette asks every source at once, and a source that fails drops only its own group. No search index and no vendor stand behind it.
_Avoid: search provider, search index. A source is a plain api route, not a capability with providers._

### Team
The product word for the `teams` feature module, which adds Better Auth organizations, members, invitations, and active-organization switching. It does not mean Better Auth's nested teams-within-an-organization sub-feature. That sub-feature stays disabled, so the module adds no `team` or `teamMember` table.
_Avoid: using team to mean an organization subdivision unless the nested plugin feature is enabled later._

### Provider module
A module supplying **one implementation of a capability's provider interface**: `email-cloudflare`, `email-plunk`, `email-console`, `sms-console`, `sms-khudebarta`, `sms-whiteinfobd`, `sms-bulksmsdhaka`, `sms-growaloy`, `payment-console`, `payment-manual`, `payment-bkash`, `payment-sslcommerz`, and the planned `email-resend` and `sms-twilio`. It carries a single file into the capability's `providers/` folder plus the [table row](#table-row) that registers it in `<cap>.providers`, and it owns the descriptor surface that differs per provider — a binding, an npm dependency, a secret. `sms` shows the surface can be empty on one side and still worth the module: it has no Cloudflare-native provider at all, because Cloudflare has no SMS product. The authoring guide is `.agents/skills/create-provider/`. Several providers coexist in one project and `<CAP>_PROVIDER` picks between them at runtime, with no fallback in either direction (except `logger`, where an unset `LOGGER_PROVIDER` selects the first registered provider). **A three-question test decides the shape**, not the word "stateless": a capability takes providers when the project owns neither the schema nor the migrations, and either a swap moves no data, or the alternate implementation *adds* one file where a [driver module](#driver-module) would *replace* files the core owns. The third question outranks the second, which is why `storage` takes providers although a swap copies every object by hand ([ADR 0033](docs/adr/0033-adr-transient-state-capabilities-take-providers-2026-09-08.md), amended by [ADR 0037](docs/adr/0037-adr-an-alternate-implementation-that-adds-one-file-is-a-provider-2026-09-08.md); the stateless/stateful wording of [ADR 0001](docs/adr/0001-adr-all-in-on-cloudflare-2026-07-22.md)'s 2026-08-04 amendment no longer decides). A provider promises only that a project can *start* on a different vendor. It promises no migration of data already written. The one-file rule covers the *runtime* surface only: a provider that needs a Workers binding may carry several descriptor patches, and it registers any [handler set](#handler-set) through `apps/api/src/worker.ts`, never through the deploy tooling.
_Taxonomy wart, on purpose: a provider module is typed `saasaloy:feature`, because `registry-item.schema.json` constrains `type` to `saasaloy:capability | saasaloy:feature`. It isn't a feature in the sense above — it adds no user-facing behavior. A third tier would be a descriptor-format change, and one wart is cheaper than that._

### Idempotency key
A caller-chosen string that names one sms or email send, `SmsMessage.idempotencyKey` ([ADR 0078](docs/adr/0078-adr-an-sms-send-carries-an-optional-idempotency-key-2026-12-16.md)) or `EmailMessage.idempotencyKey` ([ADR 0083](docs/adr/0083-adr-an-email-send-carries-an-optional-idempotency-key-2026-12-26.md)), so a vendor that deduplicates on it sends once however many times the same call is retried. It is optional, and the core passes it unchanged. `sms-growaloy`, `email-resend`, `email-reloop` and `email-plunk` send it to their vendor; the other providers ignore it, and a retry there can deliver twice. In `sms`, only a caller key makes an ambiguous failure (a timeout, a 5xx) `retryable: true`; in `email` such a failure is retryable with or without a key. A key the provider makes up itself gives no retry safety. Make it from the event (`order-<id>-shipped`, one UUID per login-code request) and never from an OTP code or a hash of one.
_Avoid: dedupe id, request id._

### Delivery check
One question to an sms provider about a message it already sent: `createSms(env).status(messageId)`, which answers an `SmsDeliveryReport` with a status of `delivered`, `sent`, `pending`, `rejected` or `unknown` ([ADR 0079](docs/adr/0079-adr-an-sms-provider-may-answer-a-delivery-status-lookup-2026-12-22.md)). It is a report, not a send: it never throws, and every failure to get a trusted answer is `unknown` with a `reason`. The `status?` method on `SmsProvider` is optional, and a provider without it answers `unknown` (`unsupported`). `sms-growaloy` is the only provider that has one.
_Avoid: delivery receipt, DLR (a receipt is a push from the vendor; a check is a pull)._

### Driver module
A module supplying **one of several mutually exclusive implementations of a capability whose records the project owns**: the API-key owners `api-keys-organization` and `api-keys-user` ([ADR 0055](docs/adr/0055-adr-an-api-key-owner-is-a-driver-chosen-at-add-time-2026-10-22.md)). The deciding difference from a [provider module](#provider-module) is a file one: a driver **writes** files at paths its sibling also writes (each API-key owner ships `plugins/api-key.ts` at one fixed path, plus the schema and every file that reads the owner column), where a provider **adds** one file to `providers/` and replaces none ([ADR 0037](docs/adr/0037-adr-an-alternate-implementation-that-adds-one-file-is-a-provider-2026-09-08.md)). Two drivers write the same paths, so they cannot coexist in one build, and that is what `conflictsWith` enforces. And unlike a provider, **exactly one** is ever installed, never zero and never two. Both halves are declared in descriptors and enforced by `saasaloy add`, never selected by a runtime env var: each driver names its siblings in `conflictsWith`, and the capability names its drivers in `requiresOneOf` so the core cannot land without one ([ADR 0026](docs/adr/0026-adr-database-driver-split-2026-08-28.md) and its 2026-08-31 amendment). `database-postgres` keeps the driver shape with no sibling: `database` names it alone in `requiresOneOf`, and it writes `src/client.ts`, `drizzle.config.ts` and `tsconfig.json` of `packages/db`, which the core leaves to it ([ADR 0065](docs/adr/0065-adr-postgres-is-the-only-sql-dialect-2026-11-20.md)). A `requiresOneOf` list with one option is no choice, so `saasaloy add` adds that option with no question and prints one line that names it; a list of two or more asks on a terminal and refuses without one, and `--with` answers it. `update` never adds a module for a requirement (plan 0119).
_Avoid: adapter, dialect module. A driver is typed `saasaloy:feature` for the same schema reason a provider is._

### Backend (development database)
Where a developer's own Postgres runs while `pnpm db:setup` prepares it: `docker` (the container the root `compose.yaml` defines), `server` (the host the existing `DATABASE_URL` names) or `neon` (a temporary neon.new database). A flag picks one on first run, the [state block](#state-block) remembers it, and `--reset` switches. One file per backend lives in `packages/db/scripts/backends/` ([ADR 0042](docs/adr/0042-adr-the-db-lifecycle-commands-belong-to-the-drivers-2026-09-20.md)).
_Avoid: provider. A [provider module](#provider-module) is a registry module a `<CAP>_PROVIDER` env var selects inside the Worker; a backend adds nothing to the registry, nothing at runtime reads it, and two developers on one repo may sit on different ones._

### State block
The run of comment lines `db:setup` writes to `apps/api/.env.db`, naming the [backend](#backend-development-database), the database, when it was created and, on neon.new, when it expires. It sits beside `apps/api/.env` rather than inside it, because `pnpm env:setup` rebuilds that file and keeps no comment it did not write; `DATABASE_URL` survives the rebuild as a checkout-owned key. It is what makes `db:drop` safe: a `DATABASE_URL` the block does not vouch for is refused rather than dropped. A block is inferred from a bare `DATABASE_URL` only when the URL names this checkout's own database, so the main checkout's URL that `pnpm env:setup` copies into a new worktree never becomes that worktree's drop target. `db:drop` drops the named database and its `<database>_test` on the same server. The Postgres driver writes one.
_Avoid: lock file, manifest. Nothing machine-owned at the repo root records it, and it is per checkout, never committed._

### Database mapping
The JSON comment `db:setup` and the Postgres test setup write on each development and test database with `COMMENT ON DATABASE`: `{"saasaloy":1,"prefix":…,"branch":…,"worktree":…,"clone":…}`. The prefix names the project, because the name guard alone lets `shop_dev` see the databases of a project whose prefix is `shop_dev_tools_dev`; prune keeps a database another project mapped. The clone id is a short SHA-1 of the hostname and the absolute git common dir, so every worktree of one clone shares it and a second clone differs. `pnpm db:prune` reads it to decide whether a database's branch is closed: absent from every local and remote ref for this clone, a merged pull request for another clone. A database with no mapping is skipped unless `--include-unmapped`. A comment rather than a table, so the project's drizzle schema never sees it.
_Avoid: database tag, metadata table. It lives on the server beside the database, not in the [state block](#state-block), because prune must read it after the worktree is gone._

### Convention-based extension point
An auto-discovery folder or barrel a module drops into without patching another module's internals — `database`'s schema barrel. These are what make granular modules safe. Two of them are gone: `api`'s `routes/` became a [registration table](#registration-table) ([ADR 0028](docs/adr/0028-adr-routes-register-by-chained-route-patch-2026-08-28.md)), and `apps/web`'s `sections/*.astro` glob became a [block](#block) plus a manual [wire-up](#wire-up) ([ADR 0030](docs/adr/0030-adr-module-ui-ships-as-a-ui-package-block-2026-09-02.md)). Both went for the same kind of reason: a scan buys authoring convenience and gives the consumer nothing it can name — a type in one case, a position in the other.
_Avoid: extension hook._

### Registration table
A list that names its entries **statically**, so a type can be derived from it: the api's `.route()` chain, a capability's `providers` array. The module that owns it declares it in `registry-item.json` under `tables` as `{ id, file, shape }`, and the base declares its own in `_saasaloy-base.json`. The [render](#render) writes each table as a [`generated`](#file-class) file named `<name>.generated.ts` beside the file that used it, exported under the camelCase of its id (`email.providers` is `emailProviders`). The shape is `calls` (`[a(), b()]`), `objects` (`[{ … }]`, typed `T[]` when the table names a `type`), `routes` (a function such as `apiRoutes(app)` that chains `.route(path, router)` onto the app it takes) or `nav` (`[{ area, group, …row, icon }] as const`). The file the owner keeps imports the export and spreads it: the owning module's inline entries first, then the spread, then the owner's own entries. A module registers by a [table row](#table-row), so a render without the module has no row for it. The opposite of a [convention-based extension point](#convention-based-extension-point): a scan needs no row and yields no type, a table needs a row and yields one ([ADR 0028](docs/adr/0028-adr-routes-register-by-chained-route-patch-2026-08-28.md), plan 0116 Phase 7).
_Avoid: route manifest, registry (that is a [registry source](#registry-source)), table patch (the four table patch kinds are deleted)._

### Table row
One item a module adds to a [registration table](#registration-table), declared in its `registry-item.json` under `entries` with the `table` id. The shape of the table decides the other fields: `call` and `import` for `calls`, `entry` for `objects`, `path`, `call` and `import` for `routes`, and `area`, `group`, `entry` and the icon as `import` for `nav`. `order` sorts the rows, 1000 when absent, then the module name; one module's rows keep their descriptor order. `when` gates a row like any [conditional entry](#conditional-entry-when). A row that repeats the call, the path or the nav target of an earlier row is written once.
_Avoid: entry patch, registration patch. A row is data the render prints, not an edit to a file._

### Handler set
An object a [provider module](#provider-module) contributes to the `worker.handlers` [registration table](#registration-table) (`apps/api/src/worker.generated.ts`), carrying the non-`fetch` Worker entry points it needs: `queue` for a Queues consumer, `scheduled` for a Cron Trigger. `worker.ts` is the wrangler `main`; its local `defineWorker` call spreads `workerHandlers` and merges every registered set into the object the Worker exports, and `apps/api/src/index.ts` stays the Hono app with `export default app`. A set gates on its capability's `<CAP>_PROVIDER` and returns early when another provider is selected ([ADR 0033](docs/adr/0033-adr-transient-state-capabilities-take-providers-2026-09-08.md)).
_Avoid: worker export, entry point — the entry is `worker.ts` itself, a handler set is one contribution to it._

### Job
A unit of work the `queue` capability runs outside the request: a name, an optional payload schema, and a handler, declared once with `defineJob` and registered in the `queue.jobs` [registration table](#registration-table). A caller enqueues it by name and never learns which provider carries it. A job declared `durable: true` runs as ordered steps with `ctx.step` and `ctx.sleep` between them.
_Avoid: task, worker, background job._

### Schedule
A named binding of a five-field cron expression to a [job](#job), declared with `defineSchedule` in code and registered in the `queue.schedules` table. A feature never patches `wrangler.jsonc` for one: `queue-cloudflare` installs a single `* * * * *` trigger, and its [handler set](#handler-set) matches every schedule against the tick truncated to the minute and enqueues the due ones. The tick enqueues, it never runs a job inline, so a scheduled run gets the same retries and dead-letter path as any other.
_Avoid: cron job, timer — `cron` is the expression, a schedule is the registered pairing._

### Plan
A named tier of the product, declared in code in `packages/subscription/src/plans.ts` with `definePlans`: an `id`, a display `name`, `features` (booleans), `limits` (numbers), an optional `trialDays`, and either `providerIds` mapping a provider name to its price ids per interval, or a `price` per interval with `renewal: "payment"` for a plan that takes a [renewal payment](#renewal-payment). The list is the single source for both the [entitlement](#entitlement) answer and the provider's own price mapping — `subscription-stripe` reads `providerIds.stripe.monthly` as the price id and `trialDays` as the free-trial length. Exactly one plan is the default: it carries neither `providerIds` nor a `price`, and it is what a subject with no live [subscription](#subscription) resolves to. There is no plan table and no seed step. The landing page's `pricing-table` [block](#block) keeps its own copy in `content/landing.ts` and is kept in step by hand.
_Avoid: tier, package, product — a Stripe product is the vendor's object, a plan is the project's. A boolean in `features` is a **plan feature**, never a feature flag; a [flag](#flag) is an operator's switch and answers a different question._

### Subscription
One row of `subscriptions`: a [billable subject](#billable-subject)'s relationship to a [plan](#plan) as the payment provider currently reports it. Vendor-blind by construction — the vendor appears only in provider ids (`providerSubscriptionId`, `providerCustomerId`, `providerScheduleId`) — with a normalized `status` (`trialing`, `active`, `past_due`, `canceled`, `unpaid`, `incomplete`, `paused`) and two core-only columns the vendor knows nothing about, `lockedAt` and `reminderSentAt`. A subject has at most one **live** subscription at a time; older rows stay as history. Every write comes from a webhook the vendor sent, never from a route ([ADR 0034](docs/adr/0034-adr-billing-tables-are-a-projection-of-the-vendors-record-2026-09-08.md)).
_Avoid: membership, licence. A Better Auth `subscription` model is the plugin's name for the same row, mapped onto this one._

### Renewal payment
A [payment](#payment) that buys the next period of a [subscription](#subscription) whose vendor has no subscription object. One `subscription_renewals` row holds the quote (plan, interval, price, due date) and the payment references it with `reference_type = "subscription"`. It applies to a row only when the plan sets `renewal: "payment"` and the provider that wrote the row sets `renewsByPayment`. A successful one extends the period by one interval, once, through `applyEvent`; one that arrives after the plan changed or the subscription ended is `refused` and staff refund it ([ADR 0084](docs/adr/0084-adr-a-subscription-renewal-is-its-own-row-and-the-core-owns-the-paid-period-2026-12-26.md)).

### Billable subject
Who the bill is addressed to: an opaque `{ referenceId, customerType }` pair that `packages/subscription/src/subject.ts` resolves from the request and authorizes. The default bills the user, so `customerType` is `"user"` and `referenceId` is the user id. Nothing else in the capability — no route, no job, no entitlement check — reads the subject's shape, so a project that bills organizations instead replaces this one file.
_Avoid: customer, account, owner. The customer is the vendor's object, reached through `providerCustomerId`._

### Entitlement
The answer to "may this [billable subject](#billable-subject) do this", derived from its live [subscription](#subscription)'s [plan](#plan) and never stored: `hasFeature(name)` for a boolean, `limit(name)` for a number, `currentPlan()` for the plan itself. The `subscription` module owns them in `packages/subscription/src/entitlements.ts`, reads the [projection table](#projection-table) and the plan file, memoizes the resolved plan per request, and falls back to the default plan for a subject with no live row, a `lockedAt` row, or a project with no subscription provider installed at all. `requireFeature(name)` is the route middleware over the same answer and returns HTTP 402 naming the feature.
_Avoid: permission, role — those are auth's, and they answer "who are you", not "what did you pay for"._

### Projection table
A table the project owns, queries and migrates whose rows are a **copy** of a record some vendor holds: `subscriptions` and `subscription_events` are the first two. It is written only by the webhook path, keyed by the vendor's own ids, and rebuildable by replaying events, which is why the capability that owns it still takes [provider modules](#provider-module) — [ADR 0033](docs/adr/0033-adr-transient-state-capabilities-take-providers-2026-09-08.md)'s first question says drivers, its second says providers, and the second wins because a vendor swap re-subscribes customers instead of moving rows ([ADR 0034](docs/adr/0034-adr-billing-tables-are-a-projection-of-the-vendors-record-2026-09-08.md)).
_Avoid: cache, mirror. A cache may be dropped without consequence; a projection is queried on every request and is rebuilt from the vendor, not from the project._

### Payment
One row of `payments`: a one-time payment linked to an app record through an opaque `reference_type` and `reference_id`, plus a nullable `user_id`. Unlike a [projection table](#projection-table) row it is the record itself, because a manual payment has no vendor record, so an app reads it by reference rather than trusting a flag of its own. Its `status` is `pending`, `submitted`, `successful`, `failed` or `cancelled`; every change appends a `payment_events` row, and refunds are `payment_refunds` rows, never a status. The `payment` capability takes [provider modules](#provider-module), and `PAYMENT_PROVIDER` is a comma list: `create({ method })` stores the first listed provider that offers the method, and every later call on the payment goes to that provider ([ADR 0045](docs/adr/0045-adr-billing-becomes-subscription-and-one-time-payments-get-a-payment-capability-2026-10-20.md)).

### Table name
The SQL name of a table a module or project ships, always plural snake_case: `users`, `feature_flag_overrides`, `waitlist_entries`. The Drizzle **export key** is the camelCase form of the same plural, a column stays singular (`user_id`), and an index starts with its table name. Better Auth's tables follow the rule because `drizzleAdapter` runs with `usePlural: true`, which looks each model up by `<model>s` export key and appends that `s` to a plugin's custom `modelName` too ([ADR 0038](docs/adr/0038-adr-table-names-are-plural-snake-case-2026-09-12.md)).
_Avoid: model name for the SQL name. A model name is Better Auth's key (`user`, `apikey`); the export key and the table name are the project's._

### Seed slice
The example rows for **one table**, in one file under `packages/db/src/seed/slices/`, named after the table in kebab-case. `defineSlice(table, { rows })` keys each row by a slug, and the slug makes the row's id: `seedId("<table>", "<slug>")`, a UUIDv5, which another slice writes to point at the row. `pnpm db:seed` upserts every row on the table's primary key, or on the unique `key` a slice names when the database generates the primary key. A module that ships a table ships its slice, and a slice holds one row for each state the UI shows differently ([plan 0072](docs/plans/0072-plan-seed-system-2026-10-20.md)).
_Avoid: fixture, seed file, factory. A fixture suggests test-only data, and a factory makes random rows; a slice is hand-written, read by both `db:seed` and the route test harness, and keyed to one table._

### Flow
One user-visible path through a running project, driven end to end in a real browser by the `e2e` capability's Playwright suite. The base flows are `health`, `waitlist`, `admin-login` and `admin-unauthenticated`, and they live in `modules/e2e/files/specs/`. A flow crosses modules on purpose: the waitlist one touches `web`, `waitlist`, `api`, `database` and a driver ([ADR 0051](docs/adr/0051-adr-the-e2e-capability-gates-flows-on-installed-modules-2026-10-23.md)). A feature module ships its own flow as `files/e2e/<module>-<journey>.spec.ts`, gated by `when: { installed: ["e2e"] }`, and a journey that crosses three or more modules stays in `modules/e2e` ([ADR 0054](docs/adr/0054-adr-when-gates-optional-entries-and-feature-modules-own-their-journeys-2026-10-23.md)).
_Avoid: scenario, test case. A flow is a whole path through running apps; a unit test covers one function under Vitest and is not a flow._

### Spec tag
The Playwright tag a flow declares the modules it needs with: `test.describe("admin login", { tag: ["@admin", "@auth"] }, …)`. `playwright.config.ts` reads `installed` from `saasaloy.json` and turns every tag whose module is absent into `grepInvert`, so a flow for a module the project does not have is **never collected**, rather than skipped at run time on a 404. Every tag is a module name and nothing else; the base app has none, because it is always present. `scripts/e2e-tags.test.ts` asserts each one still names a real directory under `modules/` ([ADR 0051](docs/adr/0051-adr-the-e2e-capability-gates-flows-on-installed-modules-2026-10-23.md)).
_Avoid: label, marker. And never "skip" for what a tag does: a skip is a run-time decision that reports green on a broken route, which is the failure the tag exists to prevent._

### Config
The channel for a value a project checks into its repo and ships identically to every environment: the product name, the locale, a role string. It is `@repo/config` in the base template, a frozen plain object read with a plain import, with zero runtime dependencies and no imports of its own. Its counterpart is `env`, which owns values the platform supplies per deployment, secret or not. The test a value takes is two deployments of the *same* project: if the value can differ between them it is `env` ([ADR 0039](docs/adr/0039-adr-env-owns-per-deployment-values-config-owns-checked-in-ones-2026-09-20.md), [ADR 0052](docs/adr/0052-adr-config-owns-checked-in-values-and-env-owns-per-deployment-ones-2026-09-20.md)). `config` takes neither [providers](#provider-module) nor [drivers](#driver-module), because it wraps no external service.
_Avoid: settings, constants, app config for the object; `config` for a module descriptor (`registry-item.json`) or for `saasaloy.json`._

### Section
One capability's contribution to [config](#config): a keyed object declared with `defineSection("<key>", { … })` in `packages/config/src/sections/<key>.ts`, registered by a [table row](#table-row) in the `config.sections` table, which `defineSections` spreads. The key is the module name, flat and unique — `saasaloy add` refuses two modules claiming one, naming both. A section file lives in `packages/config` rather than in the capability, so the config package stays the leaf everything may import, and it reaches its helper by subpath (`@repo/config/define`).
_Avoid: namespace, group. A section never reads another section._

### Project override
`packages/config/src/project.ts`, the one file in `packages/config` a project owner is expected to edit, and a [`once`](#file-class) file, so `saasaloy update` never rewrites it ([ADR 0067](docs/adr/0067-adr-a-rendered-file-is-generated-merged-or-written-once-2026-11-20.md)). It is typed as a partial of the composed shape, so a key no installed [section](#section) defines fails `typecheck`. The merge is one level below the section: a leaf value is replaced, a nested record or an array is replaced whole.
_Avoid: local config, overrides file, user config._

## Environment values

### Service
A workspace that reads a `.env` at runtime or at build time: `api`, `web`, `admin`, `app`. The name is the workspace directory, not the module that installed it. One service has no workspace and no file: `deploy` holds the Cloudflare credentials `pnpm deploy:production` loads in memory, and `env:setup` writes nothing for it. `packages/env/src/services.ts` holds the list and spreads the `env.services` [registration table](#registration-table) from `services.generated.ts`; the base seeds the `web` and `deploy` rows inline and the `api`, `admin` and `app` modules each add their own [table row](#table-row).
_Avoid: "app" as a word for any service: `app` is the name of one service, the customer SPA at `apps/app`. `deploy` is a service and is not an app, and `packages/*` holds no service at all._

### Key list
`packages/env/.env.example`, the project's one tracked file naming every environment key. `saasaloy add` generates it from the installed descriptors' `envVars`, grouped under a `# @services` line per distinct set of readers. It replaced `apps/api/.dev.vars.example` and every per-workspace example ([ADR 0040](docs/adr/0040-adr-a-scaffolded-project-writes-env-never-dev-vars-2026-09-20.md)).
_Avoid: env file for this one. The key list is tracked and holds local defaults; a `.env` is gitignored and holds values._

### Value source
Where `pnpm env:setup` gets its values, selected by `ENV_SOURCE`. The built-in `local` source reads the gitignored `packages/env/.env` that `saasaloy env` prompts into; `saasaloy add env-infisical` registers a second. A source that does not answer at all is *unreachable*, and `env:setup` may then keep files that are already complete; a refusal the source answered with always fails.

### Checkout-owned key
A key listed in `CHECKOUT_OWNED_KEYS` whose value on disk survives every `pnpm env:setup`, whoever wrote it. A per-branch `DATABASE_URL` is the case it exists for. `packages/env` never learns what a database is, only that some key is the checkout's to set.

### Conditional key
A key that may stay blank unless a `<CAP>_PROVIDER` key selects a named provider, such as `PLUNK_API_KEY` while `EMAIL_PROVIDER=plunk`. The descriptor declares the condition in `envRequiredWhen` and the [preset](#preset) in `requiredWhen`, and the [key list](#key-list) carries it as a `# @required-when` line above the key. `pnpm env:setup`, the deploy check and `createEnv` read the same condition ([ADR 0070](docs/adr/0070-adr-a-provider-key-is-required-only-while-its-provider-is-selected-2026-11-24.md)).
_Avoid: optional key for this. An optional key carries `# Blank on purpose` and may always stay blank._

### Preset
A capability package's `src/env-preset.ts`: the `definePreset` call naming the keys that package reads, with a schema and a description for each. A service's `env.ts` folds the presets it installed into one `createEnv` (the api spreads the `api.envPresets` table), and a provider module adds its own preset as a [table row](#table-row) in the capability's `<cap>.envPresets` table. `scripts/env-presets.test.ts` fails when a preset and its descriptor's `envVars` disagree.
_Avoid: schema for this. The schema is one key's validator; the preset is the set._

## Production deploy

### Deploy target
A row in `DEPLOY_TARGETS` in a project's `packages/tooling/src/targets.ts`: `{ service, order }`, one per Worker that `pnpm deploy:production` uploads, lowest `order` first. The base seeds `web` (30) inline, and the api, admin and app modules add `api` (10), `admin` (20) and `app` (25) as [table rows](#table-row) of the `tooling.deployTargets` [registration table](#registration-table) in `targets.generated.ts`, each with a row `order` equal to its object's `order`, so a frontend never goes live ahead of the api route it calls. A workspace under `apps/` with a `wrangler.jsonc` and a `deploy` script but no row stops the deploy, which names it ([ADR 0048](docs/adr/0048-adr-production-deploy-is-gated-ordered-and-tagged-2026-10-23.md)).
_Avoid: "app" as a word for any deploy target: `app` names one of them. A deploy target is a [service](#service) that has a Worker; the `deploy` service has none._

### Smoke check
A row in `SMOKE_CHECKS` in the same file: `{ id, service, path, status, body? }`, keyed by `id`. After every Worker is live, the deploy requests the path on each custom domain of the service (a `routes[]` entry with `custom_domain: true` in its `wrangler.jsonc`) and expects that status and body, three tries 5 seconds apart. A service with no custom domain gets no smoke check, and the run says so. A failed smoke check means no [deploy tag](#deploy-tag).
_Avoid: health check, which names the api's `/health` route. That route is one thing a smoke check can request._

### Deploy tag
The annotated git tag `pnpm deploy:production` pushes after every gate, Worker and smoke check passed: the prefix from `packages/tooling/src/deploy.config.ts` (`deploy-` by default) and the UTC time, `deploy-20261023-1430`. The newest one is the commit that is live. A hotfix branch starts from it, and the migration gate counts the migration files changed since it. `--only` and a failed smoke check write none. Never move or delete one.
_Avoid: [release tag](#release-tag). A release tag names a version; a deploy tag records what went live and when._

### Release
One run of `pnpm release` in a project: the root `package.json` version goes up, `CHANGELOG.md` gets an entry from the Conventional Commits since the last [release tag](#release-tag), and the commit `chore(release): v<version>` gets a release tag, a push and a GitHub Release. It runs before `pnpm deploy:production`, never instead of it, and it takes the same branch list. The first release is `0.1.0`, and below 1.0 a breaking change bumps the minor ([ADR 0049](docs/adr/0049-adr-a-release-names-each-production-deploy-2026-10-23.md)).
_Avoid: deploy, for this. A release changes the repository and GitHub; only a deploy puts code live. Avoid publish too: nothing goes to npm._

### Release tag
The annotated `v<version>` tag a [release](#release) puts on its commit, with the prefix from the `release` block of `packages/tooling/src/deploy.config.ts`. The deploy names the release tag on HEAD in its output and in the [deploy tag](#deploy-tag) message, and warns when HEAD has none. Never move or delete one.
_Avoid: version tag, and deploy tag for this._

## Object storage

### Object
A blob of bytes plus its metadata, held by whichever [provider module](#provider-module) `STORAGE_PROVIDER` selects and addressed by its [object key](#object-key). The `storage` capability moves objects and knows nothing else about them: no row, no owner, no tenant. The **record** of an object is a separate thing, a `storage_objects` row the `file-uploads` feature owns and reads only through `@db/repositories/objects.ts` ([ADR 0037](docs/adr/0037-adr-an-alternate-implementation-that-adds-one-file-is-a-provider-2026-09-08.md)). The two can disagree, which is why `complete` verifies the object's real size against the row, and why deleting a record is a three-state soft delete rather than one write.
_Avoid: file (that is the user's word for the record), blob, asset._

### Object key
The full path an [object](#object) is stored under, always built by `buildKey({ tenantId, scope, id, filename })` into `t/<tenantId>/<scope>/<id>/<filename>`. A caller passes parts and never a path, so no route can write outside its tenant prefix and no filename can traverse; a key failing the pattern raises `StorageError` with code `invalid_key`. The per-object `id` in the middle is what lets a tenant re-upload a filename whose earlier record is soft-deleted.
_Avoid: path, filename, object name._

### Upload target
What `createUploadUrl` returns: `{ url, method, headers, expiresAt, direct }`, everything a client needs to PUT one object once. `direct: true` is a [presigned](#presign) vendor URL the browser writes to without touching the Worker. `direct: false` is a URL to the `/storage` proxy route the `storage` module adds to `apps/api`, which streams the body through the binding. The caller does the same PUT either way, which is what lets `storage-memory` and an R2 bucket with no API token both work. `createDownloadUrl` returns the mirror of it. A target expires in 5 minutes for upload and 1 hour for download, and `expiresIn` is clamped at 24 hours.
_Avoid: signed URL (that is only the `direct: true` case), upload link._

### Presign
Signing a vendor URL so the holder can read or write one object for a fixed window with no further credential — `aws4fetch` with `signQuery: true` against R2's S3-compatible endpoint. It is an **optional** contract method: a provider that cannot presign returns nothing and the core issues a proxy [upload target](#upload-target) instead. `storage-cloudflare` presigns only when all four R2 API variables are set, because the R2 Workers binding reads and writes but cannot sign. A presigned URL is a bearer credential that cannot be revoked before it expires, and it cannot enforce a byte cap, so `complete` checks the real size and deletes an oversize object.
_Avoid: signed request, pre-signed (one word, no hyphen)._

## Tenancy & authorization

### Tenant
The organization one request acts for, plus the [principal](#principal) that asked, resolved once per request by `requireTenant(c)` in `packages/auth/src/tenant.ts`. It is the only source of a [`TenantId`](#tenantid), and a route reads `organizationId` off it to scope every query. A caller who belongs to no organization gets HTTP 403 with the message `no active organization`; there is no unscoped fallback.
_Avoid: workspace, account, customer. The row is an `organization`, and the resolved pair is a tenant._

### `TenantId`
An organization id that has been through `requireTenant`. It is a `string` at runtime and a branded distinct type at compile time, minted only by `asTenantId` in `packages/db/src/tenant.ts`. A slug, a user id, or an `x-organization-id` header value the route read itself does not fit, which is what stops a request body from choosing its own tenant.

### Principal
Who a request is acting as inside a tenant, in one of three kinds: `superadmin`, `member`, or `apiKey`. A `member` and an `apiKey` each carry the resolved statements they hold; a `superadmin` carries none, because `can()` answers true for that kind before it reads any. `GET /tenant` returns the principal, so a screen runs the same `can()` the api runs. Outside tenancy, `api-keys-user` has its own [user principal](#user-principal).
_Avoid: actor, subject, identity._

### User principal
Who a request acts as when `api-keys-user` is installed: `{ kind: "user" }` from a session, or `{ kind: "apiKey", keyId, statements }` from a key the user owns, returned with the `userId` by `requireCaller(c)` in `packages/auth/src/caller.ts`. It sits outside tenancy: no organization, no `TenantId`, and no `can()`. `requireScope` checks a key's statements and passes a user.
_Avoid: owner (an organization base role), tenant principal._

### Key vocabulary
The resource-and-action pairs a user-owned key may carry, declared by the project in `API_KEY_SCOPES` in `packages/auth/src/api-key-scopes.ts`. It is the ceiling at issue time, the user-mode stand-in for the creator's statements ([ADR 0055](docs/adr/0055-adr-an-api-key-owner-is-a-driver-chosen-at-add-time-2026-10-22.md)).
_Avoid: key permissions (that is the `permissions` column a key holds), scope list._

### Statement
One resource mapped to the actions allowed on it, such as `project: ["create", "read"]`. The vocabulary is declared in `packages/auth/src/access.ts`, and a role or an API key carries a resolved set of statements.
_Avoid: permission entry, grant._

### Credential resolver
A module's answer to "this request carries my kind of credential, and here is the [tenant](#tenant) it resolves to". It is an entry in the `tenantResolvers` [registration table](#registration-table) in `packages/auth/src/tenant.ts`, with a synchronous `claims(headers)` and an async `resolve(c)`. `claims` asks whether the credential is mine, never whether it is valid: once a resolver claims a request, `resolve` either returns a tenant or throws, and the session cookie is never consulted. That is what stops a revoked API key from falling back to a cookie riding along with it. `api-keys-organization` registers the one resolver that ships, for `Authorization: Bearer`. `api-keys-user` has no resolver table and reads the bearer header in `requireCaller`.
_Avoid: auth strategy, credential provider (a [provider module](#provider-module) is a different thing)._

### Permissions
The role-based access control (RBAC) model this project runs: the resource-and-action vocabulary in `packages/auth/src/access.ts`, the [base roles](#base-role) and [custom roles](#custom-role) built from it, the pure `can(principal, permissions)` rule, and the `requirePermission(c, permissions)` gate a route throws on. `teams` ships the vocabulary, the rule and the lock, because it owns the `organization_roles` table; `multitenant` ships the gate and the `/roles` screen, because it owns the request path.
_Avoid: authorization (that also covers the site roles under [`superadmin` against `admin`](#superadmin-against-admin)), ACL, `rbac` as a module name._

### Base role
One of the three organization roles this project declares in `packages/auth/src/access.ts`: `owner`, `admin`, `member`. Their statements are compiled in, so an operator cannot rename, re-scope or delete one. `roleLockGuard`, which ships with `teams`, refuses `create-role`, `update-role` and `delete-role` on any of the three names, whatever permission the caller holds.
_Avoid: default role, built-in role._

### Custom role
An organization role an operator creates at runtime, stored as an `organization_roles` row and resolved by `loadStatements` alongside the base roles. It carries only statements declared in `access.ts`, so a custom role can narrow or recombine the vocabulary and never extend it. Deleting one is refused while a member still holds it.

### `superadmin` against `admin`
Two site roles, ranked. `admin` is the site operator; `superadmin` is the one role above it, the only one that may change an account in the [admin group](#admin-app-role) (the [rank guard](#rank-guard)), and the only one that crosses organizations, by sending `x-organization-id` on the admin session. Both are named in the Better Auth admin plugin's `adminRoles`, so the plugin's own endpoints admit either. Neither grants anything *inside* a tenant on its own: a site `admin` is an ordinary member on every tenant route, and only a `superadmin` short-circuits `can()`. No sign-up is promoted: the first `superadmin` comes from the seed in development, from `pnpm db:prod:superadmin` on the production database.
_Avoid: root, owner (an organization [base role](#base-role) is called owner)._

### Client session
The session a client holds: a shopper, a customer, an app user. It comes from the `auth` instance at `/auth`, lives in the `client.session_token` cookie, and its `sessions` row carries `audience = 'client'`. Client sign-up is open, and a client's only site role is `user`. A request with no `x-auth-audience` header reads it ([ADR 0050](docs/adr/0050-adr-client-and-admin-sessions-are-two-auth-instances-2026-10-23.md)).
_Avoid: customer session, user session, shopper session._

### Admin session
The session the admin group holds, from the `adminAuth` instance at `/admin/auth`, in the `admin.session_token` cookie, with `audience = 'admin'`. It has no sign-up and opens only for an [admin-app role](#admin-app-role), so a client's email and password open no admin session. The admin app sends `x-auth-audience: admin`, and every `require*Admin*` gate reads this session whatever the header says. A browser can hold a client session and an admin session at once, and neither counts on the other side.
_Avoid: staff session, back-office session._

### Admin-app role
A role in `ADMIN_APP_ROLES`, the group list: who may sign in on the [admin session](#admin-session) and open the admin app, checked by `requireAdminApp`. It is a separate list from `ADMIN_ROLES`, the privilege list `requireAdmin` checks, though both hold `superadmin` and `admin` today. A project adds a `support` role to the group list only, so support opens the admin app and every `requireAdmin` route still refuses it.
_Avoid: staff role._

### Rank guard
The Better Auth plugin on the admin instance that keeps the admin group under `superadmin`. Before every `/admin/*` endpoint it asks `rankDenial()`: a caller who is not `superadmin` may not change an account that holds an [admin-app role](#admin-app-role), may not grant such a role, and may not call an `/admin/*` path its table does not name; nobody may take the role from the last `superadmin`; and impersonation is refused for everyone.
_Avoid: role hierarchy, admin lock._

## Registry & engine

### Engine
The code behind `init`, `add`, `remove`, `update` and `testing <mode>`: one operation, `apply(oldLock, newLock)`, in `packages/cli/src/engine/apply.ts`. It [renders](#render) the old lock and the new lock, compares each path with the disk, and picks one action for it: leave, write, delete, merge or report. `add X` puts X in the lock's `requested` list, `remove X` takes it out, and `update` moves the release. Every action is `--dry-run`/`--diff`-able ([ADR 0066](docs/adr/0066-adr-one-render-and-a-three-way-merge-replace-the-add-update-and-remove-engines-2026-11-20.md)).
_Avoid: applier, updater, remover (the three old engines it replaced); registry (that is a [registry source](#registry-source))._

### Render
The pure function `render({ payload, requested, options })` in `packages/cli/src/engine/render.ts`. It resolves the set, applies the `when` gates, copies the template and the module files to their targets, applies each patch as a transform in memory in one fixed order (dependency order, then module name), writes each [registration table](#registration-table) from its [table rows](#table-row), and returns each path with its bytes, [file class](#file-class), module and source path. It reads no disk and no network, so the same set gives the same bytes in any install order, and a remove is a render without the module.
_Avoid: apply a patch, reverse a patch. A patch has no inverse and needs none._

### File class
The one rule for each rendered path that says what a later run may do with it, decided in `packages/cli/src/engine/classes.ts` and recorded in the manifest ([ADR 0067](docs/adr/0067-adr-a-rendered-file-is-generated-merged-or-written-once-2026-11-20.md)):
- **`generated`**: the CLI writes it in full on every run. An owner edit refuses the run with exit `2`, and `--force` overwrites it.
- **`merged`**: a three-way merge of the old render, the new render and the disk, by line for text and by key for `package.json`, `wrangler.jsonc`, `tsconfig.json`, `turbo.json` and `saasaloy.json`.
- **`once`**: written when the path is new, then the project's. The base's `seedFiles` and `ownedFiles` and a module entry's `seed: true` all mean `once`. `update --merge <path>` merges one on request.

_Avoid: managed file (every tracked file has a class now), seed (say `once`), owned file (say `once`)._

### Owned file
Retired. A base file listed in `_saasaloy-base.json`'s `ownedFiles` (the blocks, the components, the styles, the layout) is a [`once`](#file-class) file. Four of them held a [registration table](#registration-table) (`packages/env/src/services.ts`, `packages/env/src/sources.ts`, `packages/tooling/src/targets.ts`, `packages/ui/src/blocks/navbar.tsx`); the tables now live in `generated` files beside them, and the four are `once` like the rest.

### Seed file
Retired. A base file in `_saasaloy-base.json`'s `seedFiles` (`README.md`, `apps/web/DESIGN.md`, the landing page and its copy) and a module entry marked `"seed": true` are both [`once`](#file-class) files. A module seed is still the extension point a module file imports from, at `apps/admin/src/extend/<name>.ts(x)` or `apps/api/src/extend/<name>.ts` ([ADR 0060](docs/adr/0060-adr-a-module-file-may-be-a-seed-written-once-2026-11-04.md)). A seed the template moved stays in `retiredSeedFiles`.

### Base of a merge
The render the CLI wrote last time, which a three-way merge compares the disk and the new render against. It is the render of the old lock from the [payload](#payload-cache) at the old ref, accepted only when its sha256 equals the manifest hash; otherwise the render at the record's own `version`, including a side rendered with another driver for a file a driver gates off. With no match, the merge writes two-way markers, as git writes for "both added" ([ADR 0068](docs/adr/0068-adr-a-merge-base-is-found-by-hash-in-a-user-cache-2026-11-20.md)).
_Avoid: base snapshot, base copy. No copy of the base lives in the project. "Base" alone means the [base](#base) template._

### Payload cache
The folder for each user that holds the base template and every module at one ref: `$XDG_CACHE_HOME/saasaloy/payload/<source>@<ref>/`, else `~/.cache/saasaloy/payload/<source>@<ref>/`, and `SAASALOY_CACHE_DIR` in tests. A fetch fills it, and a later run reads it. A run that needs a merge, with a cold cache and no network, refuses with exit `2`. The template at the running CLI's release is the one bundled in the CLI.
_Avoid: snapshot._

### Pending merge
A file the last run left with conflict markers, listed in the manifest's `pendingMerges`. The entry clears when no marker line remains in the file, so no flag records a resolution. While one still holds a marker line, `add`, `remove` and `update` refuse with exit `2`.
_Avoid: unresolved file, waiting merge._

### Conversion
What the first `update` of the new engine does to a project an older CLI wrote: it reads the version 1 manifest and lock, finds each file's [base](#base-of-a-merge) by its recorded hash across the lock's release, the old-engine releases 0.1.0 to 0.9.0 newest first, and the lock's module commits, and writes version 2 records. A file with no base becomes a file on both sides. Only `update` converts, on a clean tree, as one reviewable diff that `--abort` reverses.
_Avoid: migration (that word means a database migration), adoption._

### Registry source
Where the engine fetches descriptors from: a GitHub repo (`owner/repo`) by convention (`modules/<name>/registry-item.json` + `files/`), resolved to a commit SHA and fetched via giget into the [payload cache](#payload-cache). `SAASALOY_REGISTRY_DIR` points the engine at a local checkout for dev/offline. The repo *is* the registry — no build step, no committed index, no central submission.
_Avoid: registry server, registry service._

### Default registry
The built-in registry source (`mimukit/saasaloy`) a bare `saasaloy add <name>` resolves against, at the release tag of the CLI that runs. It moves as one release: `update` moves every default module together, and `add` refuses a `@ref` on it. An explicit `owner/repo/name` [module coordinate](#module-coordinate) targets a third-party registry instead.

### Module coordinate
How a module is addressed on the `saasaloy add` command line: `name` (default registry at the release tag of the CLI that runs, ADR 0062) | `owner/repo/name` | `owner/repo@ref/name` (pinned branch/tag/SHA) | `owner/repo` (no module ⇒ interactive picker over that repo). `name@ref` on the default registry is refused by `add`; `list @main` still reads `main`.

### `registry-item.json`
A module descriptor, shadcn-shaped: `files[]` (path → alias target), `dependsOn[]`, `dependencies[]` (npm), `patches`, and an `agent` block.

### Descriptor `agent` block
The descriptor field pinning the skill folder(s) a module ships: `{ "skills": ["skills/saasaloy-<name>"] }`.

### `saasaloy.json`
The consumer manifest in a generated project: the alias map plus the list of installed modules (which drives `dependsOn` resolution). The engine renders it and merges it by key, so the module aliases and `installed` stay true and an owner's own alias survives.

### `.saasaloy/manifest.json`
The record of each file the engine wrote, at version 2: per path its `module`, its source path `from`, its [file class](#file-class), the sha256 `hash` of the raw render (before Prettier, never the bytes on disk), and the `version` of the release that wrote that render. It also holds `pendingMerges`, `pendingNotes` and `doneNotes`. Base template files are entries owned by the `base` module. A tracked file the owner deleted keeps its record and stays deleted; `update --restore <path>` writes it again.
_Avoid: managed entry, adopted entry, tombstone. Version 2 has no `adopted`, `mergedWith` or `deleted` flag._

### Testing mode
The one value in `saasaloy.json` under `testing.mode` that says how much testing a project wants: `off`, `tests-after` or `tdd`. An absent key reads as `off`, so testing is opt-in. `off` ships no module test file; `tests-after` ships them and asks each change for its test; `tdd` ships them and asks for the test first. `init --testing=<mode>` sets it, and `saasaloy testing <mode>` changes it, rewriting the marked block in the root `AGENTS.md` in the same run. The base skill `saasaloy-testing` maps each kind of change to its test ([ADR 0053](docs/adr/0053-adr-one-testing-mode-in-saasaloy-json-and-a-marked-agents-md-block-2026-10-23.md)).
_Avoid: test level, TDD flag. There is one mode, never a separate TDD switch._

### `saasaloy-lock.json`
Machine-owned provenance at the consumer root: `requested`, the modules the owner asked for, and per installed module its [registry source](#registry-source) + ref + resolved commit **SHA** + resolved `dependsOn` graph, plus a `base` record that names the CLI release. The rest of the installed set derives from `requested`. The SHA *is* the integrity anchor that makes remote installs reproducible.
_Avoid: putting resolved SHAs in `saasaloy.json`._

### Journal
`.saasaloy/journal.json`, written before the first write of a run and removed after the manifest and the lock. A journal left behind marks an unfinished run: every later run refuses with exit `2` until `--abort` restores the files from the backup the run made before it wrote.
_Avoid: lock file (that is [`saasaloy-lock.json`](#saasaloy-lockjson)), re-run as recovery._

### File aliases
The descriptor's path targets: `@<name>` keys mapped to workspace paths in `saasaloy.json`. The base seeds `@web`, `@ui`, `@env` and `@config`, and each module [scaffold](#scaffold) adds its own, such as `@api` and `@db`.

### Ledger
The three files that record what Saasaloy wrote into a project: `.saasaloy/manifest.json`, `saasaloy.json` and `saasaloy-lock.json`. The engine writes the project first and the manifest and the lock last, so a run that stops halfway leaves the old ledger and a [journal](#journal).

### Scaffold
A descriptor's `scaffolds[]` entry: a new workspace a capability creates, with files relative to that workspace and the aliases it registers into `saasaloy.json` ([ADR 0013](docs/adr/0013-adr-module-dependency-ownership-and-scaffolds-files-split-2026-07-23.md)).

### Conditional entry (`when`)
A `files[]`, `scaffolds[].files[]`, `patches` or `entries` entry that ships **only while its condition holds**: `{ "testing": true }` needs a [testing mode](#testing-mode) other than `off`, `{ "installed": ["e2e"] }` needs every named module installed, and both keys together mean both. The [render](#render) writes every entry whose condition holds, so a condition that turns true later writes the entry on the next run. When a condition turns false, an unedited file is deleted and an edited one stays, untracked, with the one exception of `saasaloy testing off`, which keeps each gated test file and untracks it, so a mode change deletes nothing. `remove X` takes every entry whose `installed` names X. `untested` on a file entry gives the reason a file ships with no test, and `enablesTesting: true` on a descriptor turns an `off` project to `tests-after` when the module is added ([ADR 0054](docs/adr/0054-adr-when-gates-optional-entries-and-feature-modules-own-their-journeys-2026-10-23.md)).
_Avoid: optional file, test flag, backfill (the render writes a gated entry like any other)._

### Config-patch engine
The AST-codemod layer for the structural ~10% of edits: `magicast` for a Drizzle column and a const property, and `jsonc-parser` for `wrangler.jsonc` bindings and `package.json` entries. The patch kinds are `wrangler-binding`, `package-json-dependency`, `package-json-script`, `drizzle-column` and `const-property`. A [registration table](#registration-table) is not a patch: the four kinds that wrote one into a file the owner keeps (`plugin-array`, `const-array`, `chained-route`, `nav-entry`) are deleted. The [render](#render) uses the insert side of each codemod as a transform in memory.

### Update (`saasaloy update`)
The run that moves a project to the release of the CLI that runs, with every default-registry module and a third-party module to the tip of its recorded ref. It takes no module name; a staged update runs an older CLI with `pnpm dlx saasaloy@<version> update`. It needs a clean tree, merges each edited `merged` file three ways, and prints the [update report](#update-report) on stdout ([ADR 0066](docs/adr/0066-adr-one-render-and-a-three-way-merge-replace-the-add-update-and-remove-engines-2026-11-20.md)).
_Avoid: copy-in update, versioned-package update, `saasaloy update <module>`._

### Update report
The Markdown `saasaloy update` prints on stdout: the files with conflict markers, the `once` files that upstream changed, the files left deleted, the files kept and no longer tracked, the warnings, and the [update notes](#update-note), ending with a line that names `pnpm check`. It is text for an agent; the work is already on disk.
_Avoid: AI-assisted merge, the plan the old `update` printed (an agent no longer merges whole files from it)._

### Update note
A Markdown file of steps for a change that `saasaloy update` cannot make itself: an import in the owner's code, a moved stylesheet block, a port. It lives next to the code it describes, in `packages/cli/update-notes/` for the base and `modules/<name>/update-notes/` for a module, named `NNNN-<slug>.md`, with the parts `What update does`, `What update merges`, `What you do` and `Verify`. Its id is its path (`shell/0001-admin-kit-move`). `update` selects the notes for the project's version gap and prints them in the [update report](#update-report) ([ADR 0058](docs/adr/0058-adr-update-notes-ship-beside-their-code-and-ride-the-merge-plan-2026-10-30.md)).
_Avoid: migration (that word means a database migration), upgrade note, release note._

### Pending note
An [update note](#update-note) an applied `update` showed and nobody has marked done. It is recorded in `.saasaloy/manifest.json` under `pendingNotes`, repeats in every later update report, and keeps `update` at exit `3` until `saasaloy update --done <id>` clears it.

## AI-agent-native

### Agent-native project
A generated project that ships its agent context committed, so any agent tool opens it with context immediately — present on a fresh clone, no generation step.

### `AGENTS.md` / `CLAUDE.md`
Committed **static** base files carrying the fixed common project rules; `CLAUDE.md` is a one-line `@AGENTS.md` import. Neither is generated. The one exception is the marked testing block in `AGENTS.md`, whose text the CLI fills for the project's [testing mode](#testing-mode) ([ADR 0053](docs/adr/0053-adr-one-testing-mode-in-saasaloy-json-and-a-marked-agents-md-block-2026-10-23.md)).

### `DESIGN.md`
The committed design contract for one app, in that app's folder: `apps/web/DESIGN.md` for the web app. It pairs machine-readable tokens with the rationale and rules that agents use when they change UI. Each app with its own theme file in `packages/ui/src/styles/` has its own `DESIGN.md`.

### Base-shipped skill
Agent guidance copied by `init` because every generated project needs it. It differs from a module skill, which arrives only when `saasaloy add` installs its module.

### Token fingerprint
The first 12 hexadecimal characters of the SHA-256 hash for an app's theme file, recorded in that app's `DESIGN.md`: `packages/ui/src/styles/brand.css` for `apps/web/DESIGN.md`. A mismatch proves that the design contract can be stale without inspecting its prose.

### Module skill (skill folder)
A module's on-demand guidance, shipped as a Claude skill folder (`skills/saasaloy-<name>/SKILL.md`) that `saasaloy add` writes as committed files under `.agents/skills/saasaloy-<name>/`, links `.claude/skills/saasaloy-<name>` to it, and records both in the manifest ([ADR 0015](docs/adr/0015-adr-module-skills-agents-canonical-claude-symlink-2026-07-24.md)). Every module skill is **`saasaloy-`-prefixed** (folder and frontmatter `name` alike) so it never collides with a user's own installed skills.
_Avoid (superseded): agent fragment, `.agents/*.md` fragment, `saasaloy sync`. Avoid an unprefixed module skill name (`api` → use `saasaloy-api`)._

### Product brief
`docs/product-brief.md` in a generated project: what the product is, for whom, and in which language, written by the agent from the owner's answers in the `saasaloy-setup` interview. Its frontmatter holds the run settings, `autonomy` and `deploy`. Every other skill reads it instead of asking the owner again, and an unattended run requires a complete one; an answer the owner accepted at the read-back as thin is tagged `weak-accepted:` and counts as filled.
_Avoid: PRD._

### Product spec
`docs/product-spec.md` in a generated project: the product part of the `saasaloy-setup` interview. It holds the module picks, the database driver, one table for each entity (its fields, who may see it, its actions and its screens) in the owner's order, the wishes that are not in this build, and the steps left for the owner. Its headings are fixed by `product-spec-template.md` beside the setup skill. `saasaloy-build` makes one Feature pass and one commit for each entity.
_Avoid: PRD, data model._

### Unattended run
A build in which an agent works from a complete product brief that carries `autonomy: afk` in its frontmatter, and asks no question after it starts. The owner sets the flag by confirming the interview's read-back, and the build starts in the same session. It commits once per stage on `build/mvp`, never pushes, and records what it could not do in the build log ([ADR 0046](docs/adr/0046-adr-the-cli-runs-unattended-by-refusing-never-by-guessing-2026-10-21.md) is the CLI half).
_Avoid: AFK mode, autopilot. `afk` is only the field value._

### Build log
`docs/build-log.md` in a generated project: each stage of an unattended run, whose commit is found by its subject, what stopped the run under `## Blocked`, each step left for a person under `## Left for a human`, and the point where a new session resumes.
_Avoid: progress file, stop report._

### MVP bar
The list of checks an unattended run must pass to count as a finished local MVP, scored by the agent benchmark (`scripts/agent-bench.ts`). Plan 0074 defines the list, and plan 0109 adds three lines: the interview, each entity of the spec, and the preview. Since [ADR 0069](docs/adr/0069-adr-the-owner-approves-a-derived-module-list-not-a-fixed-mvp-set-2026-11-22.md) the build has no fixed module set, so a check of a module applies only when the approved spec lists that module.
_Avoid: done criteria._

### Module proposal
The list of modules the interview derives from the owner's answers, each with its reason or the pick that needs it, which the owner approves into the spec's `## Modules` table. The build installs that table and no other module. The rules are in `saasaloy-setup/module-triggers.md` ([ADR 0069](docs/adr/0069-adr-the-owner-approves-a-derived-module-list-not-a-fixed-mvp-set-2026-11-22.md)).
_Avoid: MVP set, module picks, capabilities question._

## Key-value, limits & flags

### Namespace
The owning segment at the front of every `kv` key, so two modules cannot collide on the same string. `buildKey({ namespace, parts })` joins the namespace and its parts with `:`, which is why neither a namespace nor a part may contain that character, and a built key over 512 bytes is refused with `invalid_key` rather than truncated. A namespace is a naming rule inside one store, not a second store: on Workers KV every namespaced key still lives in the one `KV` binding.
_Avoid: prefix, bucket, partition. Avoid using it for Cloudflare's own `kv_namespaces` binding entry, which is the store itself._

### Policy
A **named** rate limit registered in `packages/kv` through `definePolicy`, carrying the name and nothing else across the contract: `consume({ policy, key })` takes `"strict"`, never a number. The numbers live with the provider (`RL_<NAME>` entries under `ratelimits` in `wrangler.jsonc` on Cloudflare), because the Rate Limiting binding fixes its `limit` and `period` at config time and reports no count back. An unregistered policy name raises `not_supported`. The two halves can drift, so `saasaloy doctor` checks that every registered policy has a matching `RL_<NAME>` binding, by name only.
_Avoid: rule, tier, quota. A policy is not a counter; the contract has no `increment`._

### Flag
A named switch read through the typed `flag(key, { subjectId, tenantId })` helper, either boolean or a percentage rollout. The database is the source of truth and the KV document is a published copy: an admin toggle writes both, a reader never writes on a hit, and an isolate-local cache in front of KV means a change reaches a warm Worker in about 70 seconds. Resolution runs tenant override, then global row, then the default written in code. A percentage flag buckets a subject with a synchronous FNV-1a hash, so the same subject lands in the same bucket on every request.
_Avoid: toggle (that is the admin action), experiment, A/B test, plan feature (that is a [plan](#plan)'s boolean, bought rather than switched)._

### Kill switch
A [flag](#flag) under the `kill.` prefix that guards a whole integration rather than one feature's behaviour: `assertEnabled("payments")` throws while `kill.payments` is off, and returns while it is on. It exists so an operator can shut payments, AI or email off without a deploy.
_Avoid: circuit breaker, which trips itself on errors. A person turns a kill switch._

### Maintenance mode
The reserved `system.maintenance` [flag](#flag). While it is on, a normal request gets a custom 503 page, and an admin session plus a configured path list pass through, so the operator can still reach the app that turned it on.
_Avoid: downtime, outage. Maintenance mode is deliberate._

## AI

### `LanguageModelV4` contract
The model type the `ai` core hands out: `createAi(env).model(feature)` returns a `LanguageModelV4` from `@ai-sdk/provider`, which AI SDK 7, Mastra, Vercel `eve` and Cloudflare `agents` all take. The core and every [AI provider](#ai-provider) import it with `import type` only, so the core keeps zero runtime dependencies, and `scripts/ai-spec-imports.test.ts` fails on a value import ([ADR 0072](docs/adr/0072-adr-ai-frameworks-are-drivers-model-vendors-are-providers-2026-11-28.md)). Vercel controls the spec, so a V5 means a coordinated bump of the core and every provider.
_Avoid: model interface, adapter. Saasaloy defines no model type of its own._

### AI provider
A [provider module](#provider-module) of `ai` that serves models from one vendor or gateway: `ai-gateway` (Cloudflare AI Gateway, OpenRouter or Vercel AI Gateway through `@ai-sdk/openai-compatible`) and `ai-mock` (a scripted model that echoes the last user message and reads a `/mock` line). `AI_PROVIDER` selects one and holds one value, because each gateway does its own fallback. A provider owns a pure `normalizeError(err): AiError` and never wraps the model, because a rethrow inside the model call stops the AI SDK's retries.
_Avoid: model vendor for `ai-gateway`, which reaches many vendors. Avoid AI driver, which is the framework layer._

### AI driver
A [driver module](#driver-module) of `ai` that brings one AI framework: today only `ai-sdk`, which writes the server helpers `generate` and `streamChat` into `packages/ai/src/sdk/` and the [chat island](#chat-island) into `apps/app`. It is the only module that imports `ai`. The core names it in `requiresOneOf`, and a later `ai-tanstack` declares `conflictsWith: ["ai-sdk"]`, because a change of framework replaces route and island code that no env var can swap ([ADR 0072](docs/adr/0072-adr-ai-frameworks-are-drivers-model-vendors-are-providers-2026-11-28.md)).
_Avoid: AI provider, AI adapter._

### Model id resolution
The order `model(feature)` reads a model id in: the feature's own `<FEATURE>_MODEL` env key (`COPILOT_MODEL` for `copilot`), `config.ai.models.<feature>`, the core's `AI_MODEL` env key, then `config.ai.defaultModel`. The id is the gateway's `vendor/model` form, such as `openai/gpt-6-luna`. No id at all throws `AiError` `not_configured`, before any stream starts.
_Avoid: model selection, which suggests a runtime choice between providers; that is `AI_PROVIDER`._

### Chat block
The presentational [block](#block) `@ui/blocks/ai-chat.tsx` that the `ai` core ships: it renders text, reasoning, tool calls with their state (running, approval, finished, error, denied), sources, an error with a retry action and a stop button. It takes neutral props and the callbacks `onSend`, `onStop`, `onRetry` and `onApprove(toolCallId, approved)`, and it imports no framework, so a second [AI driver](#ai-driver) reuses it.
_Avoid: chat component, copilot. Copilot is one feature that may use the block._

### Chat island
The framework half of the chat UI, shipped by the [AI driver](#ai-driver) into the signed-in `apps/app`, so token spend stays behind sign-in. `ai-sdk`'s island, `AiChatIsland` in `@app/components/ai-chat.tsx`, runs `useChat` against a route that calls `streamChat`, maps each `UIMessage` part to the [chat block](#chat-block)'s props, and sends approve and deny answers back as the next request.
_Avoid: chat page. The owner places the island on a page through the driver skill's [wire-up](#wire-up)._

### Tool approval
The round trip that holds a tool call until the user answers: a tool named in `streamChat`'s `approve` list does not run on the first request, the stream sends a `tool-approval-request`, and the next request carries the answer and runs or skips the tool. An `approvalSecret` signs each request, so a client cannot forge an approval.
_Avoid: confirmation, human in the loop._

### Usage line
The one `ai usage` log line the [AI driver](#ai-driver) writes per turn through `@repo/logger`: the feature, provider, model and finish reason, and the token fields (`inputTokens`, `cachedInputTokens`, `outputTokens`, `reasoningTokens`, `totalTokens`, `cachePercent`, plus `steps` and `tools`). It holds no message text, and no table stores it.
_Avoid: usage record, billing event. Nothing meters or bills from it._

## The two repos

### Tool repo
This repo (package `saasaloy-cli`): it develops and maintains the CLI, the base template, and the modules. It tracks its own `AGENTS.md`/`CLAUDE.md` directly and **never self-syncs**; its own dev skills are hosted `.agents/`-canonical with a `.claude/skills/` symlink.
_Avoid: generated project._

### Generated project
The downstream SaaS repo produced by `saasaloy init`.

### `.dev`
The git-ignored sandbox directory where the CLI is exercised, so running `init`/`add` never mutates the tool repo.

### Public site
Saasaloy's own marketing site at `apps/web` in the tool repo, the `@saasaloy/web` package in the root pnpm workspace. It started as a copy of the base landing page, and it is a fork: `saasaloy update` never reaches it ([plan 0091](docs/plans/0091-plan-public-site-and-brand-2026-10-26.md)).
_Avoid: website, landing page, docs site. The landing page is the base page every generated project gets, and `docs-site` is a separate catalog module._
