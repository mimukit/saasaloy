# Plan: Move payment-bkash to bKash Tokenized Checkout V2

Grilled: 2026-12-15

## Context

`payment-bkash` was built in plan [0063](0063-plan-billing-bkash-merchant-provider-2026-09-21.md) against bKash Tokenized Checkout `v1.2.0-beta`, read from `developer.bka.sh`. bKash has since sent the owner the official specification "PGW Tokenized Payment V2 (Non-Beta), API Specification, Product Integration V1.2". That document describes a different API. The module as built does not match it in any endpoint path, in most field names, or in the error shape.

The provider fails on its first call against a V2 host. `callToken` accepts a grant only when `statusCode === "0000"` (`modules/payment-bkash/files/bkash.ts:473`), and a V2 answer carries no `statusCode`. Every grant reads as a refusal, so no checkout starts.

What the V2 document says, in the parts this provider uses:

| Area | v1.2.0-beta, as built | V2 |
|---|---|---|
| Base URL | `https://tokenized.{sandbox.,pay.}bka.sh/v1.2.0-beta` | `https://tokenized.sandbox.bka.sh/v2`, `https://tokenized.pay.bka.sh/v2` |
| Grant | `/tokenized/checkout/token/grant` | `/tokenized-checkout/auth/grant-token` |
| Refresh | `/tokenized/checkout/token/refresh` | `/tokenized-checkout/auth/refresh-token` |
| Create | `/tokenized/checkout/create` with `mode: "0011"` | `/tokenized-checkout/payment/create`, no `mode` field |
| Execute | `/tokenized/checkout/execute` | `/tokenized-checkout/payment/execute` |
| Status | `/tokenized/checkout/payment/status` | `/tokenized-checkout/query/payment` |
| Refund | `/tokenized/checkout/payment/refund` | `/tokenized-checkout/refund/payment/transaction` |
| Refund status | not used | `/tokenized-checkout/refund/payment/status` |
| Success | `statusCode: "0000"` | no code; an error answer carries `externalCode` and `errorMessageEn` |
| Ids in bodies | `paymentID`, `trxID` | `paymentId`, `trxId` |
| Ids in the browser return | `paymentID`, `status` | `paymentID`, `status`, `signature` |
| Redirect URL | `bkashURL` | `bkashURL` in the sample, `bKashURL` in the field table |
| Invoice on a status answer | `merchantInvoiceNumber` | `merchantInvoice` (execute still says `merchantInvoiceNumber`) |
| Refund body | `amount`, `paymentID`, `trxID`, `reason`, `sku` | `refundAmount`, `paymentId`, `trxId`, `reason`, `sku` |
| Refund answer | `transactionStatus`, `refundTrxID` | `refundTransactionStatus`, `refundTrxId` |
| Refund limits | not stated | up to 10 partial refunds per transaction, within 60 days |
| Timeout | none in the module | "a default timeout of 30 seconds for all bKash API calls" |
| No answer from execute | falls through to status on an unmapped code only | "Call the Query Payment API to check the payment status" |

The review also found four defects that stay after a path swap:

- `INVALID_CREDENTIAL_CODES` holds `2001, 2002, 2003` (`bkash.ts:758`). In V2, `2002` is "Invalid Payment ID", `2003` is "Process failed", and `2001` is not listed.
- `RETRYABLE_CODES` holds `2056` and `2074` (`bkash.ts:761`). `2056` is "Invalid Payment State", which a retry does not fix, and `2074` is not listed. Only `503` is a maintenance answer.
- `postJson` throws on a non-2xx status before it reads the body (`bkash.ts:833`), so an `externalCode` on a 4xx is lost.
- The webhook finds its row by `merchantInvoiceNumber` on the status answer (`bkash.ts:583`), and `mismatchIn` skips the invoice check when that field is absent (`bkash.ts:723`). On V2 the field is `merchantInvoice`, so the webhook settles nothing and the invoice check never runs.

## Design decisions (settled)

| Decision | Choice |
|---|---|
| Keep the module name, or add a `payment-bkash-v2` module | Keep `payment-bkash` and move it to V2 in place. Two modules would put two `bkash` provider names in one registry for the same merchant account, and the V2 document is the one bKash hands merchants now. |
| Keep a beta mode behind an env var | No, and the update note adds no hold step. One API per file. A project that must stay on beta keeps the file it has, and `saasaloy update` lets it decline the change. |
| How the provider tells success from refusal | An answer is a refusal when it carries `externalCode`, or a `statusCode` other than `0000`. The `statusCode` branch costs one line and keeps a V2 host that still answers in the beta shape from settling a refusal as a success. |
| Non-2xx answers | Read the body first. A JSON body with an error code is a refusal and maps through the code table. A body without one throws `provider_error` with `http_<status>`, `retryable` only for 5xx and 429. |
| Timeout | 30 seconds on every call, through `AbortSignal.timeout(30_000)`. A timeout throws `provider_error` with `providerCode: "timeout"`, `retryable: true`. |
| Execute with no answer | A transport failure or a timeout on `execute` falls through to `query/payment`, as the V2 flow says. Not reaching `query/payment` either throws `retryable` and settles nothing. |
| The `signature` on the return | Kept from the create answer in `providerData.signature`. A return whose `signature` differs from the stored one is `callback_invalid`, and a return with no `signature` passes. It is a cross-check only: bKash publishes no algorithm, so the outcome still comes from an `execute` or `query/payment` answer the provider fetched. |
| Rows created by the beta file | `storedPaymentId` reads `providerData.paymentId`, then `providerData.paymentID`. An in-flight or settled beta row keeps its return and its refund path. |
| Invoice field on a status answer | Read `merchantInvoiceNumber`, then `merchantInvoice`. The webhook and the mismatch check use the one value. |
| Refund window | Refuse before the call when `settledAt` is more than 60 days old, with `invalid_request` and `providerCode: "refund_window"`. The 10-refund cap is left to bKash: the core passes no refund count. |
| A refund call with no answer | Call `refund/payment/status`. If the sum of its `Completed` refunds equals the row's `refundedAmount` plus this refund, the refund landed and the newest `refundTrxId` is returned. If it equals `refundedAmount`, bKash shows nothing moved, but its refund list may lag behind a refund still in progress, so the error is `provider_error` with `providerCode: "refund_not_found"`, not retryable, and the message tells the operator to wait a minute and check the merchant portal before refunding again. Any other sum is `provider_error`, not retryable, with `providerCode: "refund_unknown"`, because a refund made in the merchant portal breaks the arithmetic and a second refund is worse than a person checking. |
| Code table | Rebuilt from the V2 list. Payer-side refusals (`2009`–`2011`, `2013`–`2019`, `2023`, `2037`, `2038`, `2043`, `2045`, `2057`–`2059`) are `declined`. Refund refusals (`2026`, `2028`, `2034`, `2035`, `2042`) are `declined`. Request-shape codes (`2004`–`2008`, `2025`, `2031`, `2048`, `2049`, `2063`, `2065`) are `invalid_request`. `2069` is cancel. `503` is the only retryable code. Everything else is `provider_error`, not retryable. |
| bKash's message | `errorMessageEn` ends every `PaymentError` message verbatim, and a declined outcome keeps it as `providerData.declineMessage` beside `declineCode`. V2 says to show the customer bKash's message unchanged; a shopper page reads it from the row. |
| The webhook | Kept as it is: a bare hint that triggers a `query/payment` re-read. The V2 document does not describe it. The skill says so and tells the merchant to confirm the listener with bKash support. |
| Token policy | Unchanged. V2 repeats the two-calls-an-hour limit and says to refresh at minute 50 or 55. The 15-minute job acts inside 20 minutes of expiry, between minute 40 and 55. |
| Other `transactionStatus` values | Any value besides `Completed` settles nothing until the Phase 5 sandbox run shows it. A value the run shows is then mapped: `Cancelled` and `Expired` to `cancelled`, `Failed` to `failed`, each recorded in this plan with the run that showed it. Statuses from the beta documentation are not mapped on its word. |
| Showing `errorMessageEn` to the shopper | The skill tells the shopper route to show `providerData.declineMessage`. `PaymentError` gains no customer-message field: that is core work for every provider. |
| `execute` times out and `query/payment` says `Initiated` | The row stays `pending`. The skill's manual path covers it, and the shopper starts a new payment, which is the spec's "retry from Create Payment". |
| Test runner | `node:test` through `pnpm test:modules`, the runner the module already uses. Phase 5 is a manual run against the real sandbox, not a test suite. |
| Where the work lands | This plan commits to `main`. The module change goes on branch `issue-446-move-the-provider-to-bkash-tokenized-checkout-v2` as one `feat(payment)!:` commit carrying the update note, in a draft PR titled `feat(payment)!: move payment-bkash to bKash Tokenized Checkout V2`. The PR is marked ready after Phase 5. |
| Agreement (saved wallet) APIs | Out of scope. They are recurring-charge plumbing and belong to a `subscription` provider. |

## Approach

### Phase 1: Rewrite `files/bkash.ts` against V2 (#446) (built 2026-12-15)

1. Base URLs and the seven paths from the table above.
2. One `call()` that posts JSON with the 30-second timeout and answers `{ ok: true, body }` or `{ ok: false, code, message }`. It reads the body before it judges the HTTP status.
3. Token: success is an `id_token` with no error code. `expires_in` is read as a number or a string.
4. Create: no `mode`. Accept `bkashURL` or `bKashURL`. Keep `paymentId` and `signature` in `providerData`.
5. Return: check `paymentID` and `signature` against the row, then `execute`, with the fall-through to `query/payment` on any unmapped code or on no answer.
6. `outcomeFor` reads `trxId`, `transactionStatus`, `amount`, `currency` and the invoice under either name.
7. Refund: the V2 body and answer, the 60-day check, and the `refund/payment/status` reconciliation when the call has no answer.
8. The V2 code table.

Done when: `grep -c 'v1.2.0-beta\|tokenized/checkout' modules/payment-bkash/files/bkash.ts` prints `0`.

### Phase 2: Rewrite `files/bkash.test.ts` (#446) (built 2026-12-15)

Every existing case, moved to V2 shapes, plus: an error answer on HTTP 400 keeps its `externalCode`; a timeout on `execute` settles through `query/payment`; a return with a foreign `signature` is refused; a status answer with `merchantInvoice` settles the webhook and runs the invoice check; the `bKashURL` spelling; a beta row with `providerData.paymentID` still settles and refunds; a refund past 60 days is refused before any call; a refund with no answer reconciles as landed, as not landed, and as unknown; the code table maps one code of each class.

Done when: `pnpm test:modules` passes with the `payment-bkash` suites listed.

### Phase 3: Skill, descriptor, update note, generated docs (#446) (built 2026-12-15)

- The skill names V2, the new paths where it names them, the 30-second timeout, the signature cross-check, the refund limits and reconciliation, and that the webhook is not in the V2 document.
- The descriptor's `BKASH_MODE` text names the `/v2` hosts.
- `modules/payment-bkash/update-notes/0001-bkash-v2.md` tells a project what `saasaloy update` changes, and that the merchant asks bKash whether the account's credentials work on V2 before it deploys.
- `pnpm docs:generate`, then `pnpm gate`.

Done when: `pnpm gate` exits 0 and `pnpm docs:stale` reports every page current.

### Phase 4: Apply the grill's changes (#446)

1. A refund with no answer that `refund/payment/status` shows as not landed throws `provider_error` with `providerCode: "refund_not_found"`, `retryable: false`, and a message that tells the operator to wait a minute and check the merchant portal.
2. The test for that case asserts the new code and `retryable: false`, and that the reservation is released.
3. The skill's refund list names `refund_not_found`, and tells the shopper route to show `providerData.declineMessage`.
4. Commit on `issue-446-move-the-provider-to-bkash-tokenized-checkout-v2` and open the draft PR.

Done when: `pnpm gate` exits 0 and the draft PR exists.

### Phase 5: Run against the real V2 sandbox (#446)

Attended: V2 sandbox credentials from the owner, and a person to pay on bKash's sandbox page.

1. One payment that settles, one cancel, one partial refund, and one tab left on bKash's page until its payment ID expires after 24 hours.
2. Record the HTTP status of an error answer, every `transactionStatus` seen, whether the return's `signature` equals the create answer's, and whether a webhook arrives.
3. Map each status the run showed, as the settled decision says, with a test for each.
4. Mark the PR ready for review.

Done when: one sandbox payment settles, one cancel cancels, one partial refund records its `refundTrxId` on the admin Payments page, and each open question below has an answer in this plan.

#### Sandbox run, 2026-12-17

Run on `.dev/playground` (preset `full` plus `ecommerce` and `payment-bkash`, `PAYMENT_PROVIDER=bkash,console,manual`) against `https://tokenized.sandbox.bka.sh/v2`, with the V2 UAT credentials bKash sent the owner. Shopper checkout through the storefront, refund through the admin Payments page. A temporary log line in the playground's copy of `bkash.ts` printed each bKash answer; the repository file was not changed. Sandbox wallets from bKash's public developer docs, OTP `123456`, PIN `12121`.

| Case | What bKash answered | Row |
|---|---|---|
| Token grant and create, ৳710.00 | create 200, `transactionStatus: "Initiated"`, `bkashURL` (lower-case k), `signature` | `pending`, `providerData.paymentId` and `signature` kept |
| Pay with wallet `01929918378` | bKash page "Insufficient balance"; return `status=failure`; `query/payment` 200 `Initiated` | `failed`, no `declineCode` |
| Pay again with wallet `01619777282` | `execute` 200 `Completed`, `trxId` `DLH70QLQ31`, `payerAccount`, `merchantInvoiceNumber`, `maxRefundableAmount` | `successful`, settled ৳710.00 |
| Partial refund ৳100.00 | `refund/payment/transaction` 200, `refundTransactionStatus: "Completed"`, `refundTrxId` `DLH50QLQ39` | refund row with `provider_refund_id` `DLH50QLQ39`; admin shows "Refunded BDT 100.00" |
| Cancel on bKash's page, ৳510.50 | return `status=cancel`; `query/payment` 200 `Initiated`, `merchantInvoice` | `cancelled`, amount 51050 poisha |
| `status=success` return without paying | `execute` **HTTP 400** `{"internalCode":"invalid_payment_state","externalCode":"2056","errorMessageEn":"Invalid Payment State","errorMessageBn":null}`; fall-through `query/payment` 200 `Initiated` | stays `pending` |
| Return with a forged `signature` | no bKash call | api answers 400 `callback_invalid`, row unchanged |

Other observations:

- bKash appends `apiVersion=2/` to every return URL. The provider ignores it.
- `query/payment` carries `verificationStatus: "Incomplete"` on every unpaid payment, and `paymentExecuteTime` after a failed `execute`.
- One token grant served the whole run.
- Outside this provider: the admin Payments page records the refund but does not show its `refundTrxId` (the row holds it), and the refund dialog reads "Log a refund you already sent" for a gateway refund. A payment failed through the return keeps no `declineMessage`, because bKash shows its reason only on its own page, so the shopper sees "Your bKash payment was not accepted".

Still open: the 24-hour expiry of payment `TR0011SanfEbb1797492965037` (row `f3303ea5-061e-4f23-928b-e851b30708eb`, left `Initiated` at 13:36 GMT+0600 on 2026-12-17), and the webhook, which needs a public URL.

## Open questions

- Has bKash retired `v1.2.0-beta` for existing merchants, and do beta credentials work on the V2 hosts? The update note tells the merchant to ask bKash support. **Partly answered 2026-12-17:** the V2 UAT credentials bKash issued work on `tokenized.sandbox.bka.sh/v2`. Whether beta credentials work there is still unknown.
- Does V2 still send the SNS-shaped webhook? The document does not describe it. **Unanswered:** the sandbox run had no public URL.
- Which `transactionStatus` values besides `Initiated` and `Completed` does `query/payment` answer? The document says "For details about the mapping between other states" and gives none, so any other value settles nothing and the row stays `pending`. **Answered 2026-12-17, for the sandbox:** only `Initiated` and `Completed`. A cancelled payment and a payment refused for insufficient balance both read `Initiated`; only the return's `status` tells them apart. No new status is mapped. The 24-hour expiry may still show another value.
- Is the HTTP status of an error answer 200 or 4xx? The document's samples omit it. Phase 1 handles both. **Answered 2026-12-17:** 400, with `externalCode` and `errorMessageEn` in the body.
- Does the return's `signature` equal the create answer's? **Answered 2026-12-17:** yes, on every return, and the create answer's callback URLs carry the same value.

## Non-goals

- The agreement APIs, `payment-with-agreement`, and Search Transaction.
- Aggregator fields: `subMerchantName` and `merchantAssociationInfo`.
- A reconciliation job for created-but-unsettled payments. Plan 0063 left it as a core follow-up, and it stays one.
