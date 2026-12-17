---
title: The bKash provider speaks Tokenized Checkout V2 (non-beta)
---

bKash's "PGW Tokenized Payment V2 (Non-Beta)" specification replaces the `v1.2.0-beta` API this provider was built on. The two differ in every path, in most field names and in the error shape, so the old file fails against a V2 host on its first token call.

## What update does

- `packages/payment/src/providers/bkash.ts` is rewritten for V2:
  - The hosts are `https://tokenized.sandbox.bka.sh/v2` and `https://tokenized.pay.bka.sh/v2`, and the paths are `/tokenized-checkout/auth/grant-token`, `auth/refresh-token`, `payment/create`, `payment/execute`, `query/payment`, `refund/payment/transaction` and `refund/payment/status`.
  - Bodies use `paymentId`, `trxId` and `refundAmount`. A refusal is read from `externalCode` and `errorMessageEn`, on HTTP 200 or on a 4xx.
  - Every call has a 30-second timeout. An `execute` with no answer falls through to `query/payment`. A refund with no answer is reconciled against `refund/payment/status`, and none of its error outcomes (`refund_not_found`, `refund_unknown`) is retryable.
  - The create answer's `signature` is kept in `providerData.signature` and compared with the one on the browser return.
  - A refund more than 60 days after settlement is refused before the call.
  - The code table follows the V2 list. `2001`–`2003` no longer mean bad credentials, and `2056` is no longer retryable.
- A new payment keeps bKash's id as `providerData.paymentId`. A row created by the old file keeps `providerData.paymentID`, and the provider reads both, so a pending row still settles and a settled row still refunds.
- `packages/payment/src/env/bkash.ts` names the `/v2` live host in the `BKASH_MODE` description.
- The `saasaloy-payment-bkash` skill describes V2.

`saasaloy update` writes each file you never edited, and merges each one you edited three ways.

## What update merges

`packages/payment/src/providers/bkash.ts`, if you edited it. Take the new file and carry your edit across by hand: almost every line changed, so a three-way merge of it is not useful.

## What you do

1. Ask bKash support whether your merchant credentials work on the V2 API. Sandbox credentials from `developer.bka.sh` may be issued for `v1.2.0-beta` only.
2. If you handed bKash support a webhook listener URL, ask whether your V2 account still sends notifications to it.
3. Drive one sandbox payment, one cancel and one refund end to end before you deploy.

Code of your own that reads `providerData.paymentID` on a bkash payment must read `providerData.paymentId` first for rows created after this update. A payment settled after this update keeps the payer's wallet as `providerData.payerAccount`, and a payment settled before it keeps `providerData.customerMsisdn`.

## Verify

```sh
pnpm typecheck
grep -n 'tokenized-checkout' packages/payment/src/providers/bkash.ts | head -3
```

The second command prints V2 paths.
