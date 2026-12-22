# 0079: An sms provider may answer a delivery status lookup

The `sms` contract had `send()` only. `send()` returns the vendor's `messageId`, and nothing in the core could ask the vendor what became of it. Growaloy answers that question at `GET /v1/messages/:id`, with the statuses `queued`, `sent`, `delivered`, `failed`, `expired` and `cancelled`, the upstream gateway's last answer in `providerStatus`, and `deliveredAt`. primeshopr needs the answer for its sign-in code trace, which asks the provider about each accepted send, and it already runs this contract in its own copy of the core with a Khudebarta implementation. Its move to `sms-growaloy` (brainaloylabs/primeshopr#369, its plan 0097, grilled 2026-12-22) needs the contract upstream. Issue [#457](https://github.com/mimukit/saasaloy/issues/457).

**`SmsProvider` has an optional `status?(env, messageId)`.** It answers an `SmsDeliveryReport`: a `status` of `delivered`, `sent`, `pending`, `rejected` or `unknown`; the vendor's own word in `text` and its own code in `providerCode`; `httpStatus` when the answer was not a 200; `deliveredAt` only on `delivered`; and a `reason` only on `unknown`. A report never carries a key, a secret or the body.

**A lookup never throws for a vendor-side failure.** A network failure, a timeout, a redirect, a non-200, an unreadable body, an answer about another id and a status word the provider does not document all answer `unknown` with a `reason`. A check is a report on a send that already happened, so a failed check must not fail the caller. A missing key also answers `unknown` (`not_configured`), where `send()` throws.

**The client always has `status(messageId)`.** It answers `unknown` (`unsupported`) when the selected provider has no lookup, and `unknown` (`request_failed`) when a provider's lookup throws against the contract. A caller does not branch on which provider is installed.

**Growaloy maps as primeshopr settled it.** `queued` is `pending`, `sent` is `sent`, `delivered` is `delivered`; `failed`, `expired` and `cancelled` are `rejected`; any other word is `unknown` (`undocumented_status`). `text` holds Growaloy's `status`, `providerCode` holds `providerStatus`. The request uses the same Bearer key, timeout and refused redirect as `send()`, so the key needs the `messages:read` scope as well as `messages:write`.

## Status

accepted.

## Considered Options

- **A required `status()` on every provider.** Rejected. Of the five providers only Growaloy and Khudebarta have a lookup, and a required method would make every other provider ship a stub that answers `unsupported`, which the client already does in one place.
- **A lookup that throws `SmsError` like `send()`.** Rejected. Every caller would wrap the check in a `try` that turns the error into "no answer". The `unknown` status with a `reason` is that answer, and the `reason` keeps the detail for a log.
- **A delivery-receipt webhook instead of a lookup.** Not now. A webhook needs a public route, a signature check per vendor and a place to store the receipt. A lookup needs none of these and serves a delayed check and a staff "check again" button. A webhook can come later on the same `messageId`.
- **The Khudebarta lookup in the same change.** Out of scope. primeshopr runs it in its own copy; it can come upstream as its own change with its own probe of `/getstatus`.

## Consequences

- **Every existing provider keeps its behavior.** None of them has `status`, so the client answers `unknown` (`unsupported`) for them, and their tests pass with no change.
- **An existing `GROWALOY_API_KEY` with `messages:write` only still sends.** Its lookups answer `unknown` with `httpStatus: 403` until the owner adds `messages:read`.
- **`pending` and `sent` are not final.** A caller that needs a final answer checks again later. The core sets no polling rule.

## References

Issue [#457](https://github.com/mimukit/saasaloy/issues/457). Related: [ADR 0078](0078-adr-an-sms-send-carries-an-optional-idempotency-key-2026-12-16.md). Code: `modules/sms/files/src/provider.ts` (`SmsDeliveryReport`, `SmsProvider.status`), `modules/sms/files/src/define.ts` (`SmsClient.status`), `modules/sms-growaloy/files/growaloy.ts` (`checkStatus`). Tests: `modules/sms/files/src/define.test.ts`, `modules/sms-growaloy/files/growaloy.test.ts`. Update note: `modules/sms/update-notes/0004-delivery-status.md`.
