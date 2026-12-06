# Plan: `sms-whiteinfobd` provider module

Grilled: 2026-12-06

## Context

The `sms` capability has two providers: `sms-console`, which sends nothing, and `sms-khudebarta`, the one Bangladeshi gateway. A project that buys SMS from [White Info BD](https://sms.whiteinfobd.com/) cannot use it, and the only Bangladeshi provider depends on a gateway whose TLS certificate has lapsed before (plan 0055, Known risks). A second Bangladeshi provider gives those projects a choice of vendor, and it tests the `SmsProvider` contract against a third vendor shape: a REST API with a Bearer token, numeric `code` values, and an asynchronous `processing` acceptance.

Success means a project runs `saasaloy add sms-whiteinfobd`, sets `SMS_PROVIDER=whiteinfobd`, `SMS_FROM` and `WHITEINFOBD_API_KEY`, and sends a real SMS to a Bangladeshi number through `createSms(env)`, with no change to `packages/sms` and no route that learns which provider is active.

Target: one live send from a deployed Worker returns a `messageId`, and a send with a wrong key surfaces `SmsError("account_error")` with `providerCode: "2002"`. The repo-side check is `files/whiteinfobd.test.ts` asserting every documented code.

## The vendor contract

Sourced from <https://sms.whiteinfobd.com/docs>, read on 2026-12-06. No live probe yet.

**Base URL** `https://sms.whiteinfobd.com`. Standard port 443, so the Khudebarta port-stripping trap does not apply.

**Auth.** `Authorization: Bearer <key>` header, or `api_key` / `api_token` as a query parameter. The docs say the API token and the API key are the same value. **The caller's IP must be whitelisted**, else code `2003`.

**Send.** `POST /api/v1/messages`, headers `Content-Type: application/json` and `Accept: application/json`:

```json
{ "sender_id": "SENDER", "numbers": "8801712345678", "body": "text" }
```

`numbers` is one number or a comma-separated list. The FAQ says an array also works, but no example shows one. The gateway accepts `01XXXXXXXXX`, `8801XXXXXXXXX` and `+8801XXXXXXXXX`. Bangla needs no encoding flag. `schedule` exists on the GET form only.

**Send success** (HTTP 200): `status: "processing"`, `code: 1000`, `message`, `message_id`, `batch_id`, `approval`, `recipients`, `scheduled_at`.

**Codes:**

| Code | Meaning |
|---|---|
| `1000` | Accepted and queued |
| `1002` | Query processed (balance, senders) |
| `1003` | Delivery report returned |
| `2001` | No API key passed |
| `2002` | API key invalid or expired |
| `2003` | IP not whitelisted |
| `2004` | A required parameter (`sender_id`, `numbers`, `body`) is missing |
| `2005` | Sender ID not approved for the account |
| `2006` | Recipient number invalid or malformed |
| `3000` | Balance lower than the SMS cost |

The docs do not say which HTTP status comes with an error code, and they publish no rate-limit code and no server-error code. Other endpoints (`/api/v1/balance`, `/api/v1/senders`, `/api/v1/batches/{batch_id}`) exist and are out of scope.

## Design decisions (settled)

| Decision | Resolution |
|----------|-----------|
| Provider or driver | **Provider.** A stateless HTTP send with nothing to migrate, the same side of ADR 0033 and ADR 0037 as `sms-khudebarta`. |
| Names | Module `sms-whiteinfobd`, provider name `whiteinfobd` (the `SMS_PROVIDER` value), env prefix `WHITEINFOBD_`. Singular module name, per AGENTS.md. |
| Template | Copy the `sms-khudebarta` shape file for file: `registry-item.json`, a test-only `provider.ts` shim, `files/whiteinfobd.ts`, `files/env.ts`, `files/whiteinfobd.test.ts`, `files/env.test.ts`. No skill folder, no scaffold, no npm dependency. |
| Transport and auth | **`POST /api/v1/messages` with a JSON body and a Bearer header.** The GET form puts the key in the URL, where access logs keep it. `redirect: "manual"` and a refused 3xx, as in Khudebarta, so the Bearer header never goes to another host. |
| Env keys | `WHITEINFOBD_API_KEY`, required while `SMS_PROVIDER=whiteinfobd` (ADR 0070 `requiredWhen`). `WHITEINFOBD_API_URL`, optional, default `https://sms.whiteinfobd.com`, for a white-label host. The sender is the capability's `SMS_FROM`; no module key for it. `envServices` is `api` only. |
| Success detection | **Read the JSON `code`, never `response.ok`.** Success is `code === 1000` (number or numeric string). The docs do not say which HTTP status an error carries, so the body decides in both directions. |
| Geographic scope | **Bangladesh only.** Every recipient must match `^\+880\d{10}$` (the same guard and the same comment pointing at `modules/validators/files/src/phone.ts` as Khudebarta). All recipients are checked before the first request. |
| Number format | Strip the `+` from the core's E.164 value: `+8801712345678` becomes `8801712345678`. |
| Sender | Required. A missing `message.from` raises `SmsError("invalid_message")` before any request. |
| Multiple recipients | **One request per recipient, sequential, stop at the first rejection.** The batch form returns one `code` and one `message_id` for the whole list, and the docs do not say whether one bad number rejects the batch or is dropped into `invalid_count`. A per-recipient loop gives an honest error for each number and matches Khudebarta, so both Bangladeshi providers behave the same for a caller. Rejected: one comma-separated batch call (partial failure is invisible in the send response). |
| `messageId` | The first recipient's `message_id`. `batch_id` is not returned: `SmsResult` has one id field and the contract does not change. A `1000` response with no `message_id` throws `provider_error`, not retryable, as Khudebarta does. |
| IP whitelist | **Ship even if the vendor cannot drop the whitelist for Workers.** `WHITEINFOBD_API_URL` already lets a project point at a relay it owns with a fixed egress IP, so the provider needs no new code. The runbook gets a "Fixed egress IP" section with the relay pattern and the `2003` troubleshooting line. Rejected: stopping the plan; building a relay module (a server outside Workers, out of scope). |
| `approval` field | `code: 1000` means success whatever `approval` holds. The contract has no pending state, so the runbook says a message can wait for vendor approval before it goes out. |
| `code` type | Accept a number or a numeric string, compared as a string, the same as Khudebarta's `Status`. |
| Retry | **No code is retryable.** The docs publish no server-error or rate-limit code, so no response confirms that the gateway did not accept the message. Every `fetch` failure, timeout and unreadable body is `provider_error` with `retryable: false`, per the core's SMS rule in `modules/sms/files/src/provider.ts`. |
| Request timeout | `AbortSignal.timeout(15_000)` per request, the Khudebarta value. |
| Vendor answers and the build | **Only Phase 5 waits for the vendor.** Phases 2 to 4 build on the documented behavior. Phase 5 checks each vendor answer against the code, and a contradicting answer goes back through a re-grill before the PR merges. |
| Live verification | **Runs before the PR merges.** The owner has, or is getting, a White Info BD account. Phase 5 stays attended. |
| Plan publish | Commit this plan to `main` and push. No other outward action is approved by this grill. |
| Tests | `node:test` with a stubbed `fetch` and no network, beside the source in `files/`, run by `pnpm test:modules`. Same runner and layout as `modules/sms-khudebarta/files/khudebarta.test.ts`. Table-driven over the error map. |

**Error map.** `providerCode` carries the `code` as a string. The SmsError message carries the vendor `message` field.

| `SmsErrorCode` | WhiteInfoBD `code` |
|---|---|
| `invalid_number` | `2006` |
| `account_error` | `2001`, `2002`, `2003`, `2005`, `3000` |
| `provider_error` (not retryable) | `2004`, a missing or non-numeric `code`, and every undocumented code |

`2004` stays `provider_error` because the provider always sends all three fields, so it means a changed vendor contract, not a bad message. `opted_out`, `unroutable`, `message_too_long` and `rate_limited` never come from this provider.

## Approach

Reuses `modules/sms-khudebarta/` as the structural template and `.agents/skills/create-provider/SKILL.md` (mode `sms`) as the checklist. Registration is two `entries` rows, `sms.providers` and `sms.envPresets`, so no core file changes.

```text
modules/sms-whiteinfobd/
  registry-item.json
  provider.ts                 test-only shim, re-exports ../sms/files/src/provider
  files/whiteinfobd.ts        ->  @sms/providers/whiteinfobd.ts
  files/env.ts                ->  @sms/env/whiteinfobd.ts
  files/whiteinfobd.test.ts   repo-only
  files/env.test.ts           repo-only
```

### Phase 1: vendor questions (#426)

Attended: the owner sends the questions below to White Info BD and records the answers in this plan. Phases 2 to 4 do not wait for the answers. Phase 5 does.

- Can IP whitelisting be turned off for an account, or does the gateway accept Cloudflare's published egress ranges? A Worker has no fixed outbound IP, so without one of these every send fails with `2003`.
- Which HTTP status comes with an error `code`?
- What does `approval` in the send response mean? Can a message wait for manual approval before it goes out?
- Does a batch with one invalid number fail as a whole with `2006`, or go out with the number counted in `invalid_count`?

Done when: each answer is recorded in this plan. If the vendor cannot drop the whitelist, the runbook's "Fixed egress IP" section is the answer, and the plan does not stop.

### Phase 2: descriptor and env preset (#426)

- `registry-item.json` copied from `sms-khudebarta`: `dependsOn: ["sms"]`, `needs: ["vendor-account"]`, `stage: "scale"`, the two `files`, the two `entries` rows, `envVars` descriptions in the house style (what it is, where to get it, where it is read, what breaks when it is wrong), `envRequiredWhen`, `envOptional: ["WHITEINFOBD_API_URL"]`.
- `files/env.ts`: `whiteinfobdEnvPreset` with `requiredWhen`, and `whiteinfobdEnv()`.
- `files/env.test.ts`, modeled on Khudebarta's.

Done when: `scripts/env-presets.test.ts` passes with the new descriptor, and `files/env.test.ts` passes.

### Phase 3: the provider and its test (#426)

`files/whiteinfobd.ts`, one export `whiteinfobd(): SmsProvider`, as the Design decisions table sets out: key check, sender check, `+880` guard over every recipient, sequential POST loop with the Bearer header, timeout and refused redirect, `code` branch, error map, first `message_id` returned.

`provider.ts` shim, and `files/whiteinfobd.test.ts` covering:

- `code: 1000` returns `message_id` as `messageId`.
- Each mapped code gives the right `SmsErrorCode` and `providerCode`, in one table.
- An HTTP 200 with an error `code` throws, and an HTTP 4xx with `code: 1000` does not.
- No path gives `retryable: true`.
- A non-`+880` recipient anywhere in `to[]` throws `invalid_number` and sends no request.
- A missing sender throws `invalid_message`, and a missing key throws `provider_error`, both before any request.
- The request carries `Authorization: Bearer <key>`, no key in the URL, and `numbers` without the `+`.
- A 3xx is refused, a timeout is not retryable, and a non-JSON body names its first 200 characters.

Done when: `pnpm test:modules` runs the new test and it passes.

### Phase 4: docs and listings (#426)

- `modules/sms/skills/saasaloy-sms/SKILL.md`: the description line, the provider table row, a "White Info BD (Bangladesh)" setup section (key, IP whitelist, approved sender id, `SMS_PROVIDER`, `SMS_FROM`), a "Fixed egress IP" note (a relay the project owns, reached through `WHITEINFOBD_API_URL`), a note that a message can wait for vendor approval after `code: 1000`, the troubleshooting lines for `2002` and `2003`, and the `remove sms` note.
- `SMS_PROVIDER` description in `modules/sms/registry-item.json` and in `modules/sms/files/src/env-preset.ts`.
- Provider lists in `README.md`, `modules/README.md`, `CONTEXT.md`, `docs/wiki/reference.md`, `apps/web/src/lib/module-catalog.test.ts` (list and count), and `packages/cli/templates/base/packages/ui/src/content/landing.ts`.
- `pnpm docs:generate`, then `pnpm docs:stale` for the pages `docs/wiki/.wikimap.yaml` maps to these paths.

Done when: `pnpm docs:check` shows no difference and the module catalog test passes.

### Phase 5: install and live verification (#426)

Attended: a White Info BD account with an approved sender id and a whitelisted (or unrestricted) key, and the Phase 1 answers.

- Compare each Phase 1 answer with the code. An answer that contradicts a settled decision (for example, per-number results in the batch response) goes back to a re-grill before the PR merges.

- In `.dev/`: `saasaloy add sms-whiteinfobd`, confirm the rows land in `providers.generated.ts` and `env-preset.generated.ts`, run `add` again and confirm nothing changes, and confirm the key appears in `packages/env/.env.example`.
- Send one real SMS to a Bangladeshi number through `wrangler dev` and through a deployed Worker, and read the `messageId`.
- Send once with a wrong key and confirm `account_error` with `providerCode: "2002"`.

Done when: the repo's done-gate passes, the deployed Worker send returns a `messageId`, and the wrong-key send gives `providerCode: "2002"`.

## Open questions

The grill on 2026-12-06 settled the IP-whitelist fallback, the `approval` field, the `code` type and the retry rule. The rest wait on White Info BD, and Phase 5 checks them:

- **HTTP status on errors.** The provider reads the body in all cases, so the answer changes only the tests and the "unreadable response" message.
- **Batch behavior.** If the send response reports per-number results, the per-recipient loop can be reconsidered in a re-grill. Until then it stays.

## Non-goals

- Delivery reports (`/api/v1/batches/{batch_id}`), balance (`/api/v1/balance`) and sender listing (`/api/v1/senders`). `SmsProvider` has one method.
- Scheduled sends. The `schedule` field is GET-only and the contract has no slot for it.
- Any change to `packages/sms`. A change needed here is a finding about the contract, not a task in this plan.
- International numbers.
- A skill folder. The capability runbook documents providers.
- A shared helper between the two Bangladeshi providers. Each provider is one file (AGENTS.md), so the `+880` guard is copied, with the same cross-reference comment.
