---
title: The plunk email provider sends the caller's idempotency key
---

This note needs `email/0001-idempotency-key`, which adds `idempotencyKey` to `EmailMessage`. Apply it first, or `pnpm typecheck` fails on the field.

## What update does

`packages/email/src/providers/plunk.ts` sends `message.idempotencyKey` as the `Idempotency-Key` header. Plunk refuses a repeated key for 24 hours and returns no email id, so `send()` throws `provider_error` with `providerCode: "IDEMPOTENCY_KEY_REUSED"`. It is retryable only while the first request still runs. The error text names the status of the first request.

A send with no key makes the same request as before.

## What update merges

- `packages/email/src/providers/plunk.ts`, if you edited it. Keep your edits and take the key check, the header and the new error rows.

## What you do

Nothing beyond the merge.

## Verify

```sh
pnpm typecheck
grep -c 'idempotency-key' packages/email/src/providers/plunk.ts
```

The typecheck passes, and the count is at least 1.
