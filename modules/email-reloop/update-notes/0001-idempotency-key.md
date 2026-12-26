---
title: The reloop email provider sends the caller's idempotency key
---

This note needs `email/0001-idempotency-key`, which adds `idempotencyKey` to `EmailMessage`. Apply it first, or `pnpm typecheck` fails on the field.

## What update does

`packages/email/src/providers/reloop.ts` sends `message.idempotencyKey` as the `Idempotency-Key` header. Reloop answers a repeated key and body with the first response for as long as the email log exists and sends nothing. A key used for another body throws `invalid_message`, and a first request that still runs throws a retryable `provider_error`.

A send with no key makes the same request as before.

## What update merges

- `packages/email/src/providers/reloop.ts`, if you edited it. Keep your edits and take the key check, the header and the new error rows.

## What you do

Nothing beyond the merge.

## Verify

```sh
pnpm typecheck
grep -c 'idempotency-key' packages/email/src/providers/reloop.ts
```

The typecheck passes, and the count is at least 1.
