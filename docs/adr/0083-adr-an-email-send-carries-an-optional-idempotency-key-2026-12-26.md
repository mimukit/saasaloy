# 0083: An email send carries an optional idempotency key

The `email` contract had no field for an idempotency key, and `EmailError.retryable` invites a caller to send again. A timeout can hide a message the vendor accepted, so that second send can deliver the same email twice (issue [#110](https://github.com/mimukit/saasaloy/issues/110)). The `sms` capability settled the same questions in [ADR 0078](0078-adr-an-sms-send-carries-an-optional-idempotency-key-2026-12-16.md). This record follows it, and names each point where email differs.

**1. The key is an optional `idempotencyKey: string` on `EmailMessage`.** The core passes it to the provider unchanged, in `ResolvedEmailMessage`. It rejects an empty or a whitespace-only key with `invalid_message` before the provider is called. It does not trim the key and sets no length cap, because the cap belongs to the vendor. A caller or an owner-written provider that never names the field compiles and behaves as before.

**2. A provider whose vendor takes no key ignores it, and says so.** This is `cloudflare`, `ses` and `console`. A retry there can deliver twice, with or without a key. The core does not deduplicate.

**3. Nobody makes a key when the caller passes none.** The request then carries no key. The Growaloy sms provider makes a UUID because its vendor refuses a send without a key. No email vendor does, and a key the caller does not hold cannot be repeated, so it adds no safety.

**4. A key conflict maps onto the codes that exist.** A key that names a different earlier message is `invalid_message`, not retryable, as in `sms-growaloy`. A first request that still runs is `provider_error`, retryable. Plunk's refusal of a finished request is `provider_error`, not retryable. `providerCode` keeps the vendor's code. There is no new `EmailErrorCode`, because a new member breaks an exhaustive switch in an owner's project.

What each vendor documents, read on 2026-12-26:

| Provider | Support | Repeated key | Key format | Window |
|---|---|---|---|---|
| `resend` | `Idempotency-Key` header | replays the first response; another payload is 409 `invalid_idempotent_request`, a running one 409 `concurrent_idempotent_requests` | 1 to 256 characters | 24 hours |
| `reloop` | `Idempotency-Key` header | replays the first response; another body is 422 `idempotency_key_reused`, a running one 409 `idempotency_in_progress` | up to 500 characters on the send endpoint | as long as the email log exists |
| `plunk` | `Idempotency-Key` header | refuses with 409 `IDEMPOTENCY_KEY_REUSED` and no email id; compares no bodies; a 4xx frees the key, a 2xx or a 5xx keeps it | 1 to 255 printable ASCII characters | 24 hours |
| `ses` | none: `SendEmail` lists no token parameter | sends again | none | none |
| `cloudflare` | none: `send()` lists no key field | sends again | none | none |
| `console` | none: it logs and calls no vendor | logs again | none | none |

## Where email differs from sms

- **The retry rule does not change.** In `sms` an ambiguous failure is retryable only with a caller key. In `email` a timeout, a network error and a 5xx were already retryable, because a duplicate in an inbox costs less than a lost message. They stay so with and without a key, on every provider. `retryable: true` therefore does not promise that a retry cannot duplicate.
- **One failure becomes retryable with a key.** A 2xx with no readable id is `retryable: true` on `resend` and `reloop` when the caller sent a key, because the retry replays the first response and reads the id. It stays not retryable on `plunk`, which returns no id for a repeated key.
- **The provider checks for printable ASCII.** `fetch` throws a `TypeError` on a header value it cannot encode, and the provider would report that as a retryable network failure. Resend and Reloop document a length and no character set, so this check is ours.

## Status

accepted.

## Considered Options

- **An options bag on `send(message, options)`.** Rejected. It changes the signature that every owner-written provider implements, and it splits `email` from `sms`.
- **Deduplicate in the core for a provider without native support.** Rejected. It needs a store with an atomic claim. The core has no runtime dependency, and an in-memory record ends with the Worker isolate, so it would claim a safety it does not give. A caller that needs at-most-once delivery on `ses` or `cloudflare` records the send in its own database first.
- **Throw on a key when the provider has no support.** Rejected. A project develops on `console` and sends through `resend`, so the same call has to work under both.
- **Send the key to Cloudflare as an `X-` header.** Rejected. Cloudflare accepts the header, and its docs name no deduplication on it.
- **Report Plunk's 409 as a success.** Rejected. Plunk returns no email id and does not compare the bodies, so a reused key for a new message would look sent and never go out.
- **A new `EmailErrorCode` such as `duplicate`.** Rejected for the reason in point 4.

## Consequences

- **A caller that can retry passes a key made from the event**, such as `order-<id>-shipped`, with the same content each time. A key of up to 255 printable ASCII characters works under every provider.
- **A retry under `plunk` ends in an error even when the first message went out.** The error text names the status of the first request, so the caller or a log reader can tell.
- **A Plunk 5xx can end without a delivery.** Plunk keeps the key after its own 5xx, so the retry with that key gets a 409 that is not retryable, and Plunk cannot say whether the first message went out. The 5xx stays `retryable: true`, because a proxy in front of Plunk can also answer 502 or 503 before Plunk claims the key. A caller that prefers a duplicate to a lost message sends again with a new key.
- **No shipped caller passes a key yet.** The password reset mail and the subscription mails send as before.

## References

Issue [#110](https://github.com/mimukit/saasaloy/issues/110). Vendor docs: [Resend](https://resend.com/docs/dashboard/emails/idempotency-keys), [Reloop](https://reloop.sh/docs/api/idempotency) and its [error codes](https://reloop.sh/openapi.json), [Plunk](https://docs.useplunk.com/idempotency), [Amazon SES `SendEmail`](https://docs.aws.amazon.com/ses/latest/APIReference-V2/API_SendEmail.html), [Cloudflare Workers API](https://developers.cloudflare.com/email-service/api/send-emails/workers-api/) and its [headers](https://developers.cloudflare.com/email-service/reference/headers/). Code: `modules/email/files/src/provider.ts`, `modules/email/files/src/define.ts` (`resolve`), `modules/email-resend/files/resend.ts`, `modules/email-reloop/files/reloop.ts`, `modules/email-plunk/files/plunk.ts`. Tests: the `idempotency key` block of each provider's test file and of `modules/email/files/src/define.test.ts`.
