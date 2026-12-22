---
title: An sms provider may answer a delivery status lookup
---

## What update does

`packages/sms/src/provider.ts` gets the types `SmsDeliveryStatus`, `SmsDeliveryUnknownReason` and `SmsDeliveryReport`, and an optional `status?(env, messageId)` method on `SmsProvider`. `packages/sms/src/define.ts` adds `status(messageId)` to the client that `createSms(env)` returns. `packages/sms/src/index.ts` exports the three new types. See ADR 0079.

The client's `status()` never throws. It answers `{ status: "unknown", reason: "unsupported" }` when the selected provider has no lookup, and `{ status: "unknown", reason: "request_failed" }` when the provider's lookup throws. Today `sms-growaloy` is the only provider with a lookup. A send works as before.

## What update merges

- `packages/sms/src/provider.ts`, `packages/sms/src/define.ts` and `packages/sms/src/index.ts`, if you edited them. Keep your edits and take the new types, the optional method, the client's `status()` and the new exports.

## What you do

Nothing beyond the merge. To check a send, keep the `messageId` that `send()` returned and call `createSms(env).status(messageId)` later, for example on `waitUntil` some seconds after the send. Treat `unknown` as "no answer", never as a failure.

Under `sms-growaloy`, give `GROWALOY_API_KEY` the `messages:read` scope as well as `messages:write`. Without it, every lookup answers `unknown` with `reason: "http_error"` and `httpStatus: 403`.

A provider of your own may add `status()`. It must answer `unknown` with a `reason` for every vendor failure and never throw.

## Verify

```sh
pnpm typecheck
grep -c 'SmsDeliveryReport' packages/sms/src/provider.ts
```

The typecheck passes, and the count is at least 1.
