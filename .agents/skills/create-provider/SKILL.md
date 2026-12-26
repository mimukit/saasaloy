---
name: create-provider
description: Author a provider module for a Saasaloy capability that owns a provider interface (modules/<capability>-<provider>/) — the descriptor, the single provider file, and the registration row in `entries`. Use when adding a second (or third) implementation behind an existing capability's interface — "add a Resend/SES/Plunk email provider", "support Postmark", "write an email-<x> module" — even if the word "provider" isn't used.
---

# create-provider

Guide for authoring a **provider module**: a `saasaloy:feature` module that supplies one
implementation of a capability's provider interface. It is the narrow sibling of
[`create-module`](../create-module/SKILL.md) — read that one first for the general descriptor
rules; this one covers only what is different when the module you're writing is a provider.

A provider module is deliberately tiny. If yours is growing a second file or a scaffold, you are
probably authoring a capability, not a provider — go back to `create-module`.

**Ground truth:** `docs/plans/0020-plan-email-capability-module-2026-08-04.md` (the design this pattern
came from), [ADR 0001](../../../docs/adr/0001-adr-all-in-on-cloudflare-2026-07-22.md) (when a
capability may be multi-provider at all), [ADR 0033](../../../docs/adr/0033-adr-transient-state-capabilities-take-providers-2026-09-08.md)
(the test that decides provider vs driver), [ADR 0020](../../../docs/adr/0020-adr-capability-owns-its-vendor-packages-2026-07-24.md)
(where the vendor dependency goes).

## Is a provider module the right shape here?

ADR 0001 commits the stack to Cloudflare and cuts the multi-cloud adapter layer. Its 2026-08-04
amendment carves out exactly one exception, and a new provider must land inside it:

- **Stateful infrastructure stays single-provider** — a database, an object store. Swapping
  one is a data migration, and an adapter layer would hide a difference that matters.
- **Stateless third-party services may be multi-provider** when the capability owns the
  abstraction — sending email, sending an SMS. There is no migration; the endpoint is
  interchangeable.
- A sink that isn't a third-party service at all — `logger-console` writes to the platform's own
  log pipeline — sits comfortably *inside* the amendment rather than at its edge. It is stateless
  and carries nothing to migrate; the test the amendment is really applying is "would swapping this
  be a data migration?", not "is there a vendor?".
- **Transient platform state is provider territory too.** A queue holds a message for seconds and
  the platform, not the project, is its system of record. Nothing is queried after the fact and
  nothing is migrated, so `queue` takes providers even though it is a binding and not an HTTP
  endpoint. [ADR 0033](../../../docs/adr/0033-adr-transient-state-capabilities-take-providers-2026-09-08.md)
  states the test and lists which side each capability sits on. Read it before you assume "has
  state" means "driver".

A stateful capability can still offer a **choice made once, at install time**, without becoming
multi-provider. That is a driver module, and `api-keys-organization` / `api-keys-user` are the
pair to read. It is a different shape with its own rules, so if that is what you are writing, stop here
and read ADR 0026 instead.

Also check that a real interface already exists. Provider modules only work where a capability has
scaffolded a workspace with a `providers` registry to append to. Inventing that interface is
capability work.

## The shape (all modes)

```text
modules/<capability>-<provider>/
  registry-item.json     # type: saasaloy:feature, dependsOn: ["<capability>"]
  files/<provider>.ts    # ONE file: the interface implementation
```

Six rules hold for every mode:

1. **Name is `<capability>-<provider>`** and matches the directory (`email-cloudflare`,
   `email-resend`). The folder name, the descriptor `name`, and the module coordinate are one
   string.
2. **`type` is `saasaloy:feature`, `dependsOn` is `["<capability>"]`.** A provider is typed
   `feature` because the descriptor schema has exactly two tiers; it isn't really one. That wart is
   recorded in `CONTEXT.md` → *Provider module* — don't add a third tier to fix it.
3. **One file, into the capability's `providers/` folder**, via the capability's alias:
   `{ "path": "files/<provider>.ts", "target": "@<capability>/providers/<provider>.ts" }`.
4. **Register with an `entries` row in the capability's `<capability>.providers` table:** `{ "table": "email.providers", "call": "resend", "import": { "name": "resend", "from": "./providers/resend" } }`. The capability declares that table in its own `tables`, and the CLI writes it into `@<capability>/providers.generated.ts` on every run. The barrel spreads it: `defineEmail({ providers: [...emailProviders] })`. `import.from` is relative to the generated file, which sits beside the barrel, so `./providers/<provider>` resolves. Dropping the file registers nothing; nothing scans `providers/`. A remove is a render without the module, so the row and its import leave the generated file. That split is now the registry-wide rule rather than a provider quirk. An `api` route registers the same way, through an `api.routes` row (ADR 0028), so a **statically named list** in a generated file is what you should expect at every extension point. A provider that reads env keys of its own also adds its preset as a row of `<capability>.envPresets`, as `email-plunk` does with `plunkEnv`. See `create-module`'s `tables` and `entries` notes for every field.
5. **The npm dependency, if any, goes in the *capability's* `package.json`** through a
   `package-json-dependency` patch — never the descriptor's `dependencies[]` (which merges into the
   project root) and never another workspace. Only the capability's own workspace may import a
   provider SDK (ADR 0020).
6. **A vendor type is an `import type`, never an ambient global.** The barrel imports every registered provider, so any workspace that imports the capability compiles your file, `packages/email-react` included, and it lists no vendor types of its own. Write `import type { KVNamespace } from "@cloudflare/workers-types"`, not a bare `KVNamespace` that resolves only where a tsconfig lists the package in `types`. Pin the types package as a `devDependencies` entry of the capability's `package.json` with a `package-json-dependency` patch, as rule 5 does for an SDK. The core lists neither the package nor a `types` entry, so a project with only the local provider installs nothing from the vendor (issue #253). Two cores are exceptions, and both for one reason: `cloudflare:workers` is a module only the ambient declarations name, so no `import type` can replace it. `packages/subscription` keeps the package and the `types` entry because `subscription-stripe` imports `cloudflare:workers`. `packages/queue` keeps them because its `jobs` array imports the `@repo/subscription` barrel, and `queue-cloudflare` adds no patch. Both providers still import their own types explicitly.

A provider that reads **vendor keys** declares each one conditional on its own name, so a project develops on the local provider with the key blank (ADR 0070). Four parts go together:

- the descriptor's `envRequiredWhen`: `"envRequiredWhen": { "PLUNK_API_KEY": { "key": "EMAIL_PROVIDER", "is": "plunk" } }`. The CLI writes it into `packages/env/.env.example` as `# @required-when EMAIL_PROVIDER=plunk`.
- the preset's `requiredWhen`, with the same key and condition: `requiredWhen: { PLUNK_API_KEY: { key: "EMAIL_PROVIDER", is: "plunk" } }`.
- an `.optional()` schema on the key in the preset, so `createEnv` accepts it blank while another provider is selected.
- `requires.saasaloy` set to `>=0.13.0`, the first CLI that reads `envRequiredWhen` (ADR 0044).

The `is` value is the provider's `name`, the value `<CAP>_PROVIDER` holds to select it. For a list-valued key such as `PAYMENT_PROVIDER`, `is` holds when the list names the provider. Do not put the key in `envOptional` too; doctor reports a key in both. `scripts/env-presets.test.ts` fails when the descriptor and the preset disagree. `scripts/provider-env-keys.test.ts` reads the descriptor and checks the keys through `createEnv`, so a provider writes its own `files/env.vitest.ts` only for a value format or a default. A key with a default, such as `PLUNK_API_URL`, stays in `envOptional`.

A provider that carries a **checked-in constant** — a page size, a default the vendor does not supply — puts it in a config section rather than in its one runtime file or in an env var. That is a second file (`files/config/<capability>-<provider>.ts` → `@config/sections/…`) and a second `entries` row, in the `config.sections` table. Think twice first: a value that differs between two deployments of one project is an `envVars` entry, and a value the capability owns belongs in the *capability's* section, not the provider's. See `create-module`'s `config` bullet and ADR 0052.

Provider modules ship **no skill folder of their own**. The capability's skill is where a provider
gets documented; add a row to its provider table and, if the provider needs out-of-band setup, a
short runbook section there. One skill per capability keeps a consumer from installing five
near-identical runbooks.

> **Drivers are the exception, and they are not providers.** `api-keys-organization` and
> `api-keys-user` each ship the files that decide who owns a key, and `database-postgres` carries
> `scaffolds[]` and a skill folder of its own. A driver can do that because its siblings exclude it
> with `conflictsWith`, so a project installs exactly one and receives exactly one set of files. That is a **driver module**, recorded in
> [ADR 0026](../../../docs/adr/0026-adr-database-driver-split-2026-08-28.md) and `CONTEXT.md`, not
> a licence to grow a provider. If your module is mutually exclusive with a sibling, read that ADR.
> If it is one of several that coexist behind an interface, every rule on this page still binds
> you.
>
> **A driver name belongs in exactly two places**: the capability's `requiresOneOf`, and the
> `conflictsWith` each driver declares against its siblings. No consumer names a driver in
> `dependsOn`. A feature depends on `api-keys`, and the user picks `api-keys-organization` or
> `api-keys-user` from the capability's prompt. The same rule holds for a provider: a consumer
> depends on `email`, never on `email-resend`.

### Why the whole descriptor, and not one swappable function body

Providers differ in **descriptor** surface, not just code. That asymmetry is the entire reason each
one is its own module:

| | binding provider (`email-cloudflare`) | HTTP provider (`email-resend`) |
|---|---|---|
| `patches` → `apps/api/wrangler.jsonc` | a binding | — |
| `patches` → the capability's `package.json` | `@cloudflare/workers-types`, a devDependency | the SDK dependency |
| `entries` → `<capability>.providers` | register | register |
| `envVars` | none — the binding *is* the credential | the API key |

One mode below per capability that owns a provider interface. The rules above hold for all of them;
each mode covers only what is different. Add a mode (`storage`, …) when another capability grows
an interface — and read the mode you're writing for, not the one you remember: `sms` and `email`
look alike and disagree about `retryable`, which is the difference that costs money.

## Mode: `email`

**Interface:** `EmailProvider` in `packages/email/src/provider.ts`.

```ts
import { EmailError } from "../provider";
import type { EmailEnv, EmailProvider, EmailResult, ResolvedEmailMessage } from "../provider";

export function resend(): EmailProvider {
  return {
    name: "resend", // the value EMAIL_PROVIDER must hold to select this provider
    async send(env: EmailEnv, message: ResolvedEmailMessage): Promise<EmailResult> {
      // …send, then return the service's own id
      return { messageId: "…" };
    },
  };
}
```

Contract points that are easy to get wrong:

- **The message arrives resolved.** `from` is already filled in from `EMAIL_FROM`, `to` is already
  an array, `text` is already derived from `html`. Don't redo any of it, and don't add defaults of
  your own. The one exception is `defaultFrom`: a provider that never reaches a real inbox, such as
  `console`, may set it, and the core uses it when the message and `EMAIL_FROM` name no sender.
- **`name` is the `EMAIL_PROVIDER` value**, and it must be unique across providers. It is *not*
  required to match the exported factory — `email-console`'s factory is `consoleEmail` precisely so
  the generated import can't shadow the global `console`.
- **Normalize every failure into `EmailError`** with one of the four codes
  (`sender_not_verified`, `rate_limited`, `too_large`, `provider_error`), an honest `retryable`,
  and the vendor's raw code in `providerCode`. Map only codes you have actually seen; let the rest
  fall through to `provider_error` / `retryable: false`. A wrong `retryable: true` means duplicate
  mail.
- **Refuse a redirect with `redirect: "manual"`** and a check for a 3xx status, so the credential never
  reaches another host. Workers throw on `redirect: "error"` and Node does not. The contract suite
  runs your provider in `workerd` and fails on both mistakes, and `scripts/fetch-redirect.test.ts` fails on the refused value.
- **`idempotencyKey` is the caller's.** When the vendor deduplicates on a key, send the caller's key,
  refuse one outside the vendor's format as `invalid_message`, and send no key when there is none.
  When the vendor takes no key, ignore the field and say in the provider comment that a retry can
  deliver twice ([ADR 0083](../../../docs/adr/0083-adr-an-email-send-carries-an-optional-idempotency-key-2026-12-26.md)).
- **Never retry, sleep, or queue inside `send()`.** The caller decides — a retry loop holds the
  Worker's response open.
- **Read secrets off the `env` argument**, never `process.env` (it doesn't exist on Workers), and
  declare each one in the descriptor's `envVars` with a human description.

**Descriptor, HTTP-provider flavour:**

```jsonc
{
  "name": "email-resend",
  "type": "saasaloy:feature",
  "dependsOn": ["email"],
  "requires": { "saasaloy": ">=0.13.0" },   // the first CLI that reads `envRequiredWhen`
  "dependencies": [],                       // stays empty — see the patch below
  "envVars": { "RESEND_API_KEY": "…" },     // provider-owned, never in the core
  "envRequiredWhen": {                      // required only while EMAIL_PROVIDER=resend
    "RESEND_API_KEY": { "key": "EMAIL_PROVIDER", "is": "resend" }
  },
  "patches": [
    { "file": "packages/email/package.json", "kind": "package-json-dependency",
      "section": "dependencies", "name": "resend", "range": "4.0.1" }
  ],
  "entries": [
    { "table": "email.providers", "call": "resend",
      "import": { "name": "resend", "from": "./providers/resend" } }
  ],
  "files": [{ "path": "files/resend.ts", "target": "@email/providers/resend.ts" }],
  "scaffolds": []
}
```

`email-cloudflare` is the binding flavour of the same shape: no runtime dependency and no secret, plus a `wrangler-binding` patch adding `send_email` to `apps/api/wrangler.jsonc` (`matchOn: "name"`, because `send_email` entries are keyed by `name`, not `binding`), and the rule 6 patch that pins `@cloudflare/workers-types` into the `devDependencies` of `packages/email/package.json` for its `import type { SendEmail }`.

A provider that needs an SDK version must pin it **exactly** — `"range": "4.0.1"`, never `^4.0.1`
or `~4.0.1`.

Pin it by hand the first time, and check the version against npm rather than typing one from
memory. After that the tooling keeps it current. `pnpm deps:update` and `pnpm deps:check` read the
`range` of every `package-json-dependency` patch as a third dependency site alongside a
descriptor's `dependencies[]` and `devDependencies[]`, so a provider's SDK pin gets the same
within-major gate as everything else (ADR 0016, amended for #85). This used to be the
one place drift went unnoticed. It no longer is, which also means a patch missing `name`, `range`
or a `section` naming a real dependency map now fails the run outright.

## Mode: `logger`

**Interface:** `LogProvider` in `packages/logger/src/provider.ts`. A log sink — `console`, and the
`logger-pino` / remote-ingest providers that will follow.

```ts
import type { LoggerEnv, LogEvent, LogProvider } from "../provider";

export function axiom(): LogProvider {
  return {
    name: "axiom", // the value LOGGER_PROVIDER must hold to select this provider
    write(env: LoggerEnv, event: LogEvent): void {
      // …hand the already-normalized event to the sink. No return value.
    },
  };
}
```

The interface diverges from `email`'s in four ways, and each one is a way to get a `logger-<x>`
wrong:

- **`write` is synchronous and returns `void`.** Not `async`, not a `Promise`. A log call is not
  something a caller awaits, and an async `write` would either force `await log.info(...)` at every
  call site or leak a floating promise on a Worker that may be killed before it settles. A provider
  that ships logs off-box owns its own **batching** behind this signature — one `fetch` per line is
  a subrequest per line, and Workers cap subrequests per invocation. There is no `ExecutionContext`
  argument today; widening later (`write(env, event, ctx?)`) is non-breaking, so don't invent one.
- **There is no error type to normalize into.** No `LoggerError`, no `retryable`, no `providerCode`.
  The core wraps every `write` in a `try/catch` and **swallows** whatever escapes, deliberately: a
  logger that throws is a self-inflicted outage. The corollary is that a broken provider fails
  *silently* — test it against a real sink, because nothing will tell you.
- **The event arrives fully normalized.** The `LOG_LEVEL` threshold has already been applied, bound
  and call-site fields are already merged, **redaction has already run**, `time` is stamped, and an
  `Error` passed as `err` is already `{ name, message, stack, cause? }`. Don't re-filter by level,
  don't re-serialize, and above all don't add a redaction pass of your own — the core owns it, and a
  second one just costs CPU per line.
- **A missing `LOGGER_PROVIDER` doesn't throw.** Unset selects the first registered provider, so
  install order can decide which sink is live. Give the provider a `name` that reads well in a
  config (`console`, `axiom`, `pino`) and document it in the capability's provider table.

Descriptor — `logger-console` is the whole shape, and it is the minimal one (no dependency, no
secret, no binding):

```jsonc
{
  "name": "logger-console",
  "type": "saasaloy:feature",
  "dependsOn": ["logger"],
  "dependencies": [],
  "envVars": {},
  "entries": [
    { "table": "logger.providers", "call": "consoleLogger",
      "import": { "name": "consoleLogger", "from": "./providers/console" } }
  ],
  "files": [{ "path": "files/console.ts", "target": "@logger/providers/console.ts" }],
  "scaffolds": []
}
```

An HTTP-ingest provider adds the `package-json-dependency` patch (into `packages/logger`'s own
`package.json`, exact-pinned) and its `envVars`, exactly as `email-resend` does above.

One non-obvious rule for this capability: **log the event object, don't `JSON.stringify` it**, if
your sink is `console`. Workers Logs extracts and indexes the fields of a logged object; a
pre-stringified line arrives as one opaque string that only a full-text match can find.

## Mode: `sms`

**Interface:** `SmsProvider` in `packages/sms/src/provider.ts`. `sms-console` is the worked
example; the capability's runbook is `modules/sms/skills/saasaloy-sms/SKILL.md`.

Same descriptor shape as `email`'s HTTP flavour, and there is no binding flavour to choose between:
Cloudflare has no SMS product, so every provider here is a REST call over `fetch` and none of them
patches `wrangler.jsonc`.

```ts
import { SmsError } from "../provider";
import type { ResolvedSmsMessage, SmsEnv, SmsProvider, SmsResult } from "../provider";

export function twilio(): SmsProvider {
  return {
    name: "twilio", // the value SMS_PROVIDER must hold to select this provider
    async send(env: SmsEnv, message: ResolvedSmsMessage): Promise<SmsResult> {
      // …send, then return the service's own id
      return { messageId: "…" };
    },
  };
}
```

Three things differ from `email`, and a provider copied across gets each of them wrong:

- **`retryable` is inverted, and the core enforces it.** Email treats an ambiguous failure — a
  timeout, a dropped connection — as retryable, because the request may never have left and a
  duplicate email is an annoyance. Here the message may already have been accepted and billed, and
  a retry buzzes the phone twice and invalidates the one-time code the person is typing. **An
  ambiguous failure is `retryable: false`; a timeout is explicitly non-retryable.** `SmsError`
  honors `retryable: true` on `rate_limited` and `provider_error` only and silently drops it
  elsewhere, so a copied `retryable: true` on a timeout is coerced rather than shipped — but write
  it correctly, because the coercion is a backstop and not a design.
- **`from` arrives optional and unvalidated.** The core validates every recipient against E.164 and
  does nothing at all to `from`, because a sender may be a number, a short code, an alphanumeric id
  or a pool id. If *your* provider requires a sender, check `message.from` yourself and raise
  `invalid_message`. Don't push that requirement into the core; a pool-routed provider doesn't have
  it.
- **The message carries `estimatedSegments`.** It is the core's estimate, computed from the body.
  Don't overwrite it with the vendor's count and don't add a field to `SmsResult` for one: Twilio
  reports `num_segments: 0` for messages sent through a Messaging Service, so a provider figure is
  missing in exactly the pooled case, and two numbers that disagree are worse than one.

Failure codes are `invalid_number`, `unroutable`, `opted_out`, `account_error`, `rate_limited`,
`message_too_long` and `provider_error` (`invalid_message` is the core's). Sender-not-owned, empty
balance and missing geo permission all collapse into **`account_error`** — they are operator alerts
with the same caller response, and `providerCode` keeps the vendor's own code for whoever fixes it.

**Descriptor:**

```jsonc
{
  "name": "sms-twilio",
  "type": "saasaloy:feature",
  "dependsOn": ["sms"],
  "dependencies": [],
  "envVars": { "TWILIO_ACCOUNT_SID": "…", "TWILIO_AUTH_TOKEN": "…" },
  "entries": [
    { "table": "sms.providers", "call": "twilio",
      "import": { "name": "twilio", "from": "./providers/twilio" } }
  ],
  "files": [{ "path": "files/twilio.ts", "target": "@sms/providers/twilio.ts" }],
  "scaffolds": []
}
```

Twilio publishes [test credentials](https://www.twilio.com/docs/iam/test-credentials) and magic
numbers that exercise the live API with no purchased number and no charge — `+15005550006` as a
valid `From`, and `To` numbers returning documented errors (21211 invalid, 21612 unroutable, 21610
opted-out, 21408 no international permission). Use them to prove your code mapping instead of
guessing at it.

## Mode: `push`

**Interface:** `PushProvider` in `packages/push/src/provider.ts`. `push-expo` is the HTTP example, `push-console` is the local one, and the runbook is `modules/push/skills/saasaloy-push/SKILL.md`. The descriptor is the HTTP flavour of `email`, with `push.providers` and `push.envPresets` rows.

- **Answer with one ticket per token.** `send()` gets every phone of one user. A phone that the vendor refuses is a ticket with a `failure`, not a throw. Throw a `PushError` only when no phone got the push, because the queue then sends the whole message again.
- **`unregistered` deletes the phone's row.** Use it only for the vendor's "this token is dead" code and for a token the vendor could never accept. Wrong credentials are `account_error`, or one bad key empties the table.
- **Receipts are optional.** When the vendor reports the outcome later, put its id in `receiptId` and implement `receipts(env, ids)`. The core owns the delayed job that calls it, so a provider ships no job. Leave out an id that has no answer yet, and the job asks again.
- **Hand `message.id` to the vendor when it can replace a push on the screen.** Then a timeout may be `retryable: true`. Without that, a retry shows the push twice.
- **Pass `ttlSeconds` on.** It limits how long a push for a signed-out phone can stay on its way.
- **Never put a token, a title or a body in an error message.** A token is enough to push to the phone, and errors go to the log.

## Mode: `queue`

**Interface:** `QueueProvider` in `packages/queue/src/provider.ts`. `queue-cloudflare` is the
binding flavour, `queue-memory` is the local one, and the capability's runbook is
`modules/queue/skills/saasaloy-queue/SKILL.md`.

The interface itself is one required method:

```ts
import { QueueError } from "../provider";
import type { EnqueueOptions, Job, QueueEnv, QueueProvider } from "../provider";

export function upstash(): QueueProvider {
  return {
    name: "upstash", // the value QUEUE_PROVIDER must hold to select this provider
    async enqueue(env: QueueEnv, job: Job, payload: unknown, options: EnqueueOptions) {
      // …serialize { job: job.name, payload } and hand it to the service
    },
  };
}
```

What a provider copied from `email` gets wrong here:

- **The core has already done the lookup and the validation.** `job` is a registered job and
  `payload` has already been through its schema. Don't look the name up again, don't re-validate,
  and don't reach into the `jobs` table. Send `{ job: job.name, payload }` and nothing else: the
  job table holds everything a consumer needs to run it.
- **`enqueue` returns void, and returns fast.** There is no message id in the contract, on purpose,
  because a provider that batches has no single id to give back. Never run the handler, retry, or
  sleep inside `enqueue` on a provider that has a real service behind it; the caller is a request.
- **`enqueueBatch(env, items)` is optional. Add it only when the service has a batch call.** Without
  it the core calls `enqueue` once per item and reports the unsent ones. With it, you own the
  service's limits: split the list, and refuse an item that can never be sent before the first call.
  When a later call fails, throw a `QueueError` whose `unsent` lists the index of every item the
  service did not confirm. `batchError(failure, sent, total)` from `../provider` builds it for a
  provider that sends in order. Never leave `unsent` out: the caller then cannot tell what to send
  again.
- **Refuse `job.durable` unless you can actually checkpoint.** A handler asking for a durable run
  and getting a plain message still runs, but it loses the replay it asked for, and it loses it
  silently. Throw `QueueError("provider_error")` naming the limitation. `queue-memory` is the one
  documented exception: it warns instead of throwing, because a local provider that refuses would
  make a durable job undevelopable.
- **Honour `options.delaySeconds` or say you cannot.** Passing it through to a service that ignores
  it turns a delayed job into an immediate one, which reads as a scheduling bug months later.
- **Codes are `invalid_job`, `unknown_job`, `too_large`, `rate_limited`, `provider_error`.** The
  first two belong to the core; a provider raises the last three. Map only vendor codes you have
  seen and let the rest fall through to `provider_error` / `retryable: false`. A wrong
  `retryable: true` means the job runs twice.

**The second export, when the platform delivers rather than being polled.** A provider whose service pushes work back into the Worker (a Queues consumer, a Cron Trigger) ships a *second* factory in the same file returning `{ queue?, scheduled? }`, and registers it with a second `entries` row, in the `worker.handlers` table that `apps/api/src/worker.ts` spreads from `./worker.generated.ts`. That is the handler table from ADR 0033, and it is the only route for a non-`fetch` Worker export. Four rules bind that half:

- **Gate on `QUEUE_PROVIDER` and return with one warn line when it names another provider.** The
  module installs as a unit, so a project that switched providers without removing yours would
  otherwise run every job twice. Warn rather than throw: the handlers are the Worker's, and
  throwing fails a batch another provider is legitimately handling.
- **Skip the dead-letter queue, and only that one.** The Worker has one `queue` export for every
  queue it consumes, and `defineWorker` gives each batch to every handler set. Return when
  `batch.queue` is your dead-letter queue: the project's own handler set reads it. Run every other
  queue, because a project can rename the main queue or add a job queue, and Cloudflare acks a
  batch that every handler set skips. Never dead-letter a body you already wrapped, and leave it
  unsettled, because the first `ack` or `retry` on a message wins.
- **Settle every other message on every branch** — ack, retry, or dead-letter. Cloudflare acks a
  message left unsettled once the batch returns, which drops a failed job with no record. Read `QueueError.retryable` to choose; the core never retries for you.
- **A cron tick enqueues, it never runs a job inline.** Call `dueSchedules(new Date(tick))` and
  enqueue one message per hit, so a scheduled run gets the same retries and dead-lettering as any
  other.

**Descriptor, local flavour** (`queue-memory`, the minimum: no binding, no dependency, no secret):

```jsonc
{
  "name": "queue-memory",
  "type": "saasaloy:feature",
  "dependsOn": ["queue"],
  "dependencies": [],
  "envVars": {},
  "entries": [
    { "table": "queue.providers", "call": "memory",
      "import": { "name": "memory", "from": "./providers/memory" } }
  ],
  "files": [{ "path": "files/memory.ts", "target": "@queue/providers/memory.ts" }],
  "scaffolds": []
}
```

**Descriptor, binding flavour** (`queue-cloudflare`): the same `queue.providers` row, plus a `wrangler-binding` patch per binding and a second row, in `worker.handlers`, for the handler set. The binding patches use the **dotted `bindingType`** the CLI gained for this capability, so a nested Wrangler key is one patch, and a render without the module has neither the entry nor the parents it created. A resource name lives in one Cloudflare account beside every other project's, so it starts with `{{PROJECT_NAME}}`, which `saasaloy add` renders in module files and patch entries alike:

```jsonc
{ "file": "apps/api/wrangler.jsonc", "kind": "wrangler-binding",
  "bindingType": "queues.producers", "entry": { "binding": "JOBS", "queue": "{{PROJECT_NAME}}-jobs" } },
{ "file": "apps/api/wrangler.jsonc", "kind": "wrangler-binding",
  "bindingType": "queues.consumers", "matchOn": "queue",
  "entry": { "queue": "{{PROJECT_NAME}}-jobs", "max_batch_size": 10, "max_retries": 3 } },
{ "file": "apps/api/wrangler.jsonc", "kind": "wrangler-binding",
  "bindingType": "triggers.crons", "entry": "* * * * *" }
```

```jsonc
"entries": [
  { "table": "queue.providers", "call": "cloudflare",
    "import": { "name": "cloudflare", "from": "./providers/cloudflare" } },
  { "table": "worker.handlers", "call": "cloudflareQueueHandlers",
    "import": { "name": "cloudflareQueueHandlers", "from": "@repo/queue/providers/cloudflare" } }
]
```

The `worker.handlers` row imports by package name, `@repo/queue/providers/cloudflare`, because its generated file sits in `apps/api/src`, not beside the provider.

Pick `matchOn` to name the entry's own identifying field: `binding` for a producer (the default),
`queue` for a consumer, and nothing at all for `triggers.crons`, whose entries are bare strings
matched by equality.

**Every capability that can be developed offline owes a local provider.** `queue-memory` runs the
job inline in the same Worker, records each `ctx.step` name and `ctx.sleep` duration, keeps a
`failed` list, and exposes `runDue(now)` so a test can fire the schedule table without a cron
trigger. That recording surface sits on the value the factory returned, not on `QueueProvider`:
the core knows nothing about it, and a test reaches it directly. Copy that shape rather than
inventing a mock.

## Mode: `kv`

**Interface:** `KvProvider` in `packages/kv/src/provider.ts`. `kv-cloudflare` is the binding
flavour, `kv-memory` the local one, and the capability's runbook is
`modules/kv/skills/saasaloy-kv/SKILL.md`.

```ts
import { KvError } from "../provider";
import type {
  ConsumeResult, KvEnv, KvListOptions, KvListResult, KvProvider, KvSetOptions,
  ResolvedConsumeRequest,
} from "../provider";

export function upstash(): KvProvider {
  return {
    name: "upstash",       // the value KV_PROVIDER must hold to select this provider
    minTtlSeconds: 0,      // the shortest TTL this store accepts, in seconds
    // maxValueBytes: …,   // only when the store takes less than the core's 25 MiB
    async get(env: KvEnv, key: string): Promise<string | null> { /* … */ },
    async set(env: KvEnv, key: string, value: string, options: KvSetOptions) { /* … */ },
    async delete(env: KvEnv, key: string): Promise<void> { /* … */ },
    async list(env: KvEnv, options: KvListOptions): Promise<KvListResult> { /* … */ },
    // optional — leave it off if the store cannot count
    async consume(env: KvEnv, request: ResolvedConsumeRequest): Promise<ConsumeResult> { /* … */ },
  };
}
```

Eight contract points that are easy to get wrong, and this capability's core does more for you than
`email`'s does:

- **You store strings, and nothing else.** The core owns `JSON.stringify` / `JSON.parse`, the
  `too_large` check, the 512-byte key check and the namespace rules. Don't re-encode, don't
  re-measure, and don't build a key. `set` hands you a string that has already passed every check.
- **`minTtlSeconds` is a declaration, not a clamp.** The core compares against it and throws
  `invalid_ttl` before you are called. Never round a TTL up yourself: the whole point of the floor
  is that the same call cannot expire at a different time on a different provider with nothing in
  the logs to say so. `options.ttlSeconds` arrives either absent or already legal.
- **`maxValueBytes` is optional, and only lowers the limit.** The core refuses a value over it, or over
  25 MiB when it is absent, before you are called. Map a size the store itself refuses to `too_large` too.
- **A miss returns `null` from `get`. It is not an error.** `delete` on an absent key succeeds.
- **`list` must page with a real cursor.** Return `{ keys, cursor, complete }`, where `cursor` is
  present exactly when `complete` is false and is **opaque** to the caller — pass through the
  vendor's own token, or base64 something of your own.
- **`prefix` is the start of the whole stored key, and `limit` is a hint.** Never put `KV_KEY_PREFIX`
  in front of `prefix`: the caller built it with `client.key()`. Cap a `limit` over the vendor's
  maximum instead of passing on a refusal. A store shared with other projects keeps `list({})` inside
  `KV_KEY_PREFIX`.
- **`consume` receives a resolved `Policy`, and a refusal is a value.** The core looks the policy
  name up in the table and throws `not_supported` for an unregistered one, so you never do that
  lookup. Return `{ success: false }` when the budget is spent — never throw. `remaining` and
  `resetAt` are **optional and must stay honest**: Cloudflare's Rate Limiting binding reports
  `{ success }` alone, so `kv-cloudflare` returns exactly that rather than inventing a number a
  caller would put in a `RateLimit-Remaining` header. Fill them in only if your store really counts.
- **Omit `consume` entirely if the store cannot count.** The core then throws `not_supported`
  naming the provider, on the first call rather than at construction. A stub returning
  `{ success: true }` is worse than no method: it silently disables every rate limit in the project.

**Run the shared suite.** See "Call the contract suite" below. `modules/kv-upstash/files/upstash.contract.vitest.ts`
is the example for an HTTP provider.

Failure codes are `invalid_key`, `invalid_ttl`, `too_large`, `rate_limited`, `not_supported` and
`provider_error`; the first three are usually the core's. Map the vendor's own code onto one, keep
the raw value in `providerCode`, and set `retryable` honestly — `kv-cloudflare` parses the HTTP
status out of `KV PUT failed: 429 …` and maps 429 and the 5xx family to retryable, everything else
to `provider_error` / `retryable: false`.

**Descriptor, binding flavour (`kv-cloudflare`):** one `kv_namespaces` entry matched on `binding`,
three `ratelimits` entries matched on `name`, the rule 6 devDependency patch, and the registration row.

```jsonc
{
  "name": "kv-cloudflare",
  "type": "saasaloy:feature",
  "dependsOn": ["kv"],
  "dependencies": [],
  "envVars": {},                            // the bindings are the credential
  "patches": [
    { "file": "apps/api/wrangler.jsonc", "kind": "wrangler-binding",
      "bindingType": "kv_namespaces", "matchOn": "binding",
      "entry": { "binding": "KV" } },     // no id: wrangler creates the namespace on deploy
    { "file": "apps/api/wrangler.jsonc", "kind": "wrangler-binding",
      "bindingType": "ratelimits", "matchOn": "name",
      "entry": { "name": "RL_STRICT", "namespace_id": "1001",
                 "simple": { "limit": 10, "period": 10 } } },
    { "file": "packages/kv/package.json", "kind": "package-json-dependency",
      "section": "devDependencies", "name": "@cloudflare/workers-types", "range": "5.20261001.1" }
  ],
  "entries": [
    { "table": "kv.providers", "call": "cloudflare",
      "import": { "name": "cloudflare", "from": "./providers/cloudflare" } }
  ],
  "files": [{ "path": "files/cloudflare.ts", "target": "@kv/providers/cloudflare.ts" }],
  "scaffolds": []
}
```

`kv_namespaces` is matched on `binding` and `ratelimits` on `name`, because that is the key each
array is identified by — get it wrong and a second `add` appends a duplicate instead of doing
nothing. An HTTP provider (`kv-upstash`) drops both wrangler patches and adds its SDK through a
`package-json-dependency` patch into `packages/kv/package.json`, exactly as `email-resend` does.

One repo-only wrinkle worth copying. A provider file reads `../provider`, which resolves inside a
scaffolded project but not inside `modules/<capability>-<provider>/files/`. To run a `node:test`
suite against the file in place, add a one-line re-export shim beside the module —
`modules/kv-memory/provider.ts` holding `export * from "../kv/files/src/provider";` — and leave it
out of the descriptor's `files` list so it never ships. `queue-memory` and `kv-memory` both do this.

## Mode: `subscription`

**Interface:** `SubscriptionProvider` in `packages/subscription/src/provider.ts`. `subscription-stripe` is the
vendor flavour, `subscription-console` is the local one, and the capability's runbook is
`modules/subscription/skills/saasaloy-subscription/SKILL.md`. Read
[ADR 0034](../../../docs/adr/0034-adr-billing-tables-are-a-projection-of-the-vendors-record-2026-09-08.md)
before you start: it is what makes a payment capability take providers even though the project owns
the table.

This is the widest interface in the repo — seven methods plus an optional auth plugin — and it is
also the one where copying `email` goes wrong fastest. Five rules, in the order they bite:

- **A provider never writes the database.** `subscriptions` has exactly one writer, the
  event path, and the dedupe rule lives there. Nothing in your file imports a schema, a client or
  `requireSubscriptionStore`. A state change is reported, not written: return a `CheckoutResult.event`
  when your vendor has no webhook, or let your webhook enqueue one when it does. Never both — a
  provider that does both writes the projection twice and races itself.
- **Wrap the vendor's Better Auth plugin when it has one.** Better Auth ships plugins for Stripe, Polar, Dodo and Autumn, and each owns customer creation, checkout, the portal and a signature-verified webhook. Re-implementing that against the raw SDK is a large amount of vendor code you would then have to keep correct. Export a second factory, `<vendor>AuthPlugin()`, from the same file and register it with a second `entries` row, in the `auth.plugins` table that `packages/auth/src/auth.ts` spreads (and in `adminAuth.plugins` when the admin auth instance needs it too). Two exports, still one file. **Build the vendor client lazily.** That factory is called while `packages/auth/src/auth.ts` is being imported, so a client built eagerly makes your vendor's secret a requirement for signing in, and takes `SUBSCRIPTION_PROVIDER=console` away from a contributor who has no account. `subscription-stripe` hands the plugin a `Proxy` that builds the client on the first property read; copy that shape.
- **Map the plugin's model onto the core's columns, and check the map covers every field the
  plugin writes.** Better Auth plugins let a project rename the model and every field
  (`schema.subscription.modelName` + `fields`). `modelName` is the **Drizzle export key**
  without the plural `s`, not the SQL table name, and each field maps to a Drizzle property, not a
  column name. Read the plugin's own schema file at the pinned version and account for every entry;
  a field with no column fails at the first webhook, not at `pnpm typecheck`. Watch for fields the
  plugin writes *outside* its declared schema — `@better-auth/stripe` writes `limits` whenever a
  plan carries it, which is why `subscription-stripe` does not pass `limits` through.
- **`plans.ts` is the source of truth, and the plan id is what lands in the `plan` column.** Map
  `providerIds.<yourName>.monthly` and `.yearly` onto the vendor's price fields and `trialDays`
  onto its trial field. Leave the default plan out: it has no price and nobody buys it. Name the
  vendor's plan after the plan **id**, because that is the string the entitlement resolver looks up.
- **Wire `authorizeSubject` into the vendor's own authorization hook.** The plugin's endpoints are
  reachable directly, so the rule in `@subscription/subject.ts` has to guard them as well as the
  capability's routes. That single file is what `teams` replaces to bill organizations.

Codes are `invalid_request`, `not_found`, `card_declined`, `rate_limited`, `webhook_invalid` and
`provider_error`. Map only vendor codes you have seen, keep the raw one in `providerCode`, and set
`retryable` honestly: a rate limit and a connection failure earn it, a declined card never does.

**Descriptor** (`subscription-stripe`): one `entries` row per door Stripe reaches the project through, and one `package-json-dependency` patch per vendor package, into the **capability's** `package.json` and never into `packages/auth`:

```jsonc
"patches": [
  { "file": "packages/subscription/package.json", "kind": "package-json-dependency",
    "section": "dependencies", "name": "stripe", "range": "22.6.1" },
  { "file": "packages/subscription/package.json", "kind": "package-json-dependency",
    "section": "peerDependencies", "name": "better-auth", "range": "1.7.3" }
],
"entries": [
  { "table": "subscription.providers", "call": "stripeSubscription",
    "import": { "name": "stripeSubscription", "from": "./providers/stripe" } },
  { "table": "auth.plugins", "call": "stripeAuthPlugin",
    "import": { "name": "stripeAuthPlugin", "from": "@repo/subscription/providers/stripe" } },
  { "table": "adminAuth.plugins", "call": "stripeAuthPlugin",
    "import": { "name": "stripeAuthPlugin", "from": "@repo/subscription/providers/stripe" } }
]
```

The `auth.plugins` rows import by package name, because their generated file sits in `packages/auth/src`, not beside the provider.

The vendor's plugin peers on `better-auth`, so declare that as a **peer** dependency of
`packages/subscription` rather than a direct one. Two copies of Better Auth in one project is two
session implementations.

**Does your vendor need a column on `user`?** Better Auth plugins put the customer link on the
`user` model and cannot be pointed at another table. `modules/subscription` already adds
`user.subscriptionCustomerId` with a `drizzle-column` patch, so map the plugin's own field onto it
(`schema.user.fields.stripeCustomerId: "subscriptionCustomerId"`) rather than adding a second column.

**The local provider is not optional here, and it is not a mock.** `subscription-console` runs the whole
flow — checkout, portal, change-plan, cancel, restore — with no account and no network, by
returning the event the route enqueues. It has no auth plugin, so it adds one row, to `subscription.providers`. Two things
it needs that a vendor provider does not: ids derived from the subject, so a second call converges
on the row the first created instead of stacking a history row; and `SubjectInput.current`, the
live row the route reads for it, because `cancel` and `restore` carry no plan and a provider with
no webhook cannot learn one.

## Mode: `storage`

**Interface:** `StorageProvider` in `packages/storage/src/provider.ts`. `storage-cloudflare` (R2) and `storage-memory` are the worked examples; the capability's runbook is `modules/storage/skills/saasaloy-storage/SKILL.md`.

Object storage is stateful, so read [ADR 0037](../../../docs/adr/0037-adr-an-alternate-implementation-that-adds-one-file-is-a-provider-2026-09-08.md) before you start. It adds the third question to ADR 0033's test: an alternate implementation that **adds one file** is a provider, one that **replaces files the core owns** is a driver. `storage` sits on the provider side because R2 speaks S3, so `storage-s3` is the same code with a different endpoint. The consequence is written into the runbook rather than hidden: a provider swap copies bytes by hand, and no migration is promised.

```ts
import { StorageError } from "../provider";
import type { StorageEnv, StorageObject, StorageProvider } from "../provider";

export function s3(): StorageProvider {
  return {
    name: "s3", // the value STORAGE_PROVIDER must hold to select this provider
    async put(env: StorageEnv, key: string, body, options): Promise<StorageObject> { … },
    async get(env, key) { … },   // resolve `null` for an absent key — absence is not an error
    async head(env, key) { … },
    async delete(env, key) { … },
    async list(env, options) { … },
    // presigning and multipart are optional; implement only what the vendor has
  };
}
```

Five contract points, and each one is a way to get a `storage-<x>` wrong:

- **Five methods are required, the rest are optional.** `put`, `get`, `head`, `delete` and `list` must exist. `presignPut`, `presignGet`, `createMultipartUpload`, `uploadPart`, `presignPart`, `completeMultipart` and `abortMultipart` may be absent, and the core answers a call to an absent one with `StorageError` code `not_supported`. Do not stub one to return a lie. `storage-memory` implements multipart for real because the export job in `file-uploads` chains pages into one multipart upload, and a stub would strand local development at the first interesting job.
- **`undefined` from a presign method means "I cannot sign", and it is not a failure.** The core reads it and falls back to the capability's own proxy route, so the browser does the same `PUT` either way. `storage-cloudflare` returns `undefined` unless all four of `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` and `R2_BUCKET_NAME` are set — one module, both modes, no second descriptor. A provider with no signing at all simply omits the methods.
- **Absence is `null`, not a throw.** `get` and `head` resolve `null` for a key that names no object. Keep `not_found` for an operation that needed the object to be there, such as completing a multipart upload that no longer exists.
- **Normalize every failure into `StorageError`** with one of the six codes (`not_found`, `invalid_key`, `too_large`, `rate_limited`, `not_supported`, `provider_error`), the vendor's raw code in `providerCode`, and an honest `retryable`. Map only codes you have actually seen and let the rest fall through to `provider_error` / `retryable: false`. The core never retries, so `retryable` is advice to a queue consumer, not an instruction to the package.
- **Do not sign a content-type header on a presigned PUT.** A signed header must be reproduced byte for byte and a browser normalizes what it sends, so signing it turns a working upload into a 403 nobody can fix. The feature's `complete` step heads the real object, and that is where size and type are enforced — a presigned PUT cannot carry a size cap at all.

Keys arrive already built and already checked. The core runs `assertValidKey` before it calls you, so never repair, re-prefix or re-encode a key; escape it for a URL if your vendor needs that, and nothing more.

**Descriptor, binding-plus-SDK flavour.** `storage-cloudflare` needs both patch kinds a provider uses and a registration row, which is the fullest a provider ever gets:

```jsonc
{
  "name": "storage-cloudflare",
  "type": "saasaloy:feature",
  "dependsOn": ["storage"],
  "dependencies": [],
  "envVars": { "R2_ACCOUNT_ID": "…", "R2_ACCESS_KEY_ID": "…", "R2_SECRET_ACCESS_KEY": "…", "R2_BUCKET_NAME": "…" },
  "patches": [
    { "file": "apps/api/wrangler.jsonc", "kind": "wrangler-binding",
      "bindingType": "r2_buckets", "entry": { "binding": "BUCKET", "bucket_name": "{{PROJECT_NAME}}-storage" },
      "matchOn": "binding" },
    { "file": "packages/storage/package.json", "kind": "package-json-dependency",
      "section": "dependencies", "name": "aws4fetch", "range": "1.0.20" },
    { "file": "packages/storage/package.json", "kind": "package-json-dependency",
      "section": "devDependencies", "name": "@cloudflare/workers-types", "range": "5.20261001.1" }
  ],
  "entries": [
    { "table": "storage.providers", "call": "cloudflare",
      "import": { "name": "cloudflare", "from": "./providers/cloudflare" } }
  ],
  "files": [{ "path": "files/cloudflare.ts", "target": "@storage/providers/cloudflare.ts" }],
  "scaffolds": []
}
```

`r2_buckets` entries are keyed by `binding`, which is also the `matchOn` default. It is written out above so a reader comparing this with `email-cloudflare`'s `matchOn: "name"` does not have to guess which one applies here. `storage-memory` is the minimal end of the same shape: no binding, no dependency, no secret, one `storage.providers` row.

**Testing a storage provider in this repo.** The root `node_modules` holds dev tooling only, so a provider's npm dependency is not installed here and `../provider` does not resolve to the capability core. Both `storage-cloudflare` and `storage-memory` carry a repo-only `provider.ts` at the module root that re-exports `modules/storage/files/src/provider.ts`, and `storage-cloudflare` carries an `aws4fetch-stub.ts` its test maps onto the `aws4fetch` specifier with a `node:module` resolve hook. Neither file is in `files[]`, so neither ships. Copy that arrangement rather than skipping the tests. A fake binding proves the provider calls the vendor correctly; a real bucket is what proves the vendor call works.

## Verify before you call it done

The install path a provider must survive is a **clean project**, one command:

```sh
pnpm play:reset
cd .dev/playground && ./saasaloy add email-<provider>   # or logger-, sms-, queue-, subscription-, storage-<provider>
```

That resolves `email` first, scaffolds `packages/email`, drops your file, applies your patches and writes `packages/email/src/providers.generated.ts` in one run. A provider's file target and its table both resolve against a workspace that did not exist when the run started, because the render sees every module of the run at once. Then run it **a second time** and confirm it is a no-op: one call to your factory in the generated file, one binding in `wrangler.jsonc`, comments intact.

## Call the contract suite

`email`, `kv`, `logger`, `payment`, `push`, `queue`, `sms` and `storage` ship the cases every provider passes, in `modules/<capability>/files/src/testing/contract.ts`. Every provider module of those capabilities calls its suite, and `scripts/provider-contracts.test.ts` fails on one that does not. It also fails on a new capability with a `<capability>.providers` table and no suite, unless its `NO_SUITE` list gives a reason.

1. Write `files/<provider>.contract.vitest.ts`. Copy the nearest one: `email-resend` for a vendor over HTTP, `storage-cloudflare` for a Workers binding, `queue-memory` for a local provider.
2. Ship it: `{ "path": "files/<provider>.contract.vitest.ts", "target": "@<capability>/providers/<provider>.contract.test.ts", "when": { "testing": true } }`.
3. Copy each recorded reply from the vendor's docs or from a real response, as `{ status, body, headers }`, or as the `Error` a binding throws. Never put a real key in one.
4. Run `pnpm --filter saasaloy exec vitest run --config vitest.modules.config.ts <capability>-<provider>`. No case reaches the network.
5. Keep facts about your vendor alone in `files/<provider>.vitest.ts`.

A new shared case needs a fault that proves it can fail. Add one to `packages/cli/test/contracts/<capability>.vitest.ts`: `scripts/contract-faults.test.ts` fails on a case with none.

## After you add or remove a descriptor

A descriptor change moves derived files and two hand-kept lists, and CI fails on each one that is stale:

- Run `pnpm docs:generate` and commit what it changes under `docs/wiki/generated/` and in `apps/web/public/badges.json`, the module count.
- Add or remove the module in the Provider row of the README's Modules table, and in the provider list and the count in the test name in `apps/web/src/lib/module-catalog.test.ts`. That test compares the list with the registry on purpose, so update it by hand.

## Authoring checklist

- [ ] The capability is on the provider side of the system-of-record test (ADR 0001, ADR 0033).
- [ ] `modules/<capability>-<provider>/registry-item.json`, `name` matching the directory.
- [ ] `type: saasaloy:feature`, `dependsOn: ["<capability>"]`, `scaffolds: []`.
- [ ] Exactly one file, targeted at `@<capability>/providers/<provider>.ts`.
- [ ] An `entries` row registering it in the capability's `<capability>.providers` table, and `requires.saasaloy` set to `>=0.10.0` or later (`>=0.13.0` with `envRequiredWhen`).
- [ ] A non-`fetch` Worker export, if any, registered with a second `entries` row in the `worker.handlers` table, and gated on the capability's `<CAP>_PROVIDER` variable.
- [ ] Any npm dependency patched into the **capability's** `package.json`, exact-pinned.
- [ ] Vendor types named with `import type`, and the types package pinned as a devDependency of
      the capability (rule 6).
- [ ] `envVars` declares every secret the provider reads; none baked into files. A value that
      cannot differ between two deployments of one project is a config section (ADR 0052).
- [ ] Each vendor key is conditional on the provider's name: an `envRequiredWhen` row, the same
      `requiredWhen` in the preset, an `.optional()` schema, and `requires.saasaloy` `>=0.13.0`.
- [ ] The capability's contract suite called from a shipped test.
- [ ] Failures normalized into the capability's error type, `retryable` set honestly.
- [ ] No skill folder — the capability's skill gains a row (and a runbook section if it needs one).
- [ ] Installed twice on a clean playground: second run changes nothing.
- [ ] Removed again: `saasaloy remove <capability>-<provider>` renders the project without the module, so the row leaves the generated file and every patched file is byte-identical to before the add.
