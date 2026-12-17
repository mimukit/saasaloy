---
name: saasaloy-payment-bkash
description: Runbook for the payment-bkash provider, one-off payments on bKash Tokenized Checkout V2 (non-beta) with the gateway token held on a scheduled job because bKash rate-limits the call that mints it. Use when setting up a sandbox or live merchant account, mapping the BKASH_* env vars, driving a sandbox payment end to end, refunding, reading a rate-limit block, or settling a payment bKash took that never reached the payments table.
---

# payment-bkash: bKash Tokenized Checkout, with the token on a schedule

`saasaloy add payment-bkash` puts `packages/payment/src/providers/bkash.ts` and `packages/payment/src/env/bkash.ts` into the project, adds `bkash()` to the `payment.providers` table and `bkashEnv()` to the `payment.envPresets` table, adds `bkashTokenJob()` and `bkashTokenSchedule()` to the `queue.jobs` and `queue.schedules` tables, adds `@repo/kv` to `packages/payment/package.json`, and adds `@repo/payment` to `packages/queue/package.json`. List `bkash` in `PAYMENT_PROVIDER` and `createPayment(env).create({ method: "bkash", ... })` answers a redirect to bKash's hosted page. The admin Payments page, the refund route and the listeners work against it with no change.

Read `modules/payment/skills/saasaloy-payment/` first. This file covers only what differs.

## The API version

The provider speaks bKash Tokenized Checkout **V2 (non-beta)**, the "without agreement" flow, from bKash's "PGW Tokenized Payment V2 (Non-Beta) API Specification V1.2". The hosts are `https://tokenized.sandbox.bka.sh/v2` and `https://tokenized.pay.bka.sh/v2`, and every path starts with `/tokenized-checkout/`. The `v1.2.0-beta` API on `developer.bka.sh` has different paths and field names, so a tutorial written for it does not apply here. The agreement (saved wallet) APIs are not used.

Every call has a 30-second timeout, as the specification requires. A V2 answer has no `statusCode`: a refusal carries `externalCode` and `errorMessageEn`, on HTTP 200 or on a 4xx. The provider reads the body before the HTTP status, so the code survives either way. When bKash refuses a call, the `PaymentError` message ends with its `errorMessageEn` verbatim, and bKash asks merchants to show that text to the customer unchanged.

## The flow

1. `create` posts `/tokenized-checkout/payment/create` (intent `sale`, no `mode` field) and answers `{ kind: "redirect", url: bkashURL }`. bKash's `paymentId` and `signature` are kept in `providerData`, and the saasaloy payment id is sent as `merchantInvoiceNumber`.
2. The payer pays or cancels on bKash's page. bKash sends the browser to `https://<your-api>/payment/callback/bkash/return/<payment id>?paymentID=…&status=success|cancel|failure&signature=…`.
3. On `success` the provider calls `payment/execute`. It falls through to `query/payment` on any code it does not map (`2062`, `2068` and `2117`, the "already completed" answers, first) and when `execute` gives no answer at all, which is the step bKash's flow prescribes. On `cancel` or `failure` it calls `query/payment` first, so a payment bKash completed is never cancelled. Then the core moves the row out of `pending` and the browser goes on to the payment's `returnUrl`.

**The query string settles nothing.** `status=success` is a hint that `execute` is worth calling. A return whose `paymentID` is not the one stored on the row is refused as `callback_invalid`. So is a return whose `signature` differs from the one the create answer gave. bKash publishes no signature algorithm, so the check is a cross-check only: a return with no `signature` passes, and the outcome still comes from bKash's own answer.

`transactionStatus: "Completed"` is the only success. Any other status settles nothing and the row stays `pending`. The amount, the currency and the invoice (`merchantInvoiceNumber` on `execute`, `merchantInvoice` on `query/payment`) are compared against the row, the amount in minor units, strictly. A mismatch throws `provider_error` with `providerCode: "mismatch"` and the row stays `pending` for a person to reconcile. Not reaching bKash throws `retryable` and settles nothing.

A wallet refusal (wrong PIN or OTP, an expired step, no balance, an account that may not pay) fails the row, with bKash's code and message in `providerData.declineCode` and `providerData.declineMessage`. bKash asks merchants to show the customer its message unchanged, so the shopper route that shows a failed payment shows `providerData.declineMessage` as it is. `2069` cancels it. `503` is maintenance and `retryable`. A code the provider does not map is `provider_error`, not retryable, with the code in `providerCode`.

BDT only. A payment in any other currency fails at `create` with `invalid_request`. Amounts are poisha: 499 BDT is `49_900`.

## Refunds

`POST /admin/payment/:id/refund` posts `/tokenized-checkout/refund/payment/transaction` with the stored `paymentId` and `trxId`, `refundAmount` in taka, `sku` = the payment's `referenceType` and `reason` = the refund note. bKash's `refundTrxId` is stored as the refund's `providerRefundId`. A refused refund maps onto `PaymentError` (`declined` for the refund codes `2026`, `2028`, `2034`, `2035` and `2042`) with bKash's code in `providerCode`, and the core releases the reservation.

bKash takes up to 10 partial refunds per transaction, within 60 days. The provider refuses a refund more than 60 days after `settledAt` with `invalid_request` and `providerCode: "refund_window"` before it calls bKash. The 10-refund cap is left to bKash.

A refund call that gets no answer may still have moved money. The provider then reads `/tokenized-checkout/refund/payment/status` and sums the completed refunds:

- The sum equals the refunds already recorded plus this one: the refund landed, and the newest `refundTrxId` is recorded.
- The sum equals the refunds already recorded: bKash shows nothing moved, but its refund list can lag behind a refund in progress. The error is `provider_error` with `providerCode: "refund_not_found"`, not retryable, and the core releases the reservation. Wait a minute and check the transaction in the merchant portal before you refund again.
- Any other sum: `provider_error` with `providerCode: "refund_unknown"`, not retryable. A refund made in the merchant portal causes this. Check the transaction in the portal before you refund again.

## The two-calls-an-hour limit

An `id_token` lives 3600 seconds, and bKash's specification says to refresh it at minute 50 or 55. It also says of the token calls: "Do not call this API more than two times within an hour. If you exceed this limit, the API will return an error, and you will be blocked for one hour." Nothing says which endpoint it governs, so the module stays safe under the worst reading: **at most two token calls an hour, of any kind, across the whole deployment.**

- **One caller mints the token.** `bkashTokenJob` runs on cron `*/15 * * * *` and acts only when the stored token expires inside 20 minutes: one call every 45 minutes in the steady state. Request code reads the stored record from `kv`, except once on a cold start, behind a marker key so two first requests cannot both grant.
- **Staging and production must not share an app key.** The budget belongs to the key. Ask bKash for a second set of credentials, or keep staging on `PAYMENT_PROVIDER=console`.
- **Do not add an on-demand refresh.** `cacheAside` has no stampede protection, and `kv-cloudflare` has a 60-second TTL floor and propagation window. An expiry under load becomes the miss storm the limit punishes.

### What a block looks like

A token call answers an `externalCode` (the sample error is `9999`, "App key does not exist"), the job's message dead-letters with that code in `providerCode` and bKash's message in the text, and checkouts fail. The block clears after an hour. Leave the job alone; a restart spends more of the budget.

The record is at key `payment:bkash:token` in your `kv` store (after `KV_KEY_PREFIX`), with `idToken`, `refreshToken`, `expiresAt` and `refreshedAt`. Delete it only when you rotate the app key.

## The scheduled job, and how it reaches its credentials

A queue handler is called as `(payload, ctx)` and gets no `env`. The job reads the credentials and `KV_PROVIDER` through `paymentProviderEnv()`, the provider env port `apps/api/src/payment-store.ts` sets at module load (ADR 0057).

The job runs on every deploy that installed this module, whether or not `PAYMENT_PROVIDER` lists `bkash`. With no credentials it returns after one check and calls nothing. A refused grant is not retryable, because a retry spends the second call of the hour; the next tick is 15 minutes away.

## Setting up

### The sandbox

1. Register at <https://developer.bka.sh> and create a sandbox merchant app. bKash issues an app key, an app secret, a username and a password.
2. Run `saasaloy env` and enter them, then `pnpm env:setup`. Leave `BKASH_MODE` unset.
3. Set `KV_PROVIDER=memory` and `QUEUE_PROVIDER=memory` for local development.
4. Pay with a bKash sandbox wallet number. The sandbox PIN is `12121` and the OTP is `123456`.

### The env vars

The four credentials are required only while `PAYMENT_PROVIDER` lists `bkash`. `packages/env/.env.example` marks each with `# @required-when PAYMENT_PROVIDER=bkash`, so they may stay blank while the list names other providers only.

| Key | What it is |
|---|---|
| `BKASH_APP_KEY` | the merchant app's key, sent as `X-APP-Key` on every non-token call |
| `BKASH_APP_SECRET` | the secret, sent on the two token calls only. A Worker secret |
| `BKASH_USERNAME` | the `username` header on the two token calls |
| `BKASH_PASSWORD` | the `password` header on the two token calls. A Worker secret |
| `BKASH_MODE` | `live`, or anything else for the sandbox. Only the exact string `live` selects the live host |

### `kv` and `queue` are required

`dependsOn` installs both. Installing them does not configure them. Unset `KV_PROVIDER` makes every bkash call throw `invalid_request` before anything reaches bKash, and `methods()` reports `bkash` unavailable. `kv-memory` is per-isolate, so a deployed Worker on it mints a token per isolate and burns the budget: use `kv-cloudflare` in production.

### The webhook listener

The V2 specification does not describe a webhook. bKash has offered an SNS-shaped notification to merchants through support, with no self-service registration. Ask bKash support whether your V2 account sends one, and if it does, hand them this URL:

```
https://<your-api>/payment/callback/bkash/webhook
```

The notification is not verified, because bKash publishes no signing algorithm. It is trusted for nothing: the provider reads one `paymentId` or `paymentID` off the body, asks `query/payment` itself, and finds the row by the invoice bKash echoes. A forged POST costs one API call and grants nothing. `SubscribeURL` is fetched only over https on a bKash or AWS host.

## A payment bKash took that never reached the table

If the payer pays and closes the tab before the return lands, and no webhook is registered, the row stays `pending`. To settle it by hand, find the payment in bKash's merchant portal, confirm `Completed` and the amount with `query/payment`, and open the return URL yourself: `GET /payment/callback/bkash/return/<payment id>?paymentID=<providerData.paymentId>&status=success`. The provider re-reads bKash and settles it; a row already settled is left alone.

## Checklist before you take a real payment

- [ ] Credentials bKash confirms for the V2 API, not only for `v1.2.0-beta`.
- [ ] A separate app key from staging's.
- [ ] `KV_PROVIDER=cloudflare`, not `memory`.
- [ ] `BKASH_MODE=live`, spelled exactly.
- [ ] The two secrets set with `wrangler secret put`.
- [ ] Payments created in `BDT`, in poisha.
- [ ] The webhook URL handed to bKash support, or the manual path above accepted.
- [ ] One sandbox payment, one cancel and one refund driven end to end and read back on the admin Payments page.

## Next

Run `saasaloy-payment` to write the shopper route that starts a bKash payment and the listener that reacts when it settles.
