# 0078: An sms send carries an optional idempotency key

The `sms` contract had no field for an idempotency key, because no vendor it met took one. Growaloy takes one, and requires one on every real send: a send with no key answers 400 `invalid_input`, and a send that repeats a key answers 200 with the first send's messages and `replayed: true`, and charges nothing. Without a key in the contract, the core comment on `RETRYABLE_CODES` stays true for every provider: a timeout may hide a sent and billed message, so a retry can text a person twice and send a second one-time code. Settled in the grill of plan [0140](../plans/0140-plan-sms-growaloy-provider-2026-12-16.md), decisions "Idempotency key in the core", "Retry rule", "Key fallback", "Key normalization" and "Key content" (issue [#450](https://github.com/mimukit/saasaloy/issues/450)).

**`SmsMessage` has an optional `idempotencyKey: string`.** The core passes it to the provider unchanged, in `ResolvedSmsMessage`. It rejects an empty or a whitespace-only key with `invalid_message` before the provider is called. It does not trim the key, and it sets no length cap, because the cap belongs to the vendor: Growaloy allows 1 to 128 characters, and its provider checks that. A provider whose vendor takes no key ignores the field.

**`RETRYABLE_CODES` does not change, and one rule joins it.** A provider may mark an ambiguous failure (a timeout, a network error, a 5xx, an unreadable body) `retryable: true` only when it sent the caller's own key to a vendor that deduplicates on it. A retry with the same key then returns the first send and charges nothing. Without a caller key, the rule stays as it was: an ambiguous failure is not retryable.

**A provider whose vendor requires a key makes one when the caller gives none.** The Growaloy provider sends `crypto.randomUUID()`, so the send still works. That key gives no retry safety, because the caller cannot repeat it, so ambiguous failures stay `retryable: false`.

**A key never holds an OTP code or a hash of one.** A 6-digit code has 10^6 values, so a hash of one is easy to reverse, and a key can appear in error text and logs. The JSDoc and the `saasaloy-sms` skill say this.

## Status

accepted.

## Considered Options

- **The provider makes a UUID, and the core does not change.** Rejected. It ships with no core change, but it leaves Growaloy's main benefit unused, and every timeout stays unsafe to retry.
- **The core trims the key.** Rejected. A key that is all spaces is a caller bug, and a trim hides it. Growaloy trims on its side.
- **The core caps the key length.** Rejected. Each vendor has its own cap, and a core cap is either too strict for one vendor or too loose for another.
- **The key is required.** Rejected. Three of the five providers have no vendor key, and a required field would force every caller to invent one for nothing.
- **Make a key part of `email` too.** Out of scope. Issue #110 tracks `email`, and this record changes nothing there.

## Consequences

- **A caller that passes a key and gets a retryable `provider_error` may send again with the same key.** `auth-phone` does this once in `sendLoginCode`. `ecommerce` passes `order-<order.id>-<status>` and does not retry.
- **A reused key can hide a new message.** Growaloy answers with the first send and does not read the new body. The Growaloy provider compares the answer with the request and throws `invalid_message` on a difference, so the caller sees the bug.
- **Every existing provider keeps its behavior.** None of them reads the field, and their tests pass with no change.

## References

Issue [#450](https://github.com/mimukit/saasaloy/issues/450). Plan: [`0140-plan-sms-growaloy-provider-2026-12-16.md`](../plans/0140-plan-sms-growaloy-provider-2026-12-16.md). Related: issue #110 (idempotent sends for `email`). Code: `modules/sms/files/src/provider.ts` (`SmsMessage.idempotencyKey`, `RETRYABLE_CODES`), `modules/sms/files/src/define.ts` (`resolve`), `modules/sms-growaloy/files/growaloy.ts`. Tests: `modules/sms/files/src/define.test.ts`, `modules/sms-growaloy/files/growaloy.test.ts`.
