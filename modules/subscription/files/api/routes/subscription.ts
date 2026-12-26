import {
  SUBSCRIPTION_EVENT_JOB,
  SubscriptionError,
  assertPlanChange,
  assertSubject,
  createSubscription,
  currentSubscription,
  defaultPlan,
  findPlan,
  plans,
  readRenewal,
  resolveSubject,
  startRenewal,
  submitRenewal,
} from "@repo/subscription";
import type {
  BillableSubject,
  SubscriptionEvent,
  HostContext,
  Plan,
  PlanInterval,
  RenewalPayments,
  SubjectUser,
} from "@repo/subscription";
import { authFor, withAuthScope } from "@repo/auth/server";
import type { AuthDbBindings } from "@repo/auth/server";
import { config } from "@repo/config";
import { withDb } from "@repo/db/client";
import type { Db } from "@repo/db/client";
import { createQueue } from "@repo/queue";
import { Hono } from "hono";
import type { Context } from "hono";

import {
  createSubscriptionStore,
  withSubscriptionStore,
} from "../subscription-store";
import { declare } from "../contract";
import { paymentsForRenewal } from "../lib/subscription-payments";

// The nine subscription endpoints, mounted at `/subscription` by this module's `api.routes`
// row. Paths here are relative to that mount, so `post("/checkout")` serves
// `POST /subscription/checkout`.
//
// Route module contract: ONE chained expression under a NAMED export matching the file.
// Split it into separate `subscriptionRoute.post(...)` statements and the exported type forgets
// the route, which empties it out of `AppType`. The name has to be an `export const`: the
// generated `routes.generated.ts` imports it by name, as
// `import { subscriptionRoute } from "./routes/subscription"`.
//
// Every handler goes through `guard` below, and none of them names a payment provider.
// `createSubscription(c.env)` picks one from `SUBSCRIPTION_PROVIDER`; which key that provider reads
// is exactly what this file must not learn, which is why `env` goes in whole.
//
// Nothing here writes `subscriptions`. The projection is written from the event
// path only (ADR 0034): a provider's webhook, or `subscription-console`'s `CheckoutResult.event`,
// enqueues `subscription.event` and the consumer applies it. That keeps one writer, one dedupe
// rule, and one code path to test.

/**
 * The bindings a subscription route needs: the driver's, plus the vars `subscription` and `queue`
 * declare. Open like `Bindings` in `apps/api/src/index.ts`, so `c.env` stays assignable to
 * `SubscriptionEnv` and `QueueEnv`.
 */
export interface SubscriptionBindings extends AuthDbBindings {
  [key: string]: unknown;
  SUBSCRIPTION_PROVIDER?: string;
  SUBSCRIPTION_APP_URL?: string;
  QUEUE_PROVIDER?: string;
}

interface SubscriptionVariables {
  user: SubjectUser;
}

type SubscriptionContext = Context<{
  Bindings: SubscriptionBindings;
  Variables: SubscriptionVariables;
}>;

/** Every status a `SubscriptionError` renders as. Never 200; see `statusFor`. */
type SubscriptionErrorStatus = 400 | 402 | 404 | 409 | 429 | 502;

/** What `guard` hands a handler: everything it would otherwise re-derive. */
interface Scope {
  /** The vendor-blind client for this request's `SUBSCRIPTION_PROVIDER`. */
  client: ReturnType<typeof createSubscription>;
  /** The `{ headers, auth }` pair every contract method takes. */
  host: HostContext;
  /** Who the bill is addressed to. `subject.ts` decides; this file never looks inside. */
  subject: BillableSubject;
  /** This request's database client, for the payment half of a renewal. */
  db: Db;
  /** The projection port, already in scope for anything the request enqueues inline. */
  store: ReturnType<typeof createSubscriptionStore>;
}

export const subscriptionRoute = new Hono<{
  Bindings: SubscriptionBindings;
  Variables: SubscriptionVariables;
}>()
  // Start a purchase. Refuses a second live subscription rather than letting a subject
  // stack two: one live subscription per subject is the settled rule, and add-ons are a
  // later issue.
  .post(
    "/checkout",
    declare({
      name: "subscription_checkout",
      description: "Start a checkout for a plan.",
      agent: {
        callable: false,
        reason: "Billing moves money and stays with a person in the app.",
      },
    }),
    (c) =>
      guard(c, async ({ client, host, store, subject }) => {
        const body = await readJson(c);
        const planId = requireString(body, "planId");
        const interval = requireInterval(body);
        const successUrl = requireUrl(c, body, "successUrl");
        const cancelUrl = requireUrl(c, body, "cancelUrl");

        // Throws `not_found` naming the registered ids, so a typo in the plan picker is a
        // 404 with the answer in it rather than an empty price id reaching the vendor.
        requireSellable(client, findPlan(plans, planId), interval);

        const live = await currentSubscription(store, subject);
        if (live) {
          throw new SubscriptionError(
            "invalid_request",
            `Already subscribed to "${live.plan}". Change or cancel it through the subscription portal (POST /subscription/portal) — a second live subscription is not supported.`
          );
        }

        // A locked subscriber is not live here, and still has a row with rules of its own.
        if (client.renewsByPayment) {
          await assertPlanChange(
            store,
            subject,
            planId,
            config.subscription.renewalWindowDays
          );
        }

        const result = await client.createCheckout(host, {
          cancelUrl,
          interval,
          planId,
          subject,
          successUrl,
        });

        await enqueue(c, result.event);

        return c.json({ url: result.url }, 200);
      })
  )

  // Hand the subject to the vendor's own portal. Payment methods, receipts and dunning
  // pages are the vendor's job and nothing this project should re-implement.
  .post(
    "/portal",
    declare({
      name: "subscription_portal",
      description: "Open the billing portal.",
      agent: {
        callable: false,
        reason: "Billing moves money and stays with a person in the app.",
      },
    }),
    (c) =>
      guard(c, async ({ client, host, subject }) => {
        const body = await readJson(c);
        const returnUrl = requireUrl(c, body, "returnUrl");

        const { url } = await client.createPortal(host, { returnUrl, subject });

        return c.json({ url }, 200);
      })
  )

  // The live subscription and the plan it entitles, or the default plan and `null`. This
  // is the one read the admin page opens with.
  .get(
    "/subscription",
    declare({
      name: "subscription_read",
      description: "Read the caller's subscription.",
      agent: {
        callable: false,
        reason: "Billing moves money and stays with a person in the app.",
      },
    }),
    (c) =>
      guard(c, async ({ db, store, subject }) => {
        const live = await currentSubscription(store, subject);
        const plan = live ? findPlan(plans, live.plan) : defaultPlan(plans);
        // Read from the latest row, not the live one: a subscriber the lockout sweep has
        // locked is the one who most needs to see what they owe.
        const renewal = await readRenewal(
          store,
          subject,
          config.subscription.renewalWindowDays
        );

        return c.json(
          {
            plan: {
              features: plan.features,
              id: plan.id,
              limits: plan.limits,
              name: plan.name,
            },
            // The whole plan table rides along, so the admin page's picker needs no second
            // request and no copy of `plans.ts` in the browser bundle. Price ids stay out:
            // they are the provider's business and belong nowhere near a client.
            plans: plans.map((candidate) => ({
              id: candidate.id,
              intervals: [
                ...new Set(
                  [
                    ...Object.values(candidate.providerIds),
                    candidate.price,
                  ].flatMap((byInterval) => Object.keys(byInterval))
                ),
              ],
              isDefault: candidate.isDefault,
              name: candidate.name,
              renewal: candidate.renewal,
              trialDays: candidate.trialDays ?? null,
            })),
            // Null unless the subscription renews by payment. `methods` is empty when
            // `payment` is not installed or offers nothing a renewal can use.
            renewal: renewal && {
              ...renewal,
              methods: paymentsForRenewal()?.client(c.env, db).methods() ?? [],
            },
            subscription: live
              ? {
                  cancelAtPeriodEnd: live.cancelAtPeriodEnd ?? false,
                  plan: live.plan,
                  status: live.status,
                  trialEnd: live.trialEnd ?? null,
                }
              : null,
          },
          200
        );
      })
  )

  // Pay for the next period of a plan with `renewal: "payment"`. The body names the payment
  // method and nothing else: the subscription comes from the session's own subject, and the
  // price from `plans.ts`. Calling it again hands back the payment already open.
  .post(
    "/renew",
    declare({
      name: "subscription_renew",
      description: "Start a payment for the next subscription period.",
      agent: {
        callable: false,
        reason: "Billing moves money and stays with a person in the app.",
      },
    }),
    (c) =>
      guard(c, async ({ db, store, subject }) => {
        const user = c.get("user");
        assertSubject(user, subject, "manage");
        const body = await readJson(c);
        const { next, renewalId } = await startRenewal(
          store,
          requirePayments(c, db),
          {
            method: requireString(body, "method"),
            returnUrl: requireUrl(c, body, "returnUrl"),
            subject,
            userId: user.id,
            windowDays: config.subscription.renewalWindowDays,
          }
        );
        return c.json({ next, renewalId }, 200);
      })
  )

  // Send the transaction id of a manual renewal payment to staff for review.
  .post(
    "/renew/submit",
    declare({
      name: "subscription_renew_submit",
      description: "Submit the transaction id of a renewal payment.",
      agent: {
        callable: false,
        reason: "Billing moves money and stays with a person in the app.",
      },
    }),
    (c) =>
      guard(c, async ({ db, store, subject }) => {
        assertSubject(c.get("user"), subject, "manage");
        const body = await readJson(c);
        const { amount, senderAccount, transactionId } = body;
        await submitRenewal(store, requirePayments(c, db), {
          renewalId: requireString(body, "renewalId"),
          subject,
          submission: {
            ...(typeof amount === "number" ? { amount } : {}),
            ...(typeof senderAccount === "string" ? { senderAccount } : {}),
            ...(typeof transactionId === "string" ? { transactionId } : {}),
          },
        });
        return c.json({ submitted: true }, 200);
      })
  )

  // Cancel at period end. The row stays live until the vendor says otherwise, which is why
  // nothing here writes the table: the `subscription.changed` event does.
  .post(
    "/cancel",
    declare({
      name: "subscription_cancel",
      description: "Cancel the subscription at the period end.",
      agent: {
        callable: false,
        reason: "Billing moves money and stays with a person in the app.",
      },
    }),
    (c) =>
      guard(c, async ({ client, host, store, subject }) => {
        // Read first, so a provider with no webhook of its own can mint an event against the
        // row that is actually there rather than against a guess. `stripeSubscription` ignores it.
        const current = await currentSubscription(store, subject);
        const result = await client.cancel(host, {
          subject,
          ...(current === undefined ? {} : { current }),
        });
        await enqueue(c, result?.event);

        return c.json({ url: result?.url ?? null }, 200);
      })
  )

  // Undo a pending cancellation.
  .post(
    "/restore",
    declare({
      name: "subscription_restore",
      description: "Undo a pending cancel.",
      agent: {
        callable: false,
        reason: "Billing moves money and stays with a person in the app.",
      },
    }),
    (c) =>
      guard(c, async ({ client, host, store, subject }) => {
        const current = await currentSubscription(store, subject);
        const result = await client.restore(host, {
          subject,
          ...(current === undefined ? {} : { current }),
        });
        await enqueue(c, result?.event);

        return c.json({ url: result?.url ?? null }, 200);
      })
  )

  // Move a live subscription to another plan. A vendor may answer with a hosted page
  // rather than applying it directly, so the response carries a url either way.
  .post(
    "/change-plan",
    declare({
      name: "subscription_change_plan",
      description: "Move the subscription to another plan.",
      agent: {
        callable: false,
        reason: "Billing moves money and stays with a person in the app.",
      },
    }),
    (c) =>
      guard(c, async ({ client, host, store, subject }) => {
        const body = await readJson(c);
        const planId = requireString(body, "planId");
        const interval = requireInterval(body);
        const successUrl = requireUrl(c, body, "successUrl");
        const cancelUrl = requireUrl(c, body, "cancelUrl");

        requireSellable(client, findPlan(plans, planId), interval);

        // The live row travels with the change for the same reason `cancel` and `restore`
        // carry it: a provider gets no database, and a local one has to keep what the change
        // does not touch — the trial above all.
        const current = await currentSubscription(store, subject);

        await assertPlanChange(
          store,
          subject,
          planId,
          config.subscription.renewalWindowDays
        );

        const result = await client.changePlan(host, {
          cancelUrl,
          interval,
          planId,
          subject,
          successUrl,
          ...(current === undefined ? {} : { current }),
        });

        await enqueue(c, result.event);

        return c.json({ url: result.url }, 200);
      })
  )

  // Invoices come from the vendor, not from a table here. The projection holds the
  // subscription state and nothing else, so there is no second copy to fall out of step.
  .get(
    "/invoices",
    declare({
      name: "subscription_invoices_list",
      description: "List the caller's invoices.",
      agent: {
        callable: false,
        reason: "Billing moves money and stays with a person in the app.",
      },
    }),
    (c) =>
      guard(c, async ({ client, host, store, subject }) => {
        // The vendor keys invoices by customer, and the row is where the customer id lives.
        const current = await currentSubscription(store, subject);
        const invoices = await client.listInvoices(host, {
          subject,
          ...(current === undefined ? {} : { current }),
        });

        return c.json({ invoices }, 200);
      })
  );

/**
 * The five lines every handler would otherwise repeat: the session, the subject, the
 * request-scoped store, the provider client and the `HostContext`.
 *
 * `withAuthScope` is the outer wrapper for the same reason `apps/api/src/routes/admin-users.ts`
 * uses it: each auth instance is a module-scope singleton whose database client is not,
 * and a provider calls `authFor(c).api.*` inside its own file. `withDb` then opens this request's client for the
 * projection port, and `withSubscriptionStore` puts that port where a job handler can reach it —
 * which is what makes `queue-memory`'s inline dispatch work end to end with no network.
 *
 * A `SubscriptionError` is turned into the api's `{ error: { code, message } }` envelope here
 * rather than left to `onError`, because a thrown `SubscriptionError` is not an `HTTPException`
 * and would otherwise render as a bare 500 with a vendor-shaped message inside it.
 *
 * Generic in what the handler returns, and deliberately not annotated `Promise<Response>`.
 * `hc<AppType>` reads each route's response type off the chain, and widening it to
 * `Response` here would erase every body shape — the admin app would see `{}` from
 * `res.json()` on all nine routes. The union it infers instead is the honest one: the
 * handler's own answer, plus the 401 and the `SubscriptionError` envelope below.
 */
function guard<T>(c: SubscriptionContext, body: (scope: Scope) => Promise<T>) {
  return withAuthScope(c, async () => {
    // Throws 401 through the api's `onError` when nobody is signed in, so everything below
    // only ever runs for a session. Called through the instance `authFor(c)` picks rather
    // than `requireSession`, to stay inside the scope already open instead of opening a
    // second client for it. `authFor(c)` reads the session `x-auth-audience` names, so the
    // subscription screen in the admin app bills the admin who is signed in there.
    const instance = authFor(c);
    const session = await instance.api.getSession({
      headers: c.req.raw.headers,
    });
    if (!session?.user) {
      return c.json(
        { error: { code: "unauthorized", message: "sign in first" } },
        401
      );
    }

    // `resolveSubject` reads the principal off the request, so put it there first. It is
    // the single file `teams` replaces to bill an organization instead, and nothing below
    // learns which of the two it got.
    c.set("user", session.user as SubjectUser);
    const subject = resolveSubject(c);

    return withDb(c, (db) => {
      const store = createSubscriptionStore(db);
      return withSubscriptionStore(store, async () => {
        try {
          return await body({
            client: createSubscription(c.env),
            db,
            host: { auth: instance, headers: c.req.raw.headers },
            store,
            subject,
          });
        } catch (error) {
          if (error instanceof SubscriptionError) {
            return c.json(
              { error: { code: error.code, message: error.message } },
              statusFor(error)
            );
          }
          throw error;
        }
      });
    });
  });
}

/** The payment half of a renewal, or a refusal that names the missing module. */
function requirePayments(c: SubscriptionContext, db: Db): RenewalPayments {
  const payments = paymentsForRenewal();
  if (!payments) {
    throw new SubscriptionError(
      "invalid_request",
      "Renewing by payment needs the payment capability. Run `saasaloy add payment` and a payment provider."
    );
  }
  return payments.client(c.env, db);
}

/**
 * Refuse a plan the selected provider cannot sell correctly. A plan that renews by payment
 * needs a provider that never bills on its own, and a price for the interval the subscriber
 * would owe.
 */
function requireSellable(
  client: Scope["client"],
  plan: Plan,
  interval: PlanInterval
): void {
  if (plan.renewal !== "payment") {
    return;
  }
  if (!client.renewsByPayment) {
    throw new SubscriptionError(
      "invalid_request",
      `Plan "${plan.id}" renews by payment, and the subscription provider "${client.provider}" charges on its own.`
    );
  }
  if (!plan.price[interval]) {
    throw new SubscriptionError(
      "invalid_request",
      `Plan "${plan.id}" has no ${interval} price.`
    );
  }
}

/**
 * Hand a provider-minted event to the queue.
 *
 * Only a provider with no webhook of its own sets `CheckoutResult.event` — that is
 * `subscription-console`, which is how the local provider runs the whole flow with no network.
 * A real provider leaves it undefined and lets its verified webhook deliver the state, so
 * this call is a no-op on the Stripe path.
 */
function enqueue(c: SubscriptionContext, event: SubscriptionEvent | undefined) {
  if (!event) {
    return Promise.resolve();
  }
  return createQueue(c.env).enqueue(SUBSCRIPTION_EVENT_JOB, event);
}

// Both halves are the caller's mistake, so both answer 400. `null`, `[1,2]` and `"x"` are
// all valid JSON and all pass `c.req.json()`, so the shape check has to come after the
// parse — without it `requireString` reads a key off `null` and the route 500s on a body
// the client got wrong.
async function readJson(
  c: SubscriptionContext
): Promise<Record<string, unknown>> {
  const body: unknown = await c.req.json().catch(() => {
    throw new SubscriptionError(
      "invalid_request",
      "The request body is not JSON."
    );
  });

  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new SubscriptionError(
      "invalid_request",
      "The request body has to be a JSON object."
    );
  }

  return body as Record<string, unknown>;
}

function requireString(body: Record<string, unknown>, key: string): string {
  const value = body[key];
  if (typeof value !== "string" || value.length === 0) {
    throw new SubscriptionError(
      "invalid_request",
      `"${key}" is required and has to be a non-empty string.`
    );
  }
  return value;
}

/**
 * A redirect target the vendor will send a browser to, checked against this project's own
 * origin.
 *
 * Every one of these five values leaves the Worker and comes back as a browser redirect
 * from the payment provider. A non-empty string is not enough: a caller who passes their
 * own origin gets a genuine provider url that lands the visitor somewhere else, which is
 * the open-redirect shape (CWE-601). The origin comes from `SUBSCRIPTION_APP_URL`, the same var
 * the subscription emails link to, so one setting decides where subscription may send a reader.
 */
function requireUrl(
  c: SubscriptionContext,
  body: Record<string, unknown>,
  key: string
): string {
  const value = requireString(body, key);
  const allowed = new URL(subscriptionAppUrl(c)).origin;

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new SubscriptionError(
      "invalid_request",
      `"${key}" has to be an absolute URL.`
    );
  }

  if (url.origin !== allowed) {
    throw new SubscriptionError(
      "invalid_request",
      `"${key}" has to be on ${allowed}, the origin SUBSCRIPTION_APP_URL names.`
    );
  }

  return url.toString();
}

/**
 * The project's subscription page. Same default as `apps/api/src/subscription-store.ts`.
 * `||`, because a Worker reads a blank `SUBSCRIPTION_APP_URL=` line as an empty string.
 */
function subscriptionAppUrl(c: SubscriptionContext): string {
  return c.env.SUBSCRIPTION_APP_URL || "http://localhost:3001/subscription";
}

function requireInterval(body: Record<string, unknown>): PlanInterval {
  const value = body.interval;
  if (value !== "monthly" && value !== "yearly") {
    throw new SubscriptionError(
      "invalid_request",
      '"interval" is required and has to be "monthly" or "yearly".'
    );
  }
  return value;
}

/**
 * One normalized code, one status. The map is here rather than in the core because it is
 * an HTTP decision, and `packages/subscription` is used by jobs that answer no request.
 *
 * `card_declined` is 402 for the same reason `requireFeature` will be in Phase 4: Payment
 * Required is the one status that says what to do about it.
 *
 * The return type is a literal union rather than `number` or `ContentfulStatusCode`, and
 * that is load-bearing. `hc` keys a response type by status code, so a widened status would
 * put 200 in the error branch and leave the admin app unable to narrow `res.status !== 200`
 * down to the success body.
 */
function statusFor(error: SubscriptionError): SubscriptionErrorStatus {
  switch (error.code) {
    case "not_found": {
      return 404;
    }
    case "card_declined": {
      return 402;
    }
    case "conflict": {
      return 409;
    }
    case "rate_limited": {
      return 429;
    }
    case "provider_error": {
      return 502;
    }
    default: {
      return 400;
    }
  }
}
