---
name: saasaloy-subscription
description: Runbook for the subscription capability — provider-agnostic subscriptions in packages/subscription, with a plan file, a projection table, a billable-subject file, plan entitlements and per-provider modules. Use when adding a plan, adding a plan feature or a numeric limit, gating an API route with requireFeature or requireWithinLimit, reading the 402 it returns, working out why a subject resolves to the free plan, wiring a checkout or portal route, reading a SubscriptionError, choosing or switching SUBSCRIPTION_PROVIDER, registering a webhook in the vendor's dashboard, writing a third subscription provider, renewing a plan through the payment capability (bKash, Nagad, bank transfer, SSLCOMMERZ) with a price and renewal "payment", or upgrading a project that still has `billing` installed.
---

# subscription — provider-agnostic subscriptions from `packages/subscription`

`packages/subscription` (`@repo/subscription`) is the capability core: a provider contract, a plan table, a billable-subject file, the projection rules over `subscriptions`, the plan entitlements (`src/entitlements.ts`, with the `requireFeature` and `requireWithinLimit` gates in `apps/api`), and a **provider registry**. It has **zero npm runtime dependencies** and names no payment vendor. Each provider ships as its own module, dropping one file into `src/providers/` and registering itself in the `providers` array in `src/index.ts`.

Callers import `@repo/subscription`, call `createSubscription(env)`, and never learn who takes the money. It is the same shape as `@repo/email` and `@repo/queue`, on purpose (ADR 0033, ADR 0034).

## The contract

```ts
interface SubscriptionProvider {
  name: string;
  createCheckout(env, ctx, { subject, planId, interval, successUrl, cancelUrl });
  createPortal(env, ctx, { subject, returnUrl });
  changePlan(env, ctx, { subject, planId, interval, successUrl, cancelUrl, current? });
  cancel(env, ctx, { subject });
  restore(env, ctx, { subject });
  setQuantity(env, ctx, { subject, seats });
  listInvoices(env, ctx, { subject });
  renewsByPayment?: boolean;
  authPlugin?: unknown;
}
```

`env` goes in whole. Which key a provider reads — a secret key, a webhook signing secret, nothing — is exactly what a route must not know for providers to stay swappable. The core never reads `process.env`.

`createSubscription(env)` throws a plain `Error` when `SUBSCRIPTION_PROVIDER` is unset or names a provider that is not installed. Required even with one provider installed, and there is no fallback in either direction: a silent default would either stop taking payments in production or start charging a real card in a test.

Every contract method throws exactly one error type, `SubscriptionError`, with a stable `code`: `invalid_request`, `conflict`, `not_found`, `card_declined`, `rate_limited`, `webhook_invalid`, `provider_error`. The vendor's own code stays in `providerCode` and `retryable` is set honestly. The core never retries; `retryable` is what the `subscription.event` consumer reads to decide between another delivery and the dead-letter queue.

## `HostContext`

Every contract method takes `{ headers: Headers; auth: unknown }` as its second argument, supplied by the route in `apps/api`.

The dependency runs `auth` → `subscription` and never back (ADR 0034). `packages/subscription` cannot import the auth instance to reach a vendor plugin mounted on it, and `apps/api` is the one workspace that imports both packages, so it hands the instance in. The route picks it with `authFor(c)` from `@repo/auth/server`: `auth` (the client session) by default, `adminAuth` (the admin session) when the request carries `x-auth-audience: admin`, as every call from `apps/admin` does. The subscription screen in the admin app therefore bills the admin signed in there, not a client signed in on another tab. `auth` is `unknown` on purpose and is cast inside the provider file, which is what keeps every Better Auth type out of the core.

`headers` is `c.req.raw.headers`, forwarded so a provider can resolve the session the vendor's own endpoints expect.

## The subject file

`packages/subscription/src/subject.ts` owns who the bill is addressed to. It exports `resolveSubject(c)`, `authorizeSubject(user, subject, action)` and `assertSubject(...)`.

The default bills the signed-in user: `customerType` is `"user"`, `referenceId` is the user id, and the only subject a user may act on is their own. **Installing `teams` replaces this one file** with an organization version, which reads the active organization off the session and checks membership instead. Nothing else in the capability — no route, no job, no entitlement check — learns which of the two it has. That is the whole point: moving subscription from users to organizations is a one-file change.

`subscription-stripe` wires `authorizeSubject` into the plugin's `authorizeReference`, so the same rule guards the vendor's own endpoints as guards these routes.

## The plan file

`packages/subscription/src/plans.ts` is the file you edit. A plan carries `id`, `name`, `features` (booleans), `limits` (numbers), `trialDays?` and `providerIds` mapping a provider name to its price ids per interval. A plan that the subscriber pays for by hand takes `price` and `renewal: "payment"` instead; see [Renew a plan through a payment](#renew-a-plan-through-a-payment).

**Exactly one plan carries neither `providerIds` nor a `price`, and that one is the default** — what a subject with no live subscription resolves to, and what a locked subject falls back to. `definePlans` throws at module load when that stops being true, so the failure is a deploy that will not boot rather than a request that resolves to `undefined`.

Nothing seeds a table and nothing reads a plan back from a vendor. `stripeAuthPlugin()` maps this list into the plugin's own shape: `providerIds.stripe.monthly` → `priceId`, `.yearly` → `annualDiscountPriceId`, `trialDays` → `freeTrial.days`.

**The landing page keeps its own copy.** The base's `pricing-table` block reads `content/landing.ts`, and nothing patches one file from the other. Change a price and change both.

## Entitlements — what a plan allows

`packages/subscription/src/entitlements.ts` answers three questions about a billable subject: which plan, which boolean **plan features**, which numeric limits. `apps/api/src/middleware/require-feature.ts` is the HTTP gate over the same answer.

Call a boolean allowance a **plan feature**, never a "feature flag". The `feature-flags` module owns that second term for an operator toggle, and the two answer different questions.

It calls no payment provider and needs none installed. A project on `subscription-console` still resolves every subject to the default plan and gates plan features on it.

The two sources are both yours: `plans.ts` for the plan table, and `subscriptions` for the projection the event path writes.

### The resolution rule

The subject's **latest** row counts when its status is `trialing`, `active` or `past_due` **and** `lockedAt` is null. Anything else resolves to the default plan:

| State | Resolves to |
|---|---|
| No row at all | default plan |
| `trialing`, `active`, `past_due`, unlocked | that row's plan |
| `past_due` with `lockedAt` set by the dunning sweep | default plan |
| `canceled`, `unpaid`, `incomplete`, `paused` | default plan |
| A row naming a plan `plans.ts` no longer has | default plan |

`past_due` keeps the paid plan on purpose. The daily lockout job ends the grace period, not the first failed charge — see "Statuses and the lockout" below.

The last row is worth knowing about: dropping a tier out of `plans.ts` while someone is still subscribed to it puts them on the free plan rather than failing every request they make. The row is still in the table for an operator to see.

### Read an entitlement

```ts
import { currentPlan, hasFeature, limit, withinLimit } from "@repo/subscription/entitlements";

const plan = await currentPlan(store, subject);
const canExport = await hasFeature(store, subject, "export");
const seats = await limit(store, subject, "seats"); // -1 means unmetered
const roomForOneMore = await withinLimit(store, subject, "seats", filled);
```

`store` is the `SubscriptionStore` port — `createSubscriptionStore(db)` inside `withDb`, exactly as a subscription route builds it. `subject` comes from `resolveSubject(c)`.

An unknown feature name is `false` and an unknown limit is `0`. A typo denies rather than granting an unbounded quota.

### Gate a route

```ts
import { requireFeature, requireWithinLimit } from "../middleware/require-feature";
import type { EntitlementVariables } from "../middleware/require-feature";

export const exportRoute = new Hono<{
  Bindings: AuthDbBindings;
  Variables: EntitlementVariables;
}>()
  .post("/export", requireFeature("export"), (c) => c.json({ ok: true }))
  .post("/projects", requireWithinLimit("projects", countProjects), create);
```

Both refuse with **402 Payment Required** and name what was short:

```json
{ "error": { "code": "feature_required", "feature": "export", "message": "…" } }
{ "error": { "code": "limit_reached", "limit": "projects", "message": "…" } }
```

402 rather than 403 because it is the one status a plan picker can act on without a second round trip. An anonymous caller gets 401 instead: they have no plan to be short of.

### The per-request memo

The resolved plan is cached in `c.var.entitlements` for the life of the request, so two gates on one route do one read between them. The cache is an argument rather than a module-level map, and that is mandatory rather than tidy: a Workers isolate is reused across requests, so a module-level cache would answer the next subject with this one's plan.

Pass the same cache when you call the functions directly:

```ts
const cache = withEntitlementCache(c);
await hasFeature(store, subject, "export", cache);
await limit(store, subject, "seats", cache);   // no second query
```

Omit it and each call is its own read, which is the right default for a one-off check.

### Caching beyond the request

There is none yet. `invalidateEntitlements(subject)` is a no-op the event consumer already calls, and it is the single function a `kv` cache would fill in — that is a follow-up issue, after the `kv` capability lands. Do not add a cache with a lifetime longer than a request until then.

### Adding a plan feature or a limit

Edit `plans.ts` and nothing else. There is no table to seed, no migration, and no admin editor — that was settled against on purpose. A new plan feature needs a `features` entry on every plan that grants it; anything unset reads as denied.

## The routes

`modules/subscription` mounts nine endpoints at `/subscription` in `apps/api`, all behind the session that `x-auth-audience` names (the client session unless the admin app calls):

| Route | Body | Answers |
|---|---|---|
| `POST /subscription/checkout` | `planId`, `interval`, `successUrl`, `cancelUrl` | `{ url }` |
| `POST /subscription/portal` | `returnUrl` | `{ url }` |
| `GET /subscription/subscription` | — | `{ subscription, plan, plans, renewal }` |
| `POST /subscription/renew` | `method`, `returnUrl` | `{ next, renewalId }` |
| `POST /subscription/renew/submit` | `renewalId`, `transactionId`, `senderAccount`, `amount` | `{ submitted }` |
| `POST /subscription/cancel` | — | `{ url }` |
| `POST /subscription/restore` | — | `{ url }` |
| `POST /subscription/change-plan` | `planId`, `interval`, `successUrl`, `cancelUrl` | `{ url }` |
| `GET /subscription/invoices` | — | `{ invoices }` |

`successUrl`, `cancelUrl` and `returnUrl` have to be absolute URLs **on the origin `SUBSCRIPTION_APP_URL` names**, and the route answers `invalid_request` otherwise. The vendor sends a browser to each of them, so an unchecked value turns a genuine provider URL into a redirect to somewhere else (CWE-601). Set `SUBSCRIPTION_APP_URL` to your admin app before you point the checkout anywhere but `http://localhost:3001`.

`POST /subscription/checkout` **refuses when a live subscription already exists**, with `invalid_request` and a message pointing at the portal. One live subscription per subject is the settled rule; the table keeps history rows, and add-ons are a follow-up issue.

A `SubscriptionError` is rendered as the api's `{ error: { code, message } }` envelope with a status per code: 400 for `invalid_request` and `webhook_invalid`, 402 for `card_declined`, 409 for `conflict`, 404 for `not_found`, 429 for `rate_limited`, 502 for `provider_error`.

## The projection, and who writes it

`subscriptions` and `subscription_events` are a **projection of the vendor's record**, not the record itself (ADR 0034). Every id that identifies a row upstream is a provider id, every write comes from an event the vendor sent, and the whole table is rebuildable by replaying events.

**No route writes the table.** The one writer is `applyEvent`, reached from the `subscription.event` job. That keeps one dedupe rule and one code path to test.

`applyEvent` takes a `SubscriptionStore` port rather than a Drizzle client, because the core has zero npm dependencies. `apps/api/src/subscription-store.ts` builds that port over the request's client, owns the `AsyncLocalStorage` scope, and registers a reader for it with `setSubscriptionStoreResolver` at module load. A job handler — which gets only `(payload, ctx)` — reads the port back with `requireSubscriptionStore()`. The scope lives in `apps/api` rather than in the core because `node:async_hooks` would force `"types": ["node"]` on every workspace that imports `@repo/subscription`, `packages/queue` first. Same arrangement as `packages/auth/src/db-scope.ts`, and for the same reason.

A job opens the scope itself. Every job body wraps its work in `inSubscriptionStore(...)`, which reuses the scope a subscription route already opened and otherwise calls the runner `apps/api/src/subscription-store.ts` registers with `setSubscriptionStoreRunner` — a `withDb` over the importable Workers `env` that closes its client when the message settles. That is what makes the three request-less paths work: the Workers queue consumer, the daily cron tick, and a vendor webhook posting to the endpoint the auth plugin mounts under `/auth/*`. A consumer needs to wrap nothing, and `queue-memory` running the job inline inside a route keeps writing through that request's own client.

## The event path

```
vendor webhook → provider verifies the signature → maps onto a SubscriptionEvent
  → enqueue("subscription.event", event) → consumer → applyEvent → subscriptions
```

Normalized event types: `subscription.changed`, `subscription.deleted`, `trial.ending`, `payment.failed`, `payment.succeeded`. A vendor event that maps to none of them is dropped in the provider and never enqueued.

`applyEvent` inserts `(provider, providerEventId)` into `subscription_events` **first** and returns early on the primary-key conflict. Every side effect below that insert — the row write, the lock clear, the emails — sits inside the guarded body, so a redelivered event runs none of them a second time. At-least-once delivery makes that mandatory, not optional.

`applyEvent` runs the event insert, the row write, the lock clear and the `processedAt` stamp in one transaction through `SubscriptionStore.transaction(body)`. A failed write rolls the `subscription_events` row back too, so the vendor's redelivery is not a duplicate and applies. The emails go after the commit, and the `reminderSentAt` stamp after the trial email: a crash between the commit and the send loses that one email and never sends it twice.

`transaction(body)` is a required method of the port. `apps/api/src/subscription-store.ts` opens a Postgres transaction with `transaction(db, …)` from `@repo/db/client` and hands `body` a store over it. A fake store in your own tests implements it as `transaction(body) { return body(store) }`.

`subscription_events` is never pruned. It grows by a handful of rows per subscription per month, which is the price of the dedupe guarantee surviving a vendor's redelivery window.

## Register the webhook

Stripe posts to **`https://<your-api-host>/auth/stripe/webhook`**, under the client auth base path, because `@better-auth/stripe` owns the endpoint and the signature check. `subscription-stripe` registers the plugin on both `auth` and `adminAuth`, so the same endpoint also exists under `/admin/auth/stripe/webhook`; register only the `/auth` one, so each event arrives once. Set `STRIPE_WEBHOOK_SECRET` to the signing secret the dashboard shows for that endpoint.

Subscribe these events and no others:

- `checkout.session.completed`
- `customer.subscription.created`
- `customer.subscription.updated`
- `customer.subscription.deleted`
- `customer.subscription.trial_will_end`
- `invoice.payment_failed`
- `invoice.paid`

Locally, forward them with `stripe listen --forward-to localhost:4000/auth/stripe/webhook`.

## The providers

`SUBSCRIPTION_PROVIDER` selects one, always. Unset or unknown throws at construction, in both directions: a deploy that quietly stops taking payments and a test run that quietly charges a real card are both worse than a throw.

| Provider | `SUBSCRIPTION_PROVIDER` | Needs | Auth plugin |
|---|---|---|---|
| `subscription-stripe` | `stripe` | a Stripe account, `stripe` 22.6.1 + `@better-auth/stripe` 1.7.3 | yes — mounts the endpoints and the webhook |
| `subscription-console` | `console` | nothing | no |

`subscription-stripe` reads `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`. The comment above each key in `packages/env/.env.example` states when the key is required, and the `saasaloy-env` skill explains the marker lines.

**`subscription-console` is how you develop.** It completes checkout, portal, change-plan, cancel and restore with no account and no network, by handing the route a `CheckoutResult.event` the route enqueues. With `queue-memory` installed the consumer runs inline, so the row is there by the time the route answers. Its ids are `console_sub_…` and `console_cus_…`, derived from the subject, so a `console_`-prefixed id in a production table is a loud signal that the wrong provider is selected.

`cancel` and `restore` carry no plan of their own, so the route reads the live row and passes it as `SubjectInput.current`. `subscription-stripe` ignores that field — its webhook carries the whole record — and `subscription-console` throws `not_found` without it rather than inventing a plan and writing the invention over the real row.

**A provider with its own webhook enqueues through `enqueueSubscriptionEvent`**, not through `@repo/queue`. `packages/queue` imports `packages/subscription` to register `subscriptionEventJob()`, so an import back would be a cycle. `apps/api/src/subscription-store.ts` calls `setSubscriptionEnqueuer` at module load, the same arrangement `setSubscriptionStoreResolver` uses for the database.

## The Stripe field map, and what to re-check on a version bump

`subscription-stripe` maps `@better-auth/stripe`'s own model onto the core's vendor-blind columns through `schema.subscription`. It sets no `modelName`: the plugin's own model is `subscription`, `packages/auth/src/auth.ts` passes `usePlural: true` to the Drizzle adapter, and the adapter asks the schema object for `subscriptions`, the core's export key. The adapter matches the **Drizzle export key**, never the SQL table name, and every value below is a Drizzle property, not a column name.

Checked against `@better-auth/stripe` **1.7.3**. These are all sixteen fields that version declares for its `subscription` model, plus the one it declares on `user`:

| Plugin field | Core column | Plugin field | Core column |
|---|---|---|---|
| `plan` | `plan` | `cancelAtPeriodEnd` | `cancelAtPeriodEnd` |
| `referenceId` | `referenceId` | `cancelAt` | `cancelAt` |
| `stripeCustomerId` | `providerCustomerId` | `canceledAt` | `canceledAt` |
| `stripeSubscriptionId` | `providerSubscriptionId` | `endedAt` | `endedAt` |
| `stripeScheduleId` | `providerScheduleId` | `seats` | `seats` |
| `status` | `status` | `billingInterval` | `billingInterval` |
| `periodStart` | `periodStart` | `trialStart` | `trialStart` |
| `periodEnd` | `periodEnd` | `trialEnd` | `trialEnd` |
| `user.stripeCustomerId` | `users.subscriptionCustomerId` | | |

Three consequences worth holding:

- **The customer link is a real column on `users`.** `modules/subscription` adds `users.subscriptionCustomerId` with a `drizzle-column` patch on `packages/db/src/schema/auth.ts`, because a Better Auth plugin writes the customer id onto the `user` model and cannot be pointed at another table. `saasaloy remove subscription` takes the column back out of the schema file; the deployed column survives until you generate and apply the migration.
- **`limits` is not passed through to the plugin.** The plugin writes a `limits` field onto the row whenever a plan config carries one, and that field is outside its declared schema, so no column exists for it. Limits live in `plans.ts`, and the entitlement resolver in `src/entitlements.ts` (`limit()`) reads them there.
- **The plugin's plan `name` is this project's plan *id*.** It lower-cases `name` and stores it in the `plan` column, which is the string `findPlan(plans, …)` looks up. Keep plan ids lower-case.

**On a `better-auth` or `@better-auth/stripe` bump:** open the new version's schema module and diff its `subscription` and `user` field lists against the table above. A field the plugin writes with no column behind it fails at the first webhook, not at `pnpm typecheck`.

**Two known limits of the Stripe path.** A subscription created by hand in the Stripe dashboard has no `referenceId` in its metadata, so `onEvent` cannot address a subject and enqueues nothing — the plugin's own handler still writes the row, but the queued side effects are skipped. And `invoice.paid` / `invoice.payment_failed` carry no subscription state worth projecting, so they enqueue the fact and no row; Stripe sends a `customer.subscription.updated` alongside whenever the plan or the status actually moved.

## Statuses and the lockout

Normalized statuses: `trialing`, `active`, `past_due`, `canceled`, `unpaid`, `incomplete`, `paused`. A provider maps its own vocabulary onto these and keeps the raw value in `metadata`.

`trialing`, `active` and `past_due` all still entitle the paid plan. `past_due` is in that set on purpose: a failed payment keeps the plan until the daily lockout job sets `lockedAt`, after `config.subscription.lockoutDays` days (14 by default; override it in `packages/config/src/project.ts`). A locked row keeps its status and stops entitling its plan; `payment.succeeded` clears the lock. `lockedAt` and `reminderSentAt` are core-only columns and no provider ever writes them.

Clearing the lock does not need a projected row on the event. Stripe's `invoice.paid` carries an invoice and no subscription, so `applyEvent` reads the subject's current row back for `payment.succeeded`, `payment.failed` and `trial.ending` when the event brings none. That is the whole reason the one event that ends a lockout can end one.

## Trials, dunning, and the four emails

Every subscription side effect runs as a queue consumer or a scheduled job. None of them runs in a request handler, and that is a rule rather than a preference: a route that sent the payment-failed email would send it again on each webhook redelivery, and would send nothing at all when the charge fails while nobody is signed in — which is the normal case.

| Trigger | Where it runs | What it does |
|---|---|---|
| `trial.ending` (Stripe's `customer.subscription.trial_will_end`, three days out) | `subscription.event` consumer | Sends `trial-ending`, stamps `reminderSentAt`. Once per subscription, not once per delivery: a vendor that sends the event twice under two ids still sends one email. |
| `payment.failed` (`invoice.payment_failed`) | `subscription.event` consumer | Sends `payment-failed`, naming the date the lockout would run. Once per distinct failure, because dunning is a sequence. |
| `subscription.past-due-lockout`, daily at 03:00 UTC | `queue.schedules` → `queue.jobs` | Sets `lockedAt` on `past_due` rows last touched more than `config.subscription.lockoutDays` days ago, and sends `account-locked`. Idempotent: a locked row is out of the next sweep's set. |
| `subscription.renewal-due`, daily at 02:00 UTC | `queue.schedules` → `queue.jobs` | Only for a plan with `renewal: "payment"`. Marks a row whose period ended `past_due` and sends `renewal-due`, or ends it when it was set to cancel. |
| `payment.succeeded` (`invoice.paid`) | `subscription.event` consumer | Clears `lockedAt`. |

The four templates ship into `@email/templates/` and are ordinary email templates — edit them there. `apps/api/src/subscription-store.ts` chooses which one to render and fills in the app name — `config.subscription.appName`, falling back to `config.app.name`, both in `packages/config/src/project.ts` — and `SUBSCRIPTION_APP_URL` (an absolute `https:` URL, or `http://localhost:*`; the renderer refuses anything else).

`packages/subscription` sends nothing itself. It decides *when* an email is owed and *to whom* through two ports — `setSubscriptionNotifier` in `src/notify.ts` and `SubscriptionStore.recipientFor` — and `apps/api/src/subscription-store.ts` supplies both, next to the store resolver and the enqueuer. That is what keeps `@repo/email` out of the core. A subject with no resolvable address is a skip, not a failure: the state write has already happened, and a job that retried forever over a deleted user's trial reminder would be worse.

The lockout window is `config.subscription.lockoutDays`, a checked-in value, not an env var: two deployments of one project give a past-due customer the same grace. The sweep and `apps/api/src/subscription-store.ts`, which computes the date the `payment-failed` email names, both import it from `@repo/config`, so a job handler with no `env` still reads it. Until #162 it was the `SUBSCRIPTION_LOCKOUT_DAYS` env var, which nothing reads now; `saasaloy doctor` reports a `.env` that still sets it. The cron stays the literal `0 3 * * *` in `src/jobs/past-due-lockout.ts`, because a bad cron string would pass `typecheck` and fail on every tick.

## Renew a plan through a payment

bKash, Nagad, a bank transfer and SSLCOMMERZ have no subscription object, so nobody charges the next period. For such a plan the subscriber pays each period through the `payment` capability, and the payment extends the subscription (ADR 0045, ADR 0084).

### Set it up

1. Run `saasaloy add payment payment-manual` (or another payment provider) beside `subscription`. Configure it as the `saasaloy-payment` skill says.
2. Give the plan a `price` per interval, in minor units, and `renewal: "payment"`, in `packages/subscription/src/plans.ts`:

   ```ts
   {
     id: "pro",
     name: "Pro",
     price: { monthly: { amount: 49900, currency: "BDT" } }, // 499.00 BDT
     renewal: "payment",
   }
   ```

3. Set `SUBSCRIPTION_PROVIDER` to a provider that sets `renewsByPayment: true`. `subscription-console` does. Stripe does not, because it charges on its own, and checkout refuses the plan there.
4. Give `apps/api` a queue provider that runs schedules in production, such as `queue-cloudflare`. `queue-memory` has no clock.

`definePlans` refuses `renewal: "payment"` with no price, or beside `providerIds`, because the vendor behind a price id would charge as well.

**The first period is not charged.** `subscription-console` completes checkout for free. Use `trialDays` for an honest free start: the subscriber then owes the first payment when the trial ends. Do not sell a plan this way to subscribers you do not trust until your own checkout collects the first payment, because an ended subscriber can check out again.

### What happens

| When | What |
|---|---|
| `config.subscription.renewalWindowDays` (7) before the period ends | The subscription screen shows **Renew**. `POST /subscription/renew` opens one payment, with the price from `plans.ts`. |
| The payer sends a transaction id (a manual method) | The payment waits on the admin Payments page as `subscription`. |
| Staff confirm it, or the gateway reports it | The period grows by one interval, from the old end. A lock clears. |
| Staff reject it | Nothing changes. The screen says so and offers **Renew** again. |
| The period ends unpaid | The 02:00 UTC job sets `past_due` and sends `renewal-due`. The plan stays until the lockout, as for any `past_due` row. |

### The rules that protect the money

- **One open payment per subscription.** A partial unique index on `subscription_renewals` refuses a second. A second request gets the open one back, or `conflict` while staff review it.
- **One payment extends once.** The payment id is the event's dedupe key, and `applyEvent` reads the `payments` row again under the subscription's row lock.
- **The price is the quote.** A price change in `plans.ts` replaces an unpaid attempt and honours a paid one.
- **Grace days count as used, and locked days do not.** A subscriber locked for 6 days before staff confirm gets those 6 days back.
- **The core owns the period of a live row.** A plan change, a cancel or a restore cannot start a new free period or restart the lockout clock.
- **A dearer plan shortens the time left.** It starts at once, and the time that is left is cut so that it is worth the same money: 30 days at 499 become 15 days at 998. A cheaper plan keeps the date, and the move is refused until renewal opens, so that going down and up again cannot destroy paid time. A move to a plan that renews another way, or that has another currency, is refused; the subscriber cancels and subscribes again.
- **The plan is held while a payment is under review.** Checkout and change-plan answer `conflict`.
- **A subscriber can act only on their own.** The routes take the subscription from `resolveSubject(c)` and check `assertSubject(user, subject, "manage")`. When you replace `subject.ts` to bill an organization, `authorizeSubject` decides which members may pay.

### A payment that extends nothing

A payment confirmed after the subscription ended does not extend it, and neither does a hosted checkout for the old plan that is paid after a plan change. The renewal becomes `refused`, and the api logs `Refund it on the Payments page` with the payment id. Find them all:

```sql
select payment_id, reason, updated_at from subscription_renewals where status = 'refused';
```

Refund each one on the Payments page. The screen does not tell the subscriber, so write to them. A refund never shortens a period, so to take back an applied renewal, refund it and cancel the subscription.

### When a payment does not show

The payment listener is the fast path. If it fails, the payment stays `successful` and the 02:00 UTC job applies it. To see what the job will pick up:

```sql
select p.id, p.status, r.status from payments p join subscription_renewals r on r.id = p.reference_id
where p.reference_type = 'subscription' and p.status = 'successful' and r.status in ('open', 'closed');
```

A project whose `PAYMENT_APP_URL` names a shop on another origin than the subscription screen still renews. The payer of a hosted checkout then finishes on the provider's page instead of coming back.

## Upgrading from `billing`

This capability shipped as `billing`, with the providers `billing-console` and `billing-stripe`, until ADR 0045 renamed it. The rename is breaking and the CLI does not migrate it: the registry has no `billing` module any more, so `saasaloy update` cannot reach it. A project with `billing` installed moves across by hand. Nothing in its database is lost, because the old tables survive the removal and drizzle-kit renames them in place.

What changed, old name first:

| Kind | Before | After |
|---|---|---|
| Modules | `billing`, `billing-console`, `billing-stripe` | `subscription`, `subscription-console`, `subscription-stripe` |
| Workspace | `packages/billing` (`@repo/billing`) | `packages/subscription` (`@repo/subscription`) |
| Tables | `billing_subscriptions`, `billing_events` (or `billing_subscription`, `billing_event` before ADR 0038) | `subscriptions`, `subscription_events` |
| Column | `users.billing_customer_id` | `users.subscription_customer_id` |
| Env keys | `BILLING_PROVIDER`, `BILLING_LOCKOUT_DAYS`, `BILLING_APP_URL` | `SUBSCRIPTION_PROVIDER`, `SUBSCRIPTION_APP_URL`. The lockout key is now `config.subscription.lockoutDays` (#162) |
| Config section | `config.billing` | `config.subscription` |
| Code | `BillingError`, `defineBilling`, `createBilling` | `SubscriptionError`, `defineSubscription`, `createSubscription` |
| Routes | `/billing/*` in `apps/api`, `/billing` in `apps/admin` | `/subscription/*`, `/subscription` |

The Stripe webhook path, `/auth/stripe/webhook`, does not change, so the endpoint registered in the Stripe dashboard stays.

1. Commit or stash your work, so `git diff` can show every edit you made to the old files.
2. Copy aside any file you edited under `packages/billing/src/` (`plans.ts`, `subject.ts`, `config.ts` are the usual ones). The removal deletes them.
3. If the project still has the `entitlements` module, run `saasaloy remove entitlements --yes` first.
4. Run `saasaloy remove billing-stripe --yes` (or `billing-console`), then `saasaloy remove billing --yes`. Remove each provider before the core.
5. Run `saasaloy add subscription subscription-console`, and add `subscription-stripe` too if the project used Stripe.
6. Copy your edits from step 2 into the same files under `packages/subscription/src/`, and rename any `Billing*` name they use.
7. In `packages/env/.env`, rename each `BILLING_*` key to its `SUBSCRIPTION_*` name. If `BILLING_APP_URL` ended in `/billing`, end the new value in `/subscription`. Then run `pnpm env:setup`.
8. In `packages/config/src/project.ts`, rename a `billing:` override to `subscription:`.
9. Search your own code for the old names: `rg -n -i billing apps packages --glob '!**/node_modules/**'`. Change each `@repo/billing` import, `BillingError`, and `/billing` URL to the new name.
10. Run `pnpm install`, then `pnpm typecheck`. It must pass.
11. Run `pnpm db:generate`. drizzle-kit asks, for each new table and for the new `users` column, whether it is created or renamed. Pick the rename from the old name each time: `billing_subscriptions` → `subscriptions`, `billing_events` → `subscription_events`, `billing_customer_id` → `subscription_customer_id`. On a project from before ADR 0038, the old table names are singular.
12. Read the generated SQL before you apply it. It must rename the two tables, their indexes (`billing_subscriptions_*` → `subscriptions_*`) and the column, and it must contain no `DROP TABLE`, `CREATE TABLE` or `DROP COLUMN` for anything that holds data. If it does, delete that migration file and run `pnpm db:generate` again.
13. Apply the migration with the command from the installed driver's skill.
14. Sign in to the admin app and open `/subscription`. It must show the subscriptions the project had before.

**Rollback.** Before step 13 nothing in the database has changed: `git checkout` the project and you are back on `billing`. After step 13, apply the reverse renames by hand (`ALTER TABLE subscriptions RENAME TO billing_subscriptions`, and the same for the events table, its indexes and the column), then restore the project from git.

## Write a third provider

One file in `src/providers/`, exporting a factory that returns a `SubscriptionProvider`. Six steps:

1. **Implement the seven methods.** Read the vendor's secret off `env` inside that file and nowhere else.
2. **Map every failure onto `SubscriptionError`.** Keep the vendor's code in `providerCode` and set `retryable` honestly; a wrong `true` charges someone twice.
3. **Map the vendor's events onto the five normalized types** and enqueue `subscription.event`. Drop anything that maps to none.
4. **Map the vendor's statuses onto the seven normalized ones**, and keep the raw value in `metadata`.
5. **Read price ids from `providerIds.<your-name>`** in `plans.ts`. Never hard-code one.
6. **Register it.** A `subscription.providers` row adds your factory call to `packages/subscription/src/providers.generated.ts`, which the `providers` array in `packages/subscription/src/index.ts` spreads, and a `package-json-dependency` patch puts the vendor SDK in `packages/subscription/package.json` — never in another workspace (ADR 0020).

A provider whose vendor ships a Better Auth plugin also exports a plugin factory and registers it into the `plugins` arrays of both `auth` and `adminAuth` with two more rows, one in the `auth.plugins` table and one in `adminAuth.plugins`, the way `subscription-stripe` does. A provider file that reaches the plugin's endpoints casts the `auth` it is handed, which is whichever instance `authFor(c)` picked. If a new provider would need a second runtime file or a scaffold of its own, the contract is wrong. Fix the contract.

Run `.agents/skills/create-provider/` in its `subscription` mode rather than writing the descriptor by hand.

## Next

Run `saasaloy-admin` to read the subscription state on the staff screens.
