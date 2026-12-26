---
title: An email send takes an optional idempotency key
---

## What update does

`packages/email/src/provider.ts` gets an optional `idempotencyKey` field on `EmailMessage`, with a JSDoc. `packages/email/src/define.ts` rejects an empty or whitespace-only key with `EmailError("invalid_message")` and passes any other key to the provider unchanged. See ADR 0083.

A send with no key works as before, and a provider of your own needs no change.

## What update merges

- `packages/email/src/provider.ts` and `packages/email/src/define.ts`, if you edited them. Keep your edits and take the new field, the comments and the key check in `resolve`.

## What you do

Nothing beyond the merge. To make a retry safe under `resend`, `reloop` or `plunk`, pass `idempotencyKey` from the event the message reports, such as `order-<id>-shipped`, with the same content each time. `cloudflare`, `ses` and `console` ignore the key, so a retry there can still deliver twice. Never put a one-time code, a link token or an address in the key.

## Verify

```sh
pnpm typecheck
grep -c 'idempotencyKey' packages/email/src/provider.ts
```

The typecheck passes, and the count is at least 1.
