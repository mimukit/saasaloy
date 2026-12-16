# Plan: `sms-growaloy` provider module

Grilled: 2026-12-16

## Context

The `sms` capability has four providers: `sms-console`, which sends nothing, and three Bangladeshi gateways, `sms-khudebarta`, `sms-whiteinfobd` and `sms-bulksmsdhaka`. Growaloy becomes the new SMS provider. Its API is the first one the capability has met that takes an idempotency key, and it requires that key on every real send. The core contract has no field for one, so this plan changes `packages/sms` as well as adding the provider module.

The idempotency key fixes a problem the core already names. `modules/sms/files/src/provider.ts` says a timeout must not be retryable, because the vendor may have accepted and billed the message, and a retry sends a second one-time code. With a key from the caller, Growaloy answers a repeated request with the first request's messages and charges nothing, so a retry after a timeout or a 500 becomes safe.

Success means a project runs `saasaloy add sms-growaloy`, sets `SMS_PROVIDER=growaloy` and `GROWALOY_API_KEY`, and sends a real SMS to a Bangladeshi number through `createSms(env)`. A caller that passes `idempotencyKey` and sends twice gets one SMS and one charge. No route learns which provider is active. The two shipped callers, `auth-phone` and `ecommerce`, pass a key, so the benefit reaches a project on the day it installs the provider.

Target: from a deployed Worker, one real send returns a `messageId`, and a second send with the same `idempotencyKey` returns the same `messageId` with no second charge on the wallet. Before the organization's KYC approval, the same send raises `SmsError("account_error")` with `providerCode: "verification_required"`. The repo-side check is `files/growaloy.test.ts` asserting every documented error code.

## The vendor contract

Sourced from <https://growaloy.com/docs/sms/agent.md> and the pages it links, read on 2026-12-16: `sending.md`, `reference/messages-create.md`, `idempotency.md`, `errors.md`, `rate-limits.md`, `segments.md`, `dry-run.md`, `delivery-status.md`, `retries.md`, `verification.md`, `balance-and-pricing.md`, `versioning.md`, `node.md`, `authentication.md`. No live probe yet.

**Base URL** `https://api.growaloy.com`, override with `GROWALOY_API_URL`. Paths under `/v1` are stable; a breaking change goes to `/v2`. New answer fields and new error codes can appear in `/v1`, so the provider ignores unknown fields and maps an unknown code by its HTTP status.

**Auth.** `Authorization: Bearer <key>`. A key belongs to one organization and carries scopes. A send needs `messages:write`. A person creates a key in the app at Settings > API keys, or approves a key request (an RFC 8628 device flow at `POST /v1/key-requests`). The key must stay on the server.

**Send.** `POST /v1/messages`, `Content-Type: application/json`:

```json
{ "to": ["+8801712345678"], "body": "text", "idempotencyKey": "otp-5f1c2e-1" }
```

- `to`: one Bangladeshi mobile number or a list of 1 to 1000. Growaloy accepts `+8801…`, `8801…`, `01…` and more, and stores `+8801XXXXXXXXX`. A repeated number gets one message.
- `body`: 1 to 1600 characters. GSM-7 is 160 per segment, then 153; UCS-2 (Bangla, emoji) is 70, then 67. Growaloy picks the encoding; there is no flag.
- `idempotencyKey`, or the `Idempotency-Key` header (the header wins): 1 to 128 characters, trimmed. **A real send without one answers 400 `invalid_input`.**
- `dryRun: true`: checks the key, the scope, the input and the balance, sends and charges nothing, needs no key, works before KYC, and answers `wouldPassVerification`.
- **No sender field.** Growaloy picks the route and the sender. Rate limits: none per key today on `/v1/messages`, but code must handle 429.

**Send success.** `201` with `{ messages: [...], replayed: false, skipped: [...] }`, one message per recipient in status `queued`, each with `id`, `to`, `segments`, `encoding`, `cost` (paisa). A repeated idempotency key answers `200` with the first request's messages and `replayed: true`, charges nothing, and does not read the new body. `skipped` lists opted-out numbers, which get nothing and cost nothing. When every number opted out, `messages` is empty. The batch is one charge: when the wallet cannot pay for all of it, nothing is sent.

**Errors.** Every error is `{ "error": { "code", "message" } }`. `message` is for a person and can change.

| HTTP | Code | Meaning |
|---|---|---|
| 400 | `invalid_input` | A field is missing or wrong, broken JSON, or a real send with no idempotency key |
| 401 | `unauthorized` | Key missing, wrong, expired or deleted |
| 402 | `insufficient_balance` | The wallet cannot pay; nothing sent |
| 403 | `forbidden` | The key lacks `messages:write` |
| 403 | `verification_required` | The organization's KYC is not approved; API keys cannot send |
| 403 | `phone_required` | App test send only; never answered to an API key |
| 404 | `not_found` | No such id or path |
| 409 | `conflict` | State clash (retry endpoint, contacts, campaigns) |
| 415 | `unsupported_media_type` | Body is not JSON |
| 422 | `quiet_hours`, `export_too_large` | Campaigns and exports only |
| 429 | `rate_limited` | Too many requests, `Retry-After` in seconds; nothing sent or charged |
| 500 | `internal_error` | Growaloy failed; retry with the same idempotency key |

A real send checks the key, the scope, the input, the idempotency key, then the verification, then the balance. A network error or timeout has no body; Growaloy says to retry it with the same key, the same as a 500.

**After the send.** Delivery status is by polling only (`GET /v1/messages/{id}`, scope `messages:read`); Growaloy has no webhooks. A failed message can be resent with `POST /v1/messages/{id}/retry`. Both are out of scope here.

## Design decisions (settled)

| Decision | Resolution |
|----------|-----------|
| Provider or driver | **Provider.** A stateless HTTP send with nothing to migrate, the same side of ADR 0033 and ADR 0037 as the other three Bangladeshi providers. |
| Names | Module `sms-growaloy`, provider name `growaloy` (the `SMS_PROVIDER` value), env prefix `GROWALOY_`. The env keys match the vendor's own docs, so a person who follows the Growaloy runbook gets the same names. |
| Template | The `sms-bulksmsdhaka` shape, file for file: `registry-item.json`, a test-only `provider.ts` shim, `files/growaloy.ts`, `files/env.ts`, `files/growaloy.test.ts`, `files/env.test.ts`. No skill folder, no scaffold, no npm dependency. |
| Idempotency key in the core | **Add `idempotencyKey?: string` to `SmsMessage`** in `modules/sms/files/src/provider.ts` (owner decision, 2026-12-16). The core passes it unchanged to `ResolvedSmsMessage`. The core rejects an empty or whitespace-only key with `invalid_message`, and sets no length cap, because the cap is the vendor's. A provider whose vendor has no key ignores the field. Recorded in ADR 0078. |
| Retry rule | `RETRYABLE_CODES` does not change. A provider may now mark an ambiguous failure (timeout, network error, 5xx, unreadable body) `retryable: true` only when it sent the caller's own `idempotencyKey` to a vendor that deduplicates on it. Without a caller key, the rule stays as it is today: ambiguous means not retryable. The `RETRYABLE_CODES` comment and the SKILL's retry section say this. |
| Key fallback | **The key is recommended, not required** (grill Q3). With no caller key, the provider sends `crypto.randomUUID()` so Growaloy accepts the send. That key gives no retry protection, so ambiguous failures stay `retryable: false`. |
| Key normalization | The core does not trim or change the key (grill Q7). It rejects an empty or whitespace-only key with `invalid_message`. Growaloy trims on its side. |
| Key content | A key never holds an OTP code or a hash of one (grill Q17). A 6-digit code has 10^6 values, so a hash is easy to reverse, and a key can appear in error text and logs. The JSDoc and the SKILL say this. |
| Replay check | On a `replayed: true` answer, the provider compares the answer with the request (grill Q4, Q11). It throws `invalid_message`, not retryable, with `growaloy: idempotency key <key> was used for a different message` when a message's `body` differs from the sent body, when a message's `to` is not in the sent list, or when a sent recipient is in neither `messages` nor `skipped`. Growaloy does not read the second body or numbers on a replay, so without this check a reused key silently sends nothing new. |
| Key length | Over 128 characters raises `invalid_message` in the provider before any request. Growaloy trims the key, so the provider sends it as given. |
| Key transport | The `Idempotency-Key` header, as the vendor's own `node.md` client does. Not also in the body. |
| Endpoint and batching | **One `POST /v1/messages` with the whole `to` list** (owner decision, 2026-12-16). One Workers subrequest, one all-or-nothing charge, per-recipient results. More than 1000 recipients raises `invalid_message` before any request; a larger broadcast goes on the `queue` capability. |
| Transport | Bearer header, JSON body, `Accept: application/json`, `redirect: "manual"` and a refused 3xx, as in the other providers, so the key never goes to another host. `AbortSignal.timeout(15_000)`, the value the other providers use. |
| Env keys | `GROWALOY_API_KEY`, required while `SMS_PROVIDER=growaloy` (ADR 0070 `requiredWhen`). `GROWALOY_API_URL`, optional, default `https://api.growaloy.com`; the code appends `/v1/messages` and strips trailing slashes. `envServices` is `api` only. |
| Key scope | The SKILL tells the owner to give the key `messages:write` only. The provider reads nothing, so `messages:read` and `wallets:read` are not needed. |
| Sender | Growaloy has no sender field. The provider ignores `message.from` and `SMS_FROM` (grill Q2), and the SKILL says so. A provider swap must not break a caller that sets a sender, and `SMS_FROM` can stay set for another installed provider. |
| Geographic scope | **Bangladesh only.** Every recipient must match `^\+880\d{10}$`, the same guard and the same comment pointing at `modules/validators/files/src/phone.ts` as the other Bangladeshi providers. All recipients are checked before the request. The provider sends the core's E.164 value as is. |
| Body cap | A body over 1600 code points (`[...body].length`) raises `message_too_long` before any request. Grill Q1 chose UTF-16 units (`body.length`) as the same count or stricter; the Phase 1 probe on 2026-12-16 showed that Growaloy counts code points (1600 emoji pass, 1601 fail), so the provider uses the plan's recorded fallback. A UTF-16 count would refuse valid bodies of 801 to 1600 emoji. This is the first shipped provider that raises `message_too_long`, so the SKILL's "Not proven yet" section loses that entry. |
| `invalid_input` | A 400 `invalid_input` after the provider's guards pass is `provider_error`, not retryable (grill Q5). It means the docs and the provider disagree, and `invalid_message` is the core's code for a caller's mistake. |
| Success detection | HTTP 200 or 201 with a JSON `messages` array. `replayed: true` is a success. A readable 2xx without a `messages` array is `provider_error`, not retryable. A 2xx whose body cannot be read is `provider_error`, retryable with a caller key and not retryable without one, as the error map says: the send may have gone out, and a retry with the same key returns the first send and charges nothing (settled 2026-12-16, PR #451). |
| `messageId` | The first entry of `messages[]`, its `id`. A replay returns the first request's id, so a retried send returns the same `messageId`. |
| Opted-out recipients | `messages` empty and `skipped` not empty raises `opted_out`, not retryable, `providerCode: "skipped"`. A partial skip is a success; the SKILL says skipped numbers get nothing. |
| `providerCode` | The vendor's `error.code`, verbatim. For a response with no readable code, the HTTP status as a string. |
| Bangla encoding | Growaloy picks GSM-7 or UCS-2 from the text; the provider sends the body as is. |
| Live verification | The organization is not KYC-approved yet (owner, 2026-12-16). Phase 1 checks the key with a dry run. Phase 7 sends for real after the approval, and it blocks the merge (grill Q12). |
| ADR scope | ADR 0078 covers `sms` only (grill Q6). It names `email` as a possible later candidate and changes nothing there. |
| Update notes | `modules/sms/update-notes/0003-*`, `modules/auth-phone/update-notes/0004-*` and `modules/ecommerce/update-notes/0007-*`, each in the format of the module's latest note (grill Q8, Q16). |
| `ecommerce` key | `order-<order.id>-<status>` in `notifyBuyer`, with no retry (grill Q10, Q15). `ORDER_TRANSITIONS` moves one way, so each status is entered once, and a repeated move sends one SMS. The key uses `order.id`, a text primary key, never the order number: the number is a serial in each deployment and collides when staging and production share one Growaloy organization. |
| `auth-phone` key and retry | `sendLoginCode` makes one `crypto.randomUUID()` per call and passes it as the key (grill Q14). On an `SmsError` with `code: "provider_error"` and `retryable: true`, it sends once more with the same key and no delay. It never retries `rate_limited`, because `SmsError` has no `Retry-After` value and an immediate retry gets the same 429. It writes one `sms_messages` row per call: `sent` when either attempt succeeds, `failed` only when the retry also fails. The worst case is 30 s on the request (2 × 15 s). Under a provider with no vendor key, `retryable` is never `true` on an ambiguous failure, so the retry does not run there. |
| Outward actions | The grill approved one action: commit this plan to `main` and push (grill Q13). No follow-up issues: Phase 6 covers the callers. |
| Tests | `node:test` with a stubbed `fetch` and no network, beside the source in `files/`, run by `pnpm test:modules`, the same as `modules/sms-bulksmsdhaka/files/bulksmsdhaka.test.ts`. The core change is tested in `modules/sms/files/src/define.test.ts` and `provider.test.ts`. The caller changes use vitest (`*.vitest.ts`), the runner these modules already use for database-backed tests: extend `modules/ecommerce/files/api/lib/ecommerce/orders.vitest.ts`, and add `modules/auth-phone/files/auth/phone.vitest.ts` on the same pattern. Each registers a recording `SmsProvider` after the generated spread, so the test reads the key and counts the sends. |

**Error map.** The `SmsError` message carries the vendor's `error.message`. "Caller key" means the caller passed `idempotencyKey`.

| `SmsErrorCode` | Growaloy answer | `retryable` |
|---|---|---|
| `account_error` | 401 `unauthorized`, 402 `insufficient_balance`, 403 `forbidden`, 403 `verification_required` | false |
| `rate_limited` | 429 `rate_limited` | true (nothing sent or charged) |
| `provider_error` | 500 `internal_error`, any other 5xx, a timeout, a network error, an unreadable body | true with a caller key, else false |
| `provider_error` | 400 `invalid_input`, 404, 409, 415, 422, `phone_required`, a refused 3xx, an unknown 4xx code | false |
| `opted_out` | 2xx with empty `messages` and non-empty `skipped` | false |
| `invalid_number` | a recipient that fails the `+880` guard (provider-raised) | false |
| `message_too_long` | a body over 1600 characters (provider-raised) | false |
| `invalid_message` | more than 1000 recipients, a key over 128 characters, or a replay whose body or recipients differ from the request (provider-raised) | false |

`insufficient_balance` and `verification_required` are `account_error`, not retryable: an operator must top up or finish KYC. After a top-up, the same call with the same key goes through, because the 402 made no messages. A refused redirect is not retryable even with a caller key, because it is a configuration fault.

## Approach

Reuses `modules/sms-bulksmsdhaka/` as the structural template (the newest provider, Bearer header, string error codes) and `.agents/skills/create-provider/SKILL.md` (mode `sms`) as the checklist. Registration is two `entries` rows, `sms.providers` and `sms.envPresets`. The core change is one optional field, one validation and comments; no other provider changes.

```text
modules/sms/files/src/provider.ts     SmsMessage.idempotencyKey, retry-rule comment
modules/sms/files/src/define.ts       reject an empty key
modules/sms-growaloy/
  registry-item.json
  provider.ts                         test-only shim, re-exports ../sms/files/src/provider
  files/growaloy.ts                   ->  @sms/providers/growaloy.ts
  files/env.ts                        ->  @sms/env/growaloy.ts
  files/growaloy.test.ts              repo-only
  files/env.test.ts                   repo-only
```

Rejected: a provider-made UUID with no core change. It ships with no core change, but it leaves Growaloy's main benefit unused and every timeout stays unsafe to retry. Rejected: one request per recipient, which costs one subrequest per number and hides nothing that the batch answer does not already report per recipient.

### Phase 1: account and key check (#450)

Attended: the owner's Growaloy organization and an API key with `messages:write`.

- Create the key in the app at Settings > API keys, and put it in `packages/env/.env` of the `.dev/` playground, never in the repo.
- Run the dry run from `agent.md` step 7 with `curl`, and record the HTTP status and body in this plan, with the key left out.
- Run one real send with `curl` and an idempotency key, and record the 403 `verification_required` body.
- Run one dry run with a wrong key, and record the 401 body.
- Run two dry runs that probe the 1600 cap: one body of 800 emoji (1600 UTF-16 units, 800 code points) plus one more emoji, and one body of 1601 ASCII characters. Record which count Growaloy uses.

Done when: this plan holds the five recorded answers, they match the shapes in "The vendor contract" or the plan names each difference, and the "Body cap" row names the count Growaloy uses.

### Phase 2: idempotency key in the core (#450)

- `SmsMessage.idempotencyKey?: string` in `modules/sms/files/src/provider.ts`, with a JSDoc: what it is for, make it from the event (`otp-<attempt>-<n>`, `order-<id>-shipped`), a new key per new message, and a provider without vendor support ignores it.
- Rewrite the `RETRYABLE_CODES` comment to state the new rule from Design decisions.
- `define.ts`: an empty or whitespace-only key raises `invalid_message`. `resolve` passes the key through.
- Tests in `define.test.ts`: the key reaches the provider unchanged, an absent key stays absent, an empty key throws `invalid_message` before the provider is called.
- ADR 0078 `docs/adr/0078-adr-an-sms-send-carries-an-optional-idempotency-key-2026-12-16.md`: the field, the retry rule, the fallback, and why the core sets no length cap.
- An update note in `modules/sms/update-notes/` for projects that already have `packages/sms`, in the format of `0002-activity-group.md`.

Done when: `pnpm test:modules` passes with the new core tests, and the existing provider tests pass with no change.

### Phase 3: descriptor and env preset (#450)

- `registry-item.json` copied from `sms-bulksmsdhaka`: `dependsOn: ["sms"]`, `needs: ["vendor-account"]`, `stage: "scale"`, the two `files`, the two `entries` rows, `envVars` descriptions in the house style (what it is, where to get it, where it is read, what breaks when it is wrong), `envRequiredWhen`, `envOptional: ["GROWALOY_API_URL"]`.
- `files/env.ts`: `growaloyEnvPreset` with `requiredWhen`, and `growaloyEnv()`.
- `files/env.test.ts`, modeled on Bulk SMS Dhaka's.

Done when: `scripts/env-presets.test.ts` and `scripts/provider-selection.test.ts` pass with the new descriptor, and `files/env.test.ts` passes.

### Phase 4: the provider and its test (#450)

`files/growaloy.ts`, one export `growaloy(): SmsProvider`, as Design decisions sets out: key check, recipient-count check, body-length check, idempotency-key length check, `+880` guard over every recipient, one POST with the Bearer and `Idempotency-Key` headers, timeout and refused redirect, success detection, error map, first message id returned.

`provider.ts` shim, and `files/growaloy.test.ts` covering:

- A 201 returns the first `messages[].id`. A 200 with `replayed: true` returns the first id too.
- The request goes to `<GROWALOY_API_URL>/v1/messages`, a trailing slash on the URL included, with `Authorization: Bearer <key>`, `Idempotency-Key`, and a body of exactly `{ to, body }` with `to` as an array.
- A caller key is sent verbatim. With no caller key, the header holds a UUID, and two sends get two different UUIDs.
- Each row of the error map gives the right `SmsErrorCode`, `providerCode` and `retryable`, in one table.
- A 500, a timeout and an HTML 502 are retryable with a caller key and not retryable without one. A 429 is retryable either way. A 3xx is never retryable.
- An error body with no `error.code` uses the HTTP status as `providerCode`. An unknown 4xx code is `provider_error`, not retryable.
- Empty `messages` with a non-empty `skipped` throws `opted_out`. A partial skip returns the first id.
- A non-`+880` recipient anywhere in `to`, a body of 1601 characters, 1001 recipients, a key of 129 characters and a missing API key each throw before any request.
- `message.from` and `SMS_FROM` never reach the request.
- A `replayed: true` answer with the same body and recipients returns the first id. A replay with a different body, a recipient that was not sent, or a sent recipient missing from both `messages` and `skipped` throws `invalid_message`, not retryable.
- A body of 1600 code points passes, and 1601 throws `message_too_long`, emoji included (Phase 1 found the code-point count).

Done when: `pnpm test:modules` runs the new test and it passes.

### Phase 5: docs and listings (#450)

- `modules/sms/skills/saasaloy-sms/SKILL.md`: the description line, the provider table row, a "Growaloy (Bangladesh)" section (key with `messages:write`, KYC before a real send, the dry run in `curl` to check a key, `SMS_PROVIDER`, no sender), the idempotency key in "Send from a route" with an OTP example, the new retry rule, the opted-out note, the 1000-recipient and 1600-character limits, troubleshooting lines for `unauthorized`, `forbidden`, `insufficient_balance` and `verification_required`, the "Not proven yet" update for `message_too_long`, and the `remove sms` note.
- `SMS_PROVIDER` description in `modules/sms/registry-item.json` and in `modules/sms/files/src/env-preset.ts`.
- Provider lists in `README.md`, `modules/README.md`, `CONTEXT.md` (and an "Idempotency key" glossary entry), `docs/wiki/reference.md`, `apps/web/src/lib/module-catalog.test.ts` (list and count), and `packages/cli/templates/base/packages/ui/src/content/landing.ts`. Find any list the Bulk SMS Dhaka PR touched that this one misses with `git log --stat -- modules/sms-bulksmsdhaka`.
- `pnpm docs:generate`, then `pnpm docs:stale` for the pages `docs/wiki/.wikimap.yaml` maps to these paths.

Done when: `pnpm docs:check` shows no difference and the module catalog test passes.

### Phase 6: idempotency keys in `auth-phone` and `ecommerce` (#450)

- `modules/ecommerce/files/api/lib/ecommerce/order-flow.ts`, `notifyBuyer`: pass `idempotencyKey: \`order-${order.id}-${status}\`` to `send()`. No retry.
- `modules/auth-phone/files/auth/phone.ts`, `sendLoginCode`: one `crypto.randomUUID()` per call, passed as the key, and one retry on a retryable `provider_error`, as Design decisions sets out. One `sms_messages` row per call.
- The tests from the Tests row: the order key reaches the provider, a second `notifyBuyer` for the same order and status passes the same key, the login key is a UUID, a retryable `provider_error` is retried once with the same key, `rate_limited` and a non-retryable error are not retried, and a failed retry writes one `failed` row.
- The update notes for both modules, and the key and retry lines in `modules/auth-phone/skills/saasaloy-auth-phone/SKILL.md` and `modules/ecommerce/skills/saasaloy-ecommerce/SKILL.md`.

Done when: `pnpm scaffold:check --modules=auth-phone,ecommerce,sms-growaloy` passes, which runs the new `*.vitest.ts` cases in a scaffolded project, and a send through `sms-console` from both callers still works with no change the user can see.

### Phase 7: install and live verification (#450)

Attended: the organization's KYC approval by Growaloy, and wallet balance for a few messages. This phase blocks the merge.

- In `.dev/`: `saasaloy add sms-growaloy`, confirm the rows land in `providers.generated.ts` and `env-preset.generated.ts`, run `add` again and confirm nothing changes, and confirm the key appears in `packages/env/.env.example`.
- Before the approval: send through `wrangler dev` and confirm `account_error` with `providerCode: "verification_required"`.
- After the approval: send one English and one Bangla SMS through a deployed Worker, with an `idempotencyKey`, and read the `messageId`. Confirm the Bangla text arrives readable.
- Send the English message again with the same key, and confirm the same `messageId` and no second charge in the wallet.
- Sign in with a phone code through `auth-phone` and confirm one SMS arrives. Move a test order to `confirmed` and confirm one SMS arrives.
- Send once with a wrong key, and confirm `account_error` with `providerCode: "unauthorized"`.
- Record each live answer in this plan, with the key left out.

Done when: the repo's done-gate passes, the deployed Worker send returns a `messageId`, the repeated send with the same key returns the same `messageId` with one charge on the wallet, the Bangla message arrives readable, and the wrong-key send gives `providerCode: "unauthorized"`.

## Live results

Recorded on 2026-12-16 with an API key of the owner's organization (scopes `messages:write`, `messages:read`, `wallets:read`), KYC already approved, a wallet of 10000 paisa and one test number. The key and the number are left out.

**Phase 1.** Every probe was a dry run, because the organization was already approved and a real send charges the wallet. The real sends are in Phase 7.

| Probe | Answer |
|---|---|
| Dry run, valid key, 14 ASCII characters | 200 `{"dryRun":true,"balanceAfter":9965,"cost":35,"recipients":1,"segments":1,"skipped":[],"wouldPassVerification":true}` |
| Dry run, wrong key | 401 `{"error":{"code":"unauthorized","message":"invalid api key"}}` |
| Dry run, 1600 ASCII | 200, 11 segments, cost 385 |
| Dry run, 1601 ASCII | 400 `{"error":{"code":"invalid_input","message":"body: Too big: expected string to have <=1600 characters"}}` |
| Dry run, 800 and 801 emoji | 200 both, 25 segments, cost 875 |
| Dry run, 1600 emoji (3200 UTF-16 units) | 200, 49 segments, cost 1715 |
| Dry run, 1601 emoji | 400 `invalid_input`, the same message as 1601 ASCII |
| Dry run, 1600 and 1601 Bangla characters | 200 and 400 |
| Dry run, 70 and 71 Bangla characters | 1 segment (cost 35) and 2 segments (cost 70) |
| Send with `to: ["123"]` | 400 `{"error":{"code":"invalid_input","message":"to: Invalid input"}}` |

Differences from "The vendor contract":

- The dry run answers 200, not 201, and its shape is `dryRun`, `balanceAfter`, `cost`, `recipients`, `segments`, `skipped` and `wouldPassVerification`. The provider never sends a dry run, so nothing changes.
- The 1600 cap counts code points. The "Body cap" row now says so, and the provider counts the same way.
- The 403 `verification_required` body was not recorded, because the organization was already approved. The unit tests cover the mapping.

**Phase 7.** The provider ran from the scaffolded project of `pnpm scaffold:check --modules=auth-phone,ecommerce,sms-growaloy,sms-console,kv-memory,payment-console,storage-memory --keep`, with `SMS_PROVIDER=growaloy`. The login code went through the api Worker on `vite dev`, which runs `workerd`. No Worker was deployed to Cloudflare.

| Step | Answer |
|---|---|
| English send with an `idempotencyKey` | `messageId` `7e01cfed-3e60-4369-bfbd-375c7aadd169`, GSM-7, 1 segment, wallet 10000 to 9965 |
| The same send again, same key | the same `messageId`, wallet stays at 9965 |
| Same key, a different body | `invalid_message`, `providerCode: "replayed"`, "growaloy: idempotency key … was used for a different message" |
| Bangla send with an `idempotencyKey` | `messageId` `dae7e856-7c11-4841-8fc4-f265ab465037`, UCS-2, 1 segment, wallet 9965 to 9930 |
| Status 20 seconds later (`GET /v1/messages/{id}`) | both `sent` |
| Wrong key | `account_error`, `providerCode: "unauthorized"`, `retryable: false` |
| `POST /auth/phone-number/send-otp` on the Worker | 200, one `sms_messages` row: `login_code`, `growaloy`, `sent`, `providerRef` `6e76a2a8-6772-45af-820d-59bbefcb79c2` |
| `notifyBuyer` on a new order, `confirmed` twice | two `sent` rows with the same `providerRef`; the wallet goes down on the first move only |

## Open questions

The grill on 2026-12-16 settled every open point: the character count for the cap (Q1), the sender (Q2), the key fallback (Q3), the replay check (Q4, Q11), the `invalid_input` mapping (Q5), the ADR scope (Q6), the callers (Q10, Q14, Q15) and the publish step (Q13). The Phase 1 probe settled the last point:

- **Character count.** Settled by the Phase 1 probe on 2026-12-16: Growaloy counts code points, and the provider counts the same way.

## Non-goals

- Delivery status, message events, the message retry endpoint and the wallet balance. `SmsProvider` has one method.
- Contacts, contact groups and campaigns.
- The dry run in code. A dry run sends nothing and returns no message id; the owner runs it with `curl`.
- The key-request device flow in code. The SKILL mentions it; the owner creates the key.
- The MCP server.
- Storing the idempotency key in the `sms_messages` log.
- A retry in `ecommerce`. `notifyBuyer` logs a failure and never fails the move, and the key alone stops a repeated move from sending twice.
- A key from any caller other than `auth-phone` and `ecommerce`.
- A `Retry-After` field on `SmsError`.
- International numbers.
- A skill folder. The capability runbook documents providers.
