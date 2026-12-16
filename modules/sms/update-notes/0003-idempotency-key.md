---
title: An sms send takes an optional idempotency key
---

## What update does

`packages/sms/src/provider.ts` gets an optional `idempotencyKey` field on `SmsMessage`, with a JSDoc, and a new comment on `RETRYABLE_CODES` that states when a provider may mark an ambiguous failure retryable. `packages/sms/src/define.ts` rejects an empty or whitespace-only key with `SmsError("invalid_message")` and passes any other key to the provider unchanged. See ADR 0078.

No installed provider reads the key except `sms-growaloy`. A send with no key works as before.

## What update merges

- `packages/sms/src/provider.ts` and `packages/sms/src/define.ts`, if you edited them. Keep your edits and take the new field, the comment and the key check in `resolve`.

## What you do

Nothing beyond the merge. To make a retry safe under a provider whose vendor deduplicates on the key, pass `idempotencyKey` from the event the message reports, such as `order-<id>-shipped`, and send again with the same key only on `retryable: true`. Never put an OTP code, or a hash of one, in the key.

## Verify

```sh
pnpm typecheck
grep -c 'idempotencyKey' packages/sms/src/provider.ts
```

The typecheck passes, and the count is at least 1.
