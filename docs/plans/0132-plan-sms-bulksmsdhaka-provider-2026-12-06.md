# Plan: `sms-bulksmsdhaka` provider module

Grilled: 2026-12-06

## Context

The `sms` capability has three providers: `sms-console`, which sends nothing, and two Bangladeshi gateways, `sms-khudebarta` and `sms-whiteinfobd`. A project that buys SMS from [Bulk SMS Dhaka](https://bulksmsdhaka.net/) cannot use it. Bulk SMS Dhaka's v2 API is the cleanest vendor shape the capability has met so far: real HTTP status codes, string error codes, a `success` flag, and IP whitelisting that is optional for single sends. That last point matters for Workers, which have no fixed egress IP, so this provider can run on a deployed Worker without the relay pattern that White Info BD needs (plan 0131).

Success means a project runs `saasaloy add sms-bulksmsdhaka`, sets `SMS_PROVIDER=bulksmsdhaka`, `SMS_FROM` and `BULKSMSDHAKA_API_KEY`, and sends a real SMS to a Bangladeshi number through `createSms(env)`, with no change to `packages/sms` and no route that learns which provider is active.

Target: one live send from a deployed Worker returns a `messageId`, and a send with a wrong key surfaces `SmsError("account_error")` with `providerCode: "INVALID_API_KEY"`. The repo-side check is `files/bulksmsdhaka.test.ts` asserting every documented error code.

## The vendor contract

Sourced from <https://bulksmsdhaka.net/developers/v2>, read on 2026-12-06. No live probe yet.

**Base URL** `https://bulksmsdhaka.net/api/v2`. Standard port 443, so the Khudebarta port-stripping trap does not apply.

**Auth.** `Authorization: Bearer <key>` or `X-API-Key: <key>`. A key in the query string is refused with `KEY_IN_URL`, and a key in the body is ignored. IP whitelisting is optional for `sms/send` and required for `sms/bulk` and `sms/dynamic`. The same key works for v1 and v2.

**Send.** `POST /api/v2/sms/send`, `Content-Type: application/json`:

```json
{ "to": "8801712345678", "sender_id": "SENDER", "message": "text" }
```

`to` is one number, `017XXXXXXXX` or `88017XXXXXXXX`. `sender_id` is an approved masking id, or `"1234"` for non-masking. Long messages split into parts, 160 characters (English) or 70 (Bangla) per part, each part charged. The page names no encoding flag. `sms/send` takes no `Idempotency-Key`.

**Send success** (HTTP 200): `{ "success": true, "data": { "message_id": <int>, "to", "sender_id", "status": "Pending", "sms_count", "cost" } }`.

**Errors** (HTTP 4xx/5xx): `{ "success": false, "error": { "code", "message", "fields"?, "rejected"? } }`. The docs say nothing is charged for a request that returns an error.

| Code | HTTP | Meaning |
|---|---|---|
| `MISSING_API_KEY` | 401 | No key header |
| `INVALID_API_KEY` | 401 | Key matches no account |
| `KEY_IN_URL` | 400 | Key sent in the URL |
| `TOO_MANY_FAILED_ATTEMPTS` | 429 | 20 bad-key requests from one IP in 10 minutes |
| `ACCOUNT_INACTIVE` | 403 | Account not approved or suspended |
| `IP_NOT_ALLOWED` | 403 | Whitelisting on, caller IP not listed |
| `VALIDATION_ERROR` | 422 | Missing or wrongly typed field |
| `INVALID_NUMBER` | 422 | Not a valid Bangladeshi mobile number |
| `SENDER_NOT_APPROVED` | 422 | Sender id not approved |
| `SPAM_DETECTED` | 422 | Text holds a blocked word |
| `CONTENT_BLOCKED` | 422 | Text holds a link the account may not send |
| `INSUFFICIENT_BALANCE` | 402 | Balance too low |
| `FLOOD_LIMIT` | 429 | More than 3 messages to one number in 10 minutes |
| `RATE_LIMITED` | 429 | Too many requests in one minute, honour `Retry-After` |
| `DAILY_LIMIT_REACHED` | 429 | Daily API spend limit used up |
| `FEATURE_DISABLED` | 403 | SMS not in the plan |
| `LIMIT_REACHED` | 403 | A vendor-set sending limit |
| `REQUEST_REFUSED` | 422 | Refused, reason in `error.message` |
| `SERVER_ERROR` | 500 | Vendor-side failure, nothing charged |

Batch-only codes (`NO_VALID_RECIPIENTS`, `TOO_MANY_RECIPIENTS`, `IP_WHITELIST_REQUIRED`, `BATCH_NOT_FOUND`) and routing codes (`NOT_FOUND`, `METHOD_NOT_ALLOWED`) cannot come from a correct `sms/send` call. Other endpoints (`sms/bulk`, `sms/dynamic`, `sms/status`, `sms/batch/{id}`, `balance`) are out of scope except `balance`, which Phase 4 uses by hand to test the key.

## Design decisions (settled)

| Decision | Resolution |
|----------|-----------|
| Provider or driver | **Provider.** A stateless HTTP send with nothing to migrate, the same side of ADR 0033 and ADR 0037 as `sms-khudebarta` and `sms-whiteinfobd`. |
| Names | Module `sms-bulksmsdhaka`, provider name `bulksmsdhaka` (the `SMS_PROVIDER` value), env prefix `BULKSMSDHAKA_`. Singular module name, per AGENTS.md. One word, the same style as `whiteinfobd`. Rejected: `bsd` (unreadable, collides with the OS name) and `bulksms-dhaka` (breaks the one-word provider name). |
| Template | Copy the `sms-whiteinfobd` shape file for file, which is the `sms-khudebarta` shape: `registry-item.json`, a test-only `provider.ts` shim, `files/bulksmsdhaka.ts`, `files/env.ts`, `files/bulksmsdhaka.test.ts`, `files/env.test.ts`. No skill folder, no scaffold, no npm dependency. |
| Endpoint | **`POST /api/v2/sms/send`, one request per recipient.** Rejected: `sms/bulk`. It returns per-number results and takes an `Idempotency-Key`, which is better on paper, but it requires IP whitelisting, and a Worker has no fixed egress IP. A provider that works only behind a relay is worse than a loop. Rejected: v1 (`/api/sendtext`), which allows the key in the URL and always answers HTTP 200. |
| Transport and auth | `Authorization: Bearer <key>`, the same header as White Info BD (`X-API-Key` also works and is not used), JSON body, `Accept: application/json`. `redirect: "manual"` and a refused 3xx, as in Khudebarta and White Info BD, so the key never goes to another host. |
| Env keys | `BULKSMSDHAKA_API_KEY`, required while `SMS_PROVIDER=bulksmsdhaka` (ADR 0070 `requiredWhen`). `BULKSMSDHAKA_API_URL`, optional, host only, default `https://bulksmsdhaka.net`; the code appends `/api/v2/sms/send` and strips trailing slashes, the same shape as `whiteinfobd.ts`. It serves a test host or a relay. The sender is the capability's `SMS_FROM`; no module key for it. `envServices` is `api` only. |
| Success detection | **`success === true` in the body and a `data.message_id` present.** The HTTP status is not trusted alone: a proxy can answer 200 with an HTML page. A body with `success: false` is mapped by `error.code` whatever the status. A 2xx body with no `success: true` is `provider_error`, not retryable. |
| Geographic scope | **Bangladesh only.** Every recipient must match `^\+880\d{10}$`, the same guard and the same comment pointing at `modules/validators/files/src/phone.ts` as the other two Bangladeshi providers. All recipients are checked before the first request. |
| Number format | Strip the `+` from the core's E.164 value: `+8801712345678` becomes `8801712345678`, a documented form. |
| Sender | Required. A missing `message.from` raises `SmsError("invalid_message")` before any request. The runbook says `SMS_FROM=1234` selects non-masking. |
| Multiple recipients | Sequential loop, stop at the first rejection, the same as both other Bangladeshi providers. Earlier recipients stay sent. |
| `messageId` | The first recipient's `data.message_id`, converted to a string (the vendor returns an integer). A success with no `message_id` throws `provider_error`, not retryable. |
| `providerCode` | The vendor's `error.code` string, verbatim (`"INVALID_API_KEY"`). For a response with no readable code, the HTTP status as a string. |
| Retry | **`retryable: true` only for `RATE_LIMITED` and `SERVER_ERROR`.** The vendor confirms it did not send, and the docs state no charge on any error response, which meets the core's rule in `modules/sms/files/src/provider.ts`. `SERVER_ERROR` counts only as the JSON `error.code`; a bare 5xx or an HTML page stays `retryable: false`, the same reasoning as Khudebarta's `-62`. `FLOOD_LIMIT` is `rate_limited` with `retryable: false`: the window is 10 minutes, so a caller retry with a backoff of seconds hits it again, and an OTP flow should tell the person to wait. Every `fetch` failure, timeout, refused redirect and unreadable body stays `retryable: false`, because `sms/send` has no idempotency key and the message may have gone out. |
| `Retry-After` | Not surfaced. `SmsError` has no field for it and this plan does not change the contract. The runbook names the 3-per-10-minutes flood limit, which matters for OTP resend buttons. |
| Request timeout | `AbortSignal.timeout(15_000)` per request, the value both other providers use. |
| Accepted status | `success: true` with a `message_id` is accepted whatever `data.status` holds. `SmsProvider` has no pending or failed state after acceptance, and a later `Failed` is refunded. Phase 4 records the observed status. |
| IP whitelist | The runbook tells the owner to leave whitelisting off for a Worker, or to point `BULKSMSDHAKA_API_URL` at a relay with a fixed IP. `IP_NOT_ALLOWED` gets a troubleshooting line. No code. |
| Bangla encoding | The provider sends the body as is, with no flag. If Phase 4 shows a garbled Bangla message, the PR stops and the plan goes back to a re-grill. No guessed parameter. |
| Live verification | Runs before the PR merges, attended, on the owner's Bulk SMS Dhaka account. If the masking sender id is not yet approved, the first send may use non-masking `1234`, and the plan records it. |
| Plan publish | Commit this plan to `main` and push. No other outward action is approved by this grill. |
| Tests | `node:test` with a stubbed `fetch` and no network, beside the source in `files/`, run by `pnpm test:modules`. Same runner and layout as `modules/sms-whiteinfobd/files/whiteinfobd.test.ts`. Table-driven over the error map. |

**Error map.** The SmsError message carries the vendor `error.message`.

| `SmsErrorCode` | Bulk SMS Dhaka `error.code` | `retryable` |
|---|---|---|
| `invalid_number` | `INVALID_NUMBER` | false |
| `account_error` | `MISSING_API_KEY`, `INVALID_API_KEY`, `TOO_MANY_FAILED_ATTEMPTS`, `ACCOUNT_INACTIVE`, `IP_NOT_ALLOWED`, `SENDER_NOT_APPROVED`, `INSUFFICIENT_BALANCE`, `DAILY_LIMIT_REACHED`, `FEATURE_DISABLED`, `LIMIT_REACHED` | false |
| `rate_limited` | `RATE_LIMITED` | true |
| `rate_limited` | `FLOOD_LIMIT` | false |
| `provider_error` | `SERVER_ERROR` (JSON body) | true |
| `provider_error` | `SPAM_DETECTED`, `CONTENT_BLOCKED`, `REQUEST_REFUSED`, `VALIDATION_ERROR`, `KEY_IN_URL`, the batch and routing codes, a missing `error.code`, and every undocumented code | false |

`DAILY_LIMIT_REACHED` is `account_error`, not `rate_limited`: it clears at a day boundary or when an operator raises the limit, and a caller retry loop does not fix it. `SPAM_DETECTED` and `CONTENT_BLOCKED` stay `provider_error` for the reason Khudebarta's content codes do: a `content_rejected` code would change `packages/sms`. `opted_out`, `unroutable` and `message_too_long` never come from this provider.

## Approach

Reuses `modules/sms-whiteinfobd/` as the structural template, since it is the newest provider and already has the house style for a Bearer-header REST gateway, and `.agents/skills/create-provider/SKILL.md` (mode `sms`) as the checklist. Registration is two `entries` rows, `sms.providers` and `sms.envPresets`, so no core file changes.

```text
modules/sms-bulksmsdhaka/
  registry-item.json
  provider.ts                  test-only shim, re-exports ../sms/files/src/provider
  files/bulksmsdhaka.ts        ->  @sms/providers/bulksmsdhaka.ts
  files/env.ts                 ->  @sms/env/bulksmsdhaka.ts
  files/bulksmsdhaka.test.ts   repo-only
  files/env.test.ts            repo-only
```

The provider differs from `whiteinfobd.ts` in three places: it reads `success` and `error.code` instead of a numeric `code`, the error map is a string switch, and three codes are retryable.

### Phase 1: descriptor and env preset (#428)

- `registry-item.json` copied from `sms-whiteinfobd`: `dependsOn: ["sms"]`, `needs: ["vendor-account"]`, `stage: "scale"`, the two `files`, the two `entries` rows, `envVars` descriptions in the house style (what it is, where to get it, where it is read, what breaks when it is wrong), `envRequiredWhen`, `envOptional: ["BULKSMSDHAKA_API_URL"]`.
- `files/env.ts`: `bulksmsdhakaEnvPreset` with `requiredWhen`, and `bulksmsdhakaEnv()`.
- `files/env.test.ts`, modeled on White Info BD's.

Done when: `scripts/env-presets.test.ts` passes with the new descriptor, and `files/env.test.ts` passes.

### Phase 2: the provider and its test (#428)

`files/bulksmsdhaka.ts`, one export `bulksmsdhaka(): SmsProvider`, as the Design decisions table sets out: key check, sender check, `+880` guard over every recipient, sequential POST loop with the Bearer header, timeout and refused redirect, `success` branch, error map, first `message_id` returned as a string.

`provider.ts` shim, and `files/bulksmsdhaka.test.ts` covering:

- `success: true` with an integer `message_id` returns it as a string `messageId`.
- Each documented `error.code` gives the right `SmsErrorCode`, `providerCode` and `retryable`, in one table.
- Only `RATE_LIMITED` and a JSON `SERVER_ERROR` give `retryable: true`. `FLOOD_LIMIT` gives `rate_limited` with `retryable: false`, and a bare HTTP 500 with no JSON body gives `retryable: false`.
- An HTTP 200 with `success: false` throws, and an HTTP 200 HTML page throws `provider_error` naming its first 200 characters.
- An error body with no `error.code` uses the HTTP status as `providerCode`.
- A non-`+880` recipient anywhere in `to[]` throws `invalid_number` and sends no request.
- A missing sender throws `invalid_message`, and a missing key throws `provider_error`, both before any request.
- The request goes to `<BULKSMSDHAKA_API_URL>/api/v2/sms/send`, a trailing slash on the URL included, and carries `Authorization: Bearer <key>`, no key in the URL or body, and `to` without the `+`.
- Two recipients make two requests, and a rejection on the second leaves the first sent and throws.
- A 3xx is refused and a timeout is not retryable.

Done when: `pnpm test:modules` runs the new test and it passes.

### Phase 3: docs and listings (#428)

- `modules/sms/skills/saasaloy-sms/SKILL.md`: the description line, the provider table row, a "Bulk SMS Dhaka (Bangladesh)" setup section (key, approved sender id or `1234`, optional IP whitelist, `SMS_PROVIDER`, `SMS_FROM`), the retry rule (only `RATE_LIMITED` and `SERVER_ERROR` are retryable), the flood-limit note for OTP resends (`FLOOD_LIMIT`: the number got 3 messages in 10 minutes, tell the person to wait), the IP-whitelist note (leave it off for a Worker, or use a relay through `BULKSMSDHAKA_API_URL`), the troubleshooting lines for `INVALID_API_KEY`, `IP_NOT_ALLOWED` and `SENDER_NOT_APPROVED`, and the `remove sms` note.
- `SMS_PROVIDER` description in `modules/sms/registry-item.json` and in `modules/sms/files/src/env-preset.ts`.
- Provider lists in `README.md`, `modules/README.md`, `CONTEXT.md`, `docs/wiki/reference.md`, `apps/web/src/lib/module-catalog.test.ts` (list and count), and `packages/cli/templates/base/packages/ui/src/content/landing.ts`. Find any list the White Info BD PR touched that this one misses with `git show --stat 67e79718`.
- `pnpm docs:generate`, then `pnpm docs:stale` for the pages `docs/wiki/.wikimap.yaml` maps to these paths.

Done when: `pnpm docs:check` shows no difference and the module catalog test passes.

### Phase 4: install and live verification (#428)

Attended: the owner's Bulk SMS Dhaka account with an API key, an approved sender id (or non-masking `1234`), and balance for a few messages. This phase blocks the merge.

- Check the key by hand with `GET /api/v2/balance`, which costs nothing.
- In `.dev/`: `saasaloy add sms-bulksmsdhaka`, confirm the rows land in `providers.generated.ts` and `env-preset.generated.ts`, run `add` again and confirm nothing changes, and confirm the key appears in `packages/env/.env.example`.
- Send one real SMS to a Bangladeshi number through `wrangler dev` and through a deployed Worker, and read the `messageId`.
- Send one Bangla message and confirm it arrives readable. The docs name no encoding flag. A garbled message stops the PR for a re-grill.
- Send once with a wrong key and confirm `account_error` with `providerCode: "INVALID_API_KEY"`.
- Record in this plan the HTTP status and body of each live response, so a later reader can compare with the docs.

Done when: the repo's done-gate passes, the deployed Worker send returns a `messageId`, the Bangla message arrives readable, and the wrong-key send gives `providerCode: "INVALID_API_KEY"`.

## Open questions

The grill on 2026-12-06 settled the name, the `FLOOD_LIMIT` and `SERVER_ERROR` retry rules, the auth header, the URL shape, the Bangla fallback, the accepted-status rule, the IP-whitelist note and the live-check gate. Phase 4 can still reopen one point:

- **Bangla encoding.** A garbled message in Phase 4 sends the plan back to a re-grill.

## Non-goals

- The `sms/bulk` endpoint, with or without a relay. A project that wants it gets a new plan.
- Delivery reports (`sms/status`, `sms/batch/{id}`, the v1 webhook), balance in code, and the `dynamic` endpoint. `SmsProvider` has one method.
- OTP, voice and WhatsApp, which are v1-only.
- Any change to `packages/sms`, including a `Retry-After` field or a `content_rejected` code. A change needed here is a finding about the contract, not a task in this plan.
- International numbers.
- A skill folder. The capability runbook documents providers.
- A shared helper between the three Bangladeshi providers. Each provider is one file (AGENTS.md), so the `+880` guard is copied, with the same cross-reference comment.
