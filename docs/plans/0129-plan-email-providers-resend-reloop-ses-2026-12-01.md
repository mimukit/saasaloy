# Plan: Resend, Reloop and SES email providers

Grilled: 2026-12-01

## Context

The `email` capability has three providers today: `email-cloudflare`, `email-plunk` and `email-console`. A project that already sends through Resend, Reloop or Amazon SES cannot use the capability without writing its own provider. This plan adds three provider modules, `email-resend`, `email-reloop` and `email-ses`, each in the shape `create-provider` defines and `email-plunk` (plan 0042) follows: one runtime file, one env preset, two `entries` rows, no change to the core.

The goal is that a project switches its mail vendor by installing a module and changing `EMAIL_PROVIDER`, with no change to a route, a template or the core contract.

Target: each new provider delivers one real message to an inbox from a `.dev` project (3 of 3), recorded in Phase 4.

Vendor facts below were read from each vendor's docs on 2026-12-01:

| Vendor | Send call | Auth | Body | Recipients | Message id | Idempotency |
|---|---|---|---|---|---|---|
| Resend | `POST https://api.resend.com/emails` | `Authorization: Bearer re_...` | `html` plus `text` | `to` up to 50 | `{ id }` | `Idempotency-Key`, 24 h |
| Reloop | `POST https://reloop.sh/api/mail/v1/send`, self-hostable | `x-api-key: rl_...` | `html` plus `text` | `to` string or array | `{ id, messageId, ... }` | `Idempotency-Key`, kept with the email log |
| Amazon SES v2 | `POST https://email.<region>.amazonaws.com/v2/email/outbound-emails` | AWS Signature V4 | `Content.Simple` with Html and Text | `Destination.ToAddresses` | `{ MessageId }` | none |

All three fit `ResolvedEmailMessage` directly.

## Design decisions (settled)

| Decision | Resolution |
|----------|-----------|
| Scope | Three modules. Loops is dropped (owner, 2026-12-01): its API sends a published template by id to one recipient and returns no message id, so it does not fit the contract. |
| Module and provider names | `email-resend` / `resend`, `email-reloop` / `reloop`, `email-ses` / `ses`. The provider `name` is the `EMAIL_PROVIDER` value. Factories are `resend()`, `reloop()`, `ses()`; none shadows a global. |
| Module shape | Each module copies `modules/email-plunk/`: `registry-item.json`, `files/<provider>.ts` → `@email/providers/<provider>.ts`, `files/env.ts` → `@email/env/<provider>.ts`, rows in `email.providers` and `email.envPresets`, the test-only `provider.ts` shim, and `files/<provider>.test.ts` plus `files/env.test.ts` on `node:test` (`pnpm test:modules`). No skill folder; the `saasaloy-email` skill documents all three. |
| Transport for Resend and Reloop | Plain `fetch`, no SDK, as `email-plunk` does. Each call keeps Plunk's guards: `redirect: "error"`, `AbortSignal.timeout(10_000)`, a missing-key `EmailError` before the request, and a tolerant JSON read. `packages/email` keeps zero runtime dependencies for these two. The Resend SDK (`resend@6.41.0`) and `reloop-email@2.3.2` add a dependency for one POST, so they are rejected. |
| Transport for SES | `aws4fetch@1.0.20` signs the request, and `ses.ts` sends it with its own `fetch`. The provider calls **only `AwsClient.sign()`**, never `aws.fetch()`: `aws.fetch()` retries 5xx and 429 up to 10 times by default (`retries ?? 10` in the 1.0.20 build), which breaks the no-retry rule and can deliver mail twice. `sign(url, init)` keeps `signal` and `redirect` from `init`, so the 10 s timeout and `redirect: "error"` still apply. The client sets `service: "ses"` and the region explicitly, so the open upstream issues about S3 host guessing do not apply. The package goes into `packages/email/package.json` `dependencies` through a `package-json-dependency` patch, exact-pinned (ADR 0020), and `pnpm deps:check` gates any bump. Grilled 2026-12-01 (asked): the last release is from 2024-08-28, but the package has zero dependencies, about 15.7 million weekly downloads, and signs a protocol that has not changed since 2012. An in-house SigV4 signer (about 60 lines on WebCrypto) is the fallback, and a swap touches only `ses.ts`. `@aws-sdk/client-sesv2` is rejected for bundle size and Node assumptions. |
| SES test resolution | `aws4fetch` `1.0.20` becomes an exact-pinned root devDependency, so `pnpm test:modules` runs the real signer against a stubbed `fetch`. Defaulted 2026-12-01. |
| Shared HTTP helpers | Each provider file carries its own copy of the timeout, redirect and JSON-read code, as `plunk.ts` does. A shared helper in the core would change `packages/email` for every project, so it is out of scope here (see Non-goals). |
| Resend env | `RESEND_API_KEY`, required when `EMAIL_PROVIDER=resend`. Resend has no self-hosted form, so there is no URL key. |
| Reloop env | `RELOOP_API_KEY` (`rl_...`), required when `EMAIL_PROVIDER=reloop`. `RELOOP_API_URL` in `envOptional`, default `https://reloop.sh`, for a self-hosted instance. It holds the origin only, and the provider appends `/api/mail/v1/send`. The base URL gets Plunk's `validateBaseUrl` rule: HTTPS, or plain HTTP to loopback only. |
| Reloop message id | Return `id`, the email log id that `GET /api/logs/v1/emails/{id}` and `POST /api/mail/v1/resend/{id}` take. The response's `messageId` is the SMTP header value, which no endpoint looks up. Defaulted 2026-12-01. |
| Recipients | `to` goes to the vendor as one array, so one message goes to every recipient, as `email-cloudflare` does. Resend, Reloop and SES each cap `to` at 50; a larger list comes back as a vendor 422 or 400 and surfaces as `provider_error`, not retryable. Defaulted 2026-12-01. |
| SES env | `SES_REGION`, `SES_ACCESS_KEY_ID` and `SES_SECRET_ACCESS_KEY`, each required when `EMAIL_PROVIDER=ses`. The keys carry the `SES_` prefix: the CLI merges every module's `envVars` and `requiredWhen` by key name (`packages/cli/src/lib/env-example.ts`), so a shared `AWS_*` key with two different conditions would break. The setup runbook asks for an IAM user with `ses:SendEmail` only. No `SES_CONFIGURATION_SET` key: SES sets a default configuration set on the identity. Defaulted 2026-12-01. |
| Payload mapping | Resend and Reloop: `from`, `to`, `subject`, `html`, `text`, `reply_to` (omitted when unset; Reloop's `openapi.json` confirms the field and requires it on the `from` domain or a parent of it). SES: `FromEmailAddress`, `Destination.ToAddresses`, `ReplyToAddresses`, `Content.Simple.Subject/Body.Html/Body.Text`, each `Charset: "UTF-8"`. All three keep the core-derived `text`, unlike Plunk. |
| Error mapping | Status first, then the vendor code refines it, raw code in `providerCode`, unknown codes fall through to `provider_error` / `retryable: false`, as in `plunk.ts`. 429 rate limits are `rate_limited`, retryable. Quota exhaustion (Resend `daily_quota_exceeded`, `monthly_quota_exceeded`; Reloop `payment_required`) is `rate_limited`, **not** retryable, because a resend in the same window fails again. 5xx and a failed `fetch` are `provider_error`, retryable. SES reads the error type from the `x-amzn-ErrorType` header, then the body: `TooManyRequestsException` → `rate_limited` retryable, `MailFromDomainNotVerifiedException` → `sender_not_verified`, `SendingPausedException` and `AccountSuspendedException` → `provider_error` not retryable. |
| `sender_not_verified` mapping | Code plus message match (asked, 2026-12-01). Resend sends an unverified domain as a 403 `validation_error`, which shares its code with other 403s. Reloop sends a 404 `not_found` "Domain not found". SES sandbox sends `MessageRejected` "Email address is not verified". Each provider matches the status, the vendor code and the message, and a test pins the real response that Phase 4 records. A reworded vendor message falls back to `provider_error`, not retryable. SES maps `MailFromDomainNotVerifiedException` by type alone, from Phase 3. Until Phase 4, the Resend and Reloop cases and the SES sandbox case surface as `provider_error`, not retryable. |
| Idempotency | No provider sends an `Idempotency-Key` from the contract, because `ResolvedEmailMessage` carries none. Issue #110 owns idempotent sends across providers. Each file's header comment names the double-send risk, as `plunk.ts` does. |
| Docs | Each provider PR updates its own rows in the `saasaloy-email` skill, its runbook, the `EMAIL_PROVIDER` description in `modules/email/registry-item.json`, `README.md` and `modules/README.md`, and runs `pnpm docs:generate`. AGENTS.md asks for covered pages in the same PR, so there is no separate docs phase. Defaulted 2026-12-01. |
| Site copy | `apps/web/src/illustrations/provider-modules.tsx` and `apps/web/src/content/landing.ts` stay as they are; they show curated examples, and the generated module catalog lists every module. Asked, 2026-12-01. |
| Real sends | Merge each provider PR on tests. One later attended pass (Phase 4) sends a real message through each provider, records the unverified-sender responses, and fixes any payload error it finds in its own PR. Asked, 2026-12-01. |
| Test runner | `node:test` through `pnpm test:modules`, with a stubbed `fetch`, as `modules/email-plunk/files/plunk.test.ts` does. No new kind of test. |
| Outward actions | None beyond each phase's own branch and PR. |
| Phase order | Phases 1 to 3 are independent and can ship as separate PRs in any order. Phase 4 needs a person with vendor accounts and comes last because it tests merged code. |

## Approach

Three provider modules, each a copy of `email-plunk`'s shape with its own payload, auth and error table. Reuse:

- `modules/email-plunk/files/plunk.ts`: the missing-key guard, `validateBaseUrl`, `readJson`, the timeout and redirect options, and the `normalize` / `mapStatus` / `ERROR_CODES` pattern.
- `modules/email-plunk/files/env.ts` and `env.test.ts`: the preset with `requiredWhen` and `.optional()`, which `scripts/env-presets.test.ts` checks against the descriptor.
- `modules/email-plunk/provider.ts`: the test resolution shim.
- `modules/email-plunk/files/plunk.test.ts`: the stubbed-`fetch` error table test.
- `.agents/skills/create-provider/SKILL.md`, mode `email`, as the checklist.

Rejected alternatives, one line each:

- One `email-http` module with a vendor switch: breaks the one-provider-one-module rule and makes a project install code for vendors it does not use.
- Vendor SDKs everywhere: adds runtime dependencies to `packages/email` for single POST calls.

### Phase 1: `email-resend` (#406)

- `modules/email-resend/registry-item.json`: `type: "saasaloy:feature"`, `dependsOn: ["email"]`, `needs: ["vendor-account", "domain"]`, `requires.saasaloy: ">=0.13.0"`, `envVars.RESEND_API_KEY`, `envRequiredWhen`, `envServices.default: ["api"]`, the two `entries` rows, the two `files` rows.
- `files/resend.ts`: the payload mapping, the error table from Resend's errors page (`rate_limit_exceeded`, the two quota codes, `missing_api_key`, `restricted_api_key`, `suspended_api_key`, `validation_error`, `missing_required_field`, `application_error`, `service_unavailable`), and `{ id }` as `messageId`.
- `files/env.ts`, `files/env.test.ts`, `files/resend.test.ts`, `provider.ts` shim.
- Docs: the `saasaloy-email` skill (frontmatter list, env table row, provider table row, a setup runbook covering domain verification and the key), the `EMAIL_PROVIDER` description in `modules/email/registry-item.json`, `README.md` lines 118 and 132, `modules/README.md` line 71, then `pnpm docs:generate` and `pnpm docs:stale`.

Done when: `pnpm test:modules` and `pnpm test:scripts` pass, `saasaloy add email-resend` in `.dev` writes the `resend` row into `packages/email/src/providers.generated.ts` and `RESEND_API_KEY` with `# @required-when EMAIL_PROVIDER=resend` into `packages/env/.env.example`, a second `add` changes nothing, `pnpm lint` and `pnpm docs:check` pass, and `grep -c "email-resend" README.md modules/README.md` returns at least 1 for each file.

### Phase 2: `email-reloop` (#407)

- `modules/email-reloop/registry-item.json`: as Phase 1, with `RELOOP_API_KEY` required when `reloop` and `RELOOP_API_URL` in `envOptional`.
- `files/reloop.ts`: `x-api-key` auth, the payload mapping, `validateBaseUrl` on `RELOOP_API_URL`, the error table from Reloop's documented codes (`bad_request`, `unauthorized`, `payment_required`, `forbidden`, `not_found`, `payload_too_large` → `too_large`, `validation_error` with its `errors[]` detail, `rate_limited`, `internal_error`, `service_unavailable`), and `id` as `messageId`.
- Env preset, tests, shim, and the docs list from Phase 1 for `email-reloop` (the runbook adds `RELOOP_API_URL` for self-hosting and the `reply_to` domain rule).

Done when: the same checks as Phase 1 pass for `email-reloop`, and a test proves an `http://` non-loopback `RELOOP_API_URL` throws before any `fetch`.

### Phase 3: `email-ses` (#408)

- `modules/email-ses/registry-item.json`: the three `SES_*` keys required when `ses`, plus a `package-json-dependency` patch adding `aws4fetch` `1.0.20` to `packages/email/package.json` `dependencies`.
- `files/ses.ts`: an `AwsClient` from `aws4fetch` with `service: "ses"` and the region; `sign()` builds the request and the provider sends it with its own `fetch`, never `aws.fetch()`. The signed POST goes to `https://email.${SES_REGION}.amazonaws.com/v2/email/outbound-emails`, the payload mapping, the error table from the SendEmail error list, and `MessageId` as `messageId`. The region gets a format check (`/^[a-z]{2}(-[a-z]+)+-\d$/`) so a typo fails before a request goes to a wrong host.
- Env preset, tests (stubbed `fetch`; one test asserts the request carries an `authorization` header that starts `AWS4-HMAC-SHA256`; one asserts a stubbed 503 makes exactly one `fetch` call), shim.
- `aws4fetch` `1.0.20` as an exact-pinned root devDependency, so `pnpm test:modules` resolves it.
- The docs list from Phase 1 for `email-ses` (the runbook adds the IAM policy with `ses:SendEmail` only, identity verification, and the SES sandbox exit request).

Done when: the same checks as Phase 1 pass for `email-ses`, `packages/email/package.json` in `.dev` lists `"aws4fetch": "1.0.20"`, `pnpm deps:check` passes, and `wrangler deploy --dry-run` in `.dev` bundles the Worker.

### Phase 4: real sends
Attended: Resend, Reloop and AWS accounts, each with a verified sending domain. Runs after Phases 1 to 3 merge.

- From a `.dev` project, send the welcome template once through each new provider by setting `EMAIL_PROVIDER` and its keys.
- Send once more with an unverified `from` through each provider, record the real status, code and message, and add the `sender_not_verified` match to each `ERROR_CODES` table.
- Fix any payload error the real sends find, in this phase's PR.

Done when: this phase's PR records a delivered message id and an inbox screenshot or headers for each of the three providers, and each provider maps its recorded unverified-sender response to `sender_not_verified` with a test that pins it. This meets the target: one delivered message per new provider.

## Open questions

None. The grill on 2026-12-01 settled every question; see Design decisions.

## Non-goals

- No `email-loops` module: Loops sends a published template by id, to one recipient, with no message id.
- No `SES_CONFIGURATION_SET` key and no site copy change.
- No change to the `EmailProvider` interface, `ResolvedEmailMessage`, the core resolver, or the three existing providers.
- No shared HTTP helper in `packages/email`.
- No idempotency keys from callers (issue #110).
- No attachments, cc, bcc, tags, scheduled sends or vendor templates.
- No SES v1 API, SMTP transport, or SES raw MIME messages.
- No automated test against a live vendor API.
