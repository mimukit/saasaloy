---
title: A login code send carries an idempotency key and retries once
---

This note needs `sms/0003-idempotency-key`, which adds `idempotencyKey` to `SmsMessage`. Apply it first, or `pnpm typecheck` fails on the new field.

## What update does

`sendLoginCode()` in `packages/auth/src/phone.ts` makes one `crypto.randomUUID()` per call and sends it as the message's `idempotencyKey`. On an `SmsError` with `code: "provider_error"` and `retryable: true`, it sends once more with the same key and no delay. It never retries `rate_limited` or a non-retryable error. It still writes one `sms_messages` row per call: `sent` when either try succeeds, `failed` only when the retry fails too.

Under a provider whose vendor takes no key, `retryable` is never `true` on an ambiguous failure, so the retry does not run there and nothing changes. Under `sms-growaloy`, a timeout no longer leaves the person without a code, and the retry sends no second SMS.

With testing on, `apps/api/src/lib/auth-phone/send-login-code.test.ts` is added.

## What update merges

- `packages/auth/src/phone.ts`, if you edited it. Keep your edits and take the key, the retry and the `SmsError` import.

## What you do

Nothing beyond the merge.

## Verify

```sh
pnpm typecheck
pnpm test
```

Sign in with a phone code. One SMS arrives, and the login codes screen shows one row.
