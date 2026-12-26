import { createKv } from "@repo/kv";
import type { KvClient } from "@repo/kv";
import { PaymentError } from "../provider";
import type {
  CallbackContext,
  CallbackResult,
  CreateResult,
  Payment,
  PaymentEnv,
  PaymentMethod,
  PaymentOutcome,
  PaymentProvider,
  ProviderCreateInput,
  RefundInput,
  RefundResult,
} from "../provider";
import { paymentProviderEnv } from "../provider-env";

// bKash Tokenized Checkout V2 (non-beta), without agreement, as a `payment` provider. Hold a
// token, create a payment, send the browser to `bkashURL`, execute the payment when the payer
// comes back. Reached with `fetch` and JSON: no SDK, no npm dependency. `packages/payment`
// gains one workspace dependency, `@repo/kv`, and no vendor one (ADR 0057, ADR 0020).
//
// THE TOKEN IS THE HARD PART, AND IT IS WHY THIS FILE OWNS A JOB. An `id_token` lives 3600
// seconds, and bKash's specification says of the token calls "Do not call this API more than
// two times within an hour. If you exceed this limit, the API will return an error, and you
// will be blocked for one hour". So the token is minted by ONE caller on a schedule the
// deployment controls: `bkashTokenJob` runs every 15 minutes and acts only inside 20 minutes
// of expiry, which is one call every 45 minutes in the steady state, never two inside one
// hour, with spare ticks to recover a failed one. Request code reads the stored record and
// calls bKash for a token only on the cold-start path in `currentToken`. `cacheAside` is not
// used: it has no stampede protection, and `kv-cloudflare` carries a 60-second TTL floor plus
// a 60-second propagation window, so an on-demand refresh is exactly the miss storm the limit
// punishes.
//
// THE BUDGET IS DEPLOYMENT-WIDE. Two environments sharing one app key share the two calls an
// hour and block each other. Nothing in this file can enforce that; the module's skill says
// so.
//
// NOTHING ON THE WIRE IS EVIDENCE. The browser return carries `paymentID`, `status` and a
// `signature` whose algorithm bKash does not publish, and the webhook carries an SNS-shaped
// body. Neither is believed. Both are read for one identifier, and every fact this file
// reports comes off an `execute` or `query/payment` answer it fetched itself from a host it
// names.

/** The value `PAYMENT_PROVIDER` lists to select this provider. */
const PROVIDER_NAME = "bkash";

/** The one method this provider offers. */
const METHOD = "bkash";

/** The two published hosts, without a trailing slash. */
const SANDBOX_URL = "https://tokenized.sandbox.bka.sh/v2";
const LIVE_URL = "https://tokenized.pay.bka.sh/v2";

const GRANT_PATH = "/tokenized-checkout/auth/grant-token";
const REFRESH_PATH = "/tokenized-checkout/auth/refresh-token";
const CREATE_PATH = "/tokenized-checkout/payment/create";
const EXECUTE_PATH = "/tokenized-checkout/payment/execute";
const QUERY_PATH = "/tokenized-checkout/query/payment";
const REFUND_PATH = "/tokenized-checkout/refund/payment/transaction";
const REFUND_STATUS_PATH = "/tokenized-checkout/refund/payment/status";

/** The four credentials, checked together before any call. */
const CREDENTIALS = [
  "BKASH_APP_KEY",
  "BKASH_APP_SECRET",
  "BKASH_USERNAME",
  "BKASH_PASSWORD",
] as const;

/** bKash settles taka and nothing else. */
const CURRENCY = "BDT";

/** The one transaction status that means money moved. */
const COMPLETED = "Completed";

const INTENT = "sale";

/** bKash's specification: "a default timeout of 30 seconds for all bKash API calls". */
const TIMEOUT_MS = 30_000;

/** bKash refuses these characters in its free-text fields. */
const REFUSED_CHARACTERS = /[<>&]/g;

/** Every free-text field is capped at 255 characters. */
const MAX_FIELD = 255;

/** bKash takes a refund only within 60 days of the transaction. */
const REFUND_WINDOW_MS = 60 * 24 * 60 * 60 * 1000;

/** The callback paths this provider answers. `return/<payment id>` and `webhook`. */
const RETURN = "return/";
const WEBHOOK = "webhook";

/** How often the token job ticks, and how close to expiry it acts. */
const BKASH_TOKEN_CRON = "*/15 * * * *";
const REFRESH_WINDOW_MS = 20 * 60 * 1000;

/**
 * How long a cold-start grant marker lives. Above `kv-cloudflare`'s 60-second TTL floor, and
 * long enough to cover its propagation window plus the grant call itself.
 */
const GRANT_MARKER_TTL_SECONDS = 300;

/** Seconds of headroom before a stored token is treated as unusable by request code. */
const TOKEN_SKEW_SECONDS = 60;

/** The job's name, the schedule's name, and the store keys, all spelled once. */
export const BKASH_TOKEN_JOB = "payment.bkash.token";
export const BKASH_TOKEN_SCHEDULE = "payment.bkash.token.quarter-hour";
const KV_NAMESPACE = "payment";
const TOKEN_KEY = ["bkash", "token"];
const GRANT_MARKER_KEY = ["bkash", "token", "granting"];

/** What is held in `kv` between requests. */
interface TokenRecord {
  idToken: string;
  refreshToken: string;
  /** Unix milliseconds. */
  expiresAt: number;
  /** Unix milliseconds, for an operator reading the record during a block. */
  refreshedAt: number;
}

/** A token answer, in the fields this file reads. */
interface TokenResponse {
  id_token?: string;
  refresh_token?: string;
  expires_in?: number | string;
}

/** A create answer. The field table spells the URL `bKashURL`; the sample spells it `bkashURL`. */
interface CreateResponse {
  paymentId?: string;
  bkashURL?: string;
  bKashURL?: string;
  signature?: string;
}

/**
 * An `execute` or `query/payment` answer, in the fields this file judges on. `execute` names
 * the invoice `merchantInvoiceNumber`, `query/payment` names it `merchantInvoice`.
 */
interface PaymentResponse {
  paymentId?: string;
  trxId?: string;
  transactionStatus?: string;
  amount?: string;
  currency?: string;
  merchantInvoiceNumber?: string;
  merchantInvoice?: string;
  payerAccount?: string;
  paymentExecuteTime?: string;
}

interface RefundResponse {
  refundTrxId?: string;
  refundTransactionStatus?: string;
}

interface RefundStatusResponse {
  refundTransactions?: {
    refundTrxId?: string;
    refundTransactionStatus?: string;
    refundAmount?: string;
    completedTime?: string;
  }[];
}

/**
 * One bKash answer. The `ok: false` branch carries bKash's code and its `errorMessageEn`
 * verbatim, which the specification says to show the customer unchanged.
 */
type Answer<Body> =
  { ok: true; body: Body } | { ok: false; code: string; message: string };

/** What one token-job tick did, for the caller's log and for the tests. */
export type TokenAction =
  /** No credentials here. The provider is installed but not configured. */
  | "skipped"
  /** The stored token is good for more than 20 minutes. */
  | "none"
  | "refreshed"
  | "granted";

/**
 * The job shape `packages/queue`'s `jobs` table holds, declared structurally so
 * `packages/payment` imports nothing from `@repo/queue`. `packages/queue` imports this file,
 * not the other way round.
 */
export interface BkashJob {
  readonly name: string;
  readonly durable: boolean;
  parse(payload: unknown): Promise<unknown>;
  run(payload: unknown, ctx: unknown): Promise<void>;
}

/** The schedule shape `packages/queue`'s `schedules` table holds. */
export interface BkashSchedule {
  name: string;
  cron: string;
  job: string;
  payload: unknown;
}

/**
 * How this provider reaches its KV store. The default is `createKv(env)`. The seam exists so
 * the token paths can be driven against a stub store, because a token schedule is not
 * something to test by sleeping through it.
 */
export interface BkashDeps {
  store?: (env: PaymentEnv) => KvClient;
}

export function bkash(deps: BkashDeps = {}): PaymentProvider {
  const open = deps.store ?? createKv;

  return {
    name: PROVIDER_NAME,

    methods(env: PaymentEnv): PaymentMethod[] {
      return [{ available: configured(env), id: METHOD, label: "bKash" }];
    },

    async create(
      env: PaymentEnv,
      input: ProviderCreateInput
    ): Promise<CreateResult> {
      assertConfigured(env);
      const { payment } = input;
      if (payment.currency !== CURRENCY) {
        throw new PaymentError(
          "invalid_request",
          `bkash takes ${CURRENCY} only; payment "${payment.id}" is in ${payment.currency}.`,
          { providerCode: "unsupported_currency" }
        );
      }

      const token = await currentToken(env, open(env));
      const answer = await call<CreateResponse>(
        env,
        CREATE_PATH,
        {
          amount: major(payment.amount),
          // The saasaloy id rides in the path, because bKash appends only its own
          // `paymentID`, `status` and `signature` to the query.
          callbackURL: input.callbackUrl(
            `${RETURN}${encodeURIComponent(payment.id)}`
          ),
          currency: CURRENCY,
          intent: INTENT,
          // bKash echoes this on `execute` and `query/payment`, which is what lets a webhook
          // find the row from bKash's own answer rather than from the POST.
          merchantInvoiceNumber: field(payment.id),
          payerReference: field(payment.userId ?? payment.referenceId),
        },
        "create",
        authHeaders(env, token)
      );
      if (!answer.ok) {
        throw failure(answer, "bkash refused to create a payment");
      }

      const page = (answer.body.bkashURL ?? answer.body.bKashURL)?.trim();
      const paymentId = answer.body.paymentId?.trim();
      if (!page || !paymentId) {
        throw new PaymentError(
          "provider_error",
          "bkash answered the create request with no paymentId or no bkashURL.",
          { providerCode: "incomplete", retryable: false }
        );
      }
      const signature = answer.body.signature?.trim();

      return {
        kind: "redirect",
        providerData: { paymentId, ...(signature ? { signature } : {}) },
        url: page,
      };
    },

    async refund(
      env: PaymentEnv,
      payment: Payment,
      input: RefundInput
    ): Promise<RefundResult> {
      assertConfigured(env);
      const paymentId = storedPaymentId(payment);
      const trxId = payment.transactionId?.trim();
      if (!paymentId || !trxId) {
        throw new PaymentError(
          "invalid_request",
          `Payment "${payment.id}" carries no bKash paymentId and trxId, so bkash cannot refund it.`,
          { providerCode: "no_trx_id" }
        );
      }
      const settled = new Date(payment.settledAt ?? payment.createdAt);
      if (Date.now() - settled.getTime() > REFUND_WINDOW_MS) {
        throw new PaymentError(
          "invalid_request",
          `bkash refunds a payment only within 60 days, and payment "${payment.id}" settled on ${settled.toISOString().slice(0, 10)}. Refund it outside bKash.`,
          { providerCode: "refund_window" }
        );
      }

      const headers = authHeaders(env, await currentToken(env, open(env)));
      let answer: Answer<RefundResponse>;
      try {
        answer = await call<RefundResponse>(
          env,
          REFUND_PATH,
          {
            paymentId,
            reason: field(input.note?.trim() || "refund"),
            refundAmount: major(input.amount),
            sku: field(payment.referenceType),
            trxId,
          },
          "refund",
          headers
        );
      } catch (error) {
        if (!noAnswer(error)) {
          throw error;
        }
        return await reconcileRefund(env, payment, input, headers, error);
      }

      if (!answer.ok) {
        throw failure(answer, "bkash refused the refund");
      }
      const refundTrxId = answer.body.refundTrxId?.trim();
      if (
        answer.body.refundTransactionStatus?.trim() === COMPLETED &&
        refundTrxId
      ) {
        return { providerRefundId: refundTrxId };
      }
      throw new PaymentError(
        "provider_error",
        `bkash answered the refund with status ${answer.body.refundTransactionStatus ?? "(none)"}. Check the refund in the bKash merchant portal before you try again.`,
        { providerCode: "refund_incomplete", retryable: false }
      );
    },

    /**
     * `return/<id>` is the payer's browser coming back from the hosted page. `webhook` is the
     * SNS-shaped notification a merchant hands its listener URL to bKash support for. Both
     * settle through an answer this file fetched, and the core applies a verdict as a
     * conditional update out of `pending`, so whichever lands second changes nothing.
     */
    async handleCallback(
      env: PaymentEnv,
      request: Request,
      path: string,
      ctx: CallbackContext
    ): Promise<CallbackResult> {
      assertConfigured(env);
      const route = path.replaceAll(/^\/+|\/+$/g, "");

      if (route.startsWith(RETURN)) {
        const id = decodeURIComponent(route.slice(RETURN.length));
        return await handleReturn(env, request, id, ctx, open(env));
      }
      if (route === WEBHOOK) {
        return await handleWebhook(env, request, ctx, open(env));
      }
      return { kind: "ignored" };
    },
  };
}

// --- the token, and the job that holds it ------------------------------------------------

/**
 * One tick of the token job. `now` and the store are parameters, so a test can drive the
 * clock across the 20-minute boundary.
 *
 * A refresh is tried first whenever there is a refresh token, because it is the cheaper
 * call. A refused refresh falls through to a grant, which spends the second of the hour's
 * two calls and is why the job leaves three spare ticks.
 */
export async function runBkashToken(
  store: KvClient,
  env: PaymentEnv,
  now: Date
): Promise<TokenAction> {
  if (!configured(env)) {
    // Installed but not configured. Throwing here would dead-letter a message on every tick
    // of a project that is not using bKash yet.
    return "skipped";
  }

  const key = tokenKey(store);
  const record = await store.get<TokenRecord>(key);

  if (record && record.expiresAt - now.getTime() > REFRESH_WINDOW_MS) {
    return "none";
  }

  if (record?.refreshToken) {
    const refreshed = await callToken(env, REFRESH_PATH, {
      app_key: required(env, "BKASH_APP_KEY"),
      app_secret: required(env, "BKASH_APP_SECRET"),
      refresh_token: record.refreshToken,
    });
    if (refreshed.ok) {
      await store.set(key, toRecord(refreshed.body, now));
      return "refreshed";
    }
  }

  const granted = await grant(env);
  if (!granted.ok) {
    // Not retryable: a retry would spend another of the hour's two calls on the same
    // refusal. The next tick is 15 minutes away, and the message dead-letters where an
    // operator reads it.
    throw new PaymentError(
      "provider_error",
      `bkash refused to grant a token. Check the four BKASH_* credentials, and see the module skill for what a rate-limit block looks like: ${granted.message || granted.code}`,
      { providerCode: granted.code || "token_refused", retryable: false }
    );
  }

  await store.set(key, toRecord(granted.body, now));
  return "granted";
}

/**
 * The job, as the `jobs` table registers it. A handler gets no `env`, so the credentials
 * and `KV_PROVIDER` come through `paymentProviderEnv()` (ADR 0057).
 */
export const bkashTokenJob = (deps: BkashDeps = {}): BkashJob => ({
  durable: false,
  name: BKASH_TOKEN_JOB,
  parse: (payload: unknown) => Promise.resolve(payload),
  run: async () => {
    const env = paymentProviderEnv();
    const open = deps.store ?? createKv;
    await runBkashToken(open(env), env, new Date());
  },
});

/** The quarter-hour tick, as the `schedules` table registers it. */
export const bkashTokenSchedule = (): BkashSchedule => ({
  cron: BKASH_TOKEN_CRON,
  job: BKASH_TOKEN_JOB,
  name: BKASH_TOKEN_SCHEDULE,
  payload: {},
});

/**
 * The token a request should use. The steady state is one KV read. The cold-start branch is
 * the only place request code calls bKash for a token, so a fresh deploy does not refuse
 * every checkout until the first tick.
 *
 * The marker is written before the grant, so two concurrent cold starts do not both grant.
 * The second one fails `retryable`.
 */
async function currentToken(env: PaymentEnv, store: KvClient): Promise<string> {
  const key = tokenKey(store);
  const record = await store.get<TokenRecord>(key);
  if (record && record.expiresAt > Date.now() + TOKEN_SKEW_SECONDS * 1000) {
    return record.idToken;
  }

  const marker = store.key({
    namespace: KV_NAMESPACE,
    parts: GRANT_MARKER_KEY,
  });
  if (await store.get<number>(marker)) {
    throw new PaymentError(
      "provider_error",
      "bkash is minting its first token. Try again in a moment.",
      { providerCode: "token_pending", retryable: true }
    );
  }
  await store.set(marker, Date.now(), {
    ttlSeconds: GRANT_MARKER_TTL_SECONDS,
  });

  const granted = await grant(env);
  if (!granted.ok) {
    throw new PaymentError(
      "provider_error",
      `bkash has no usable token and the grant was refused. The scheduled token job retries every 15 minutes: ${granted.message || granted.code}`,
      { providerCode: granted.code || "token_refused", retryable: true }
    );
  }

  await store.set(key, toRecord(granted.body, new Date()));
  return granted.body.id_token ?? "";
}

function grant(env: PaymentEnv): Promise<Answer<TokenResponse>> {
  return callToken(env, GRANT_PATH, {
    app_key: required(env, "BKASH_APP_KEY"),
    app_secret: required(env, "BKASH_APP_SECRET"),
  });
}

/**
 * One token call. An answer without an `id_token` is a refusal even when bKash sent no code,
 * because a stored empty token would fail every request until it expired.
 */
async function callToken(
  env: PaymentEnv,
  path: string,
  body: Record<string, string>
): Promise<Answer<TokenResponse>> {
  const answer = await call<TokenResponse>(env, path, body, "token", {
    password: required(env, "BKASH_PASSWORD"),
    username: required(env, "BKASH_USERNAME"),
  });
  if (answer.ok && !answer.body.id_token) {
    return { code: "no_token", message: "no id_token", ok: false };
  }
  return answer;
}

function toRecord(answer: TokenResponse, now: Date): TokenRecord {
  // The field table types `expires_in` as a string and the sample sends a number. An
  // unreadable one falls back to the documented 3600.
  const seconds = Number(answer.expires_in);
  const life = Number.isFinite(seconds) && seconds > 0 ? seconds : 3600;
  return {
    expiresAt: now.getTime() + life * 1000,
    idToken: answer.id_token ?? "",
    refreshedAt: now.getTime(),
    refreshToken: answer.refresh_token ?? "",
  };
}

function tokenKey(store: KvClient): string {
  return store.key({ namespace: KV_NAMESPACE, parts: TOKEN_KEY });
}

// --- callbacks ---------------------------------------------------------------------------

/**
 * The browser coming back from the hosted page. `status=success` is a hint that `execute`
 * is worth calling, never a statement that money moved. A cancel or a failure is checked
 * against `query/payment` first, so a payment bKash completed is never cancelled.
 */
async function handleReturn(
  env: PaymentEnv,
  request: Request,
  id: string,
  ctx: CallbackContext,
  store: KvClient
): Promise<CallbackResult> {
  const payment = await ctx.payment(id);
  if (!payment || payment.provider !== PROVIDER_NAME) {
    throw new PaymentError(
      "callback_invalid",
      `No bkash payment with id "${id}".`
    );
  }

  const query = new URL(request.url).searchParams;
  const paymentId = query.get("paymentID")?.trim() ?? "";
  const status = query.get("status")?.trim().toLowerCase() ?? "";
  if (!paymentId || paymentId !== storedPaymentId(payment)) {
    throw new PaymentError(
      "callback_invalid",
      `The bkash return for payment "${id}" names a paymentID this payment was not created with.`
    );
  }
  // A cross-check, not evidence: the algorithm is unpublished, so an absent signature passes
  // and the outcome still comes from bKash's own answer.
  const signature = query.get("signature")?.trim();
  const expected = payment.providerData?.signature;
  if (signature && typeof expected === "string" && signature !== expected) {
    throw new PaymentError(
      "callback_invalid",
      `The bkash return for payment "${id}" carries a signature this payment was not created with.`
    );
  }

  // Already settled, e.g. by the webhook or a second return. Nothing to ask bKash.
  if (payment.status !== "pending") {
    return land(payment);
  }

  const headers = authHeaders(env, await currentToken(env, store));
  const answer =
    status === "success"
      ? await settle(env, paymentId, headers)
      : await queryPayment(env, paymentId, headers);

  let outcome = outcomeFor(payment, answer);
  if (!outcome && status === "cancel") {
    outcome = { paymentId: payment.id, status: "cancelled" };
  } else if (!outcome && status === "failure") {
    outcome = { paymentId: payment.id, status: "failed" };
  }
  return land(payment, outcome);
}

/**
 * The notification bKash posts, treated as a bare hint. One identifier is read off the body,
 * and the outcome comes from a `query/payment` call this file makes. A forged POST costs one
 * API call and grants nothing.
 */
async function handleWebhook(
  env: PaymentEnv,
  request: Request,
  ctx: CallbackContext,
  store: KvClient
): Promise<CallbackResult> {
  const body = await readJsonBody(request);
  if (!body) {
    return { kind: "ignored" };
  }
  if (body.Type === "SubscriptionConfirmation") {
    await confirmSubscription(body.SubscribeURL);
    return { kind: "ignored" };
  }

  const paymentId = notifiedPaymentId(body);
  if (!paymentId) {
    return { kind: "ignored" };
  }

  const answer = await queryPayment(
    env,
    paymentId,
    authHeaders(env, await currentToken(env, store))
  );
  // A notification naming a payment bKash does not recognise is a forgery or a stale replay.
  if (!answer.ok) {
    return { kind: "ignored" };
  }

  const payment = await ctx.payment(invoiceOf(answer.body) ?? "");
  if (
    !payment ||
    payment.provider !== PROVIDER_NAME ||
    storedPaymentId(payment) !== paymentId
  ) {
    return { kind: "ignored" };
  }

  const outcome = outcomeFor(payment, answer);
  return outcome ? { kind: "event", outcome } : { kind: "ignored" };
}

/** Where a browser return lands: the payment's return URL, or a short page of our own. */
function land(payment: Payment, outcome?: PaymentOutcome): CallbackResult {
  const status = outcome?.status ?? payment.status;
  if (payment.returnUrl) {
    return {
      kind: "redirect",
      url: payment.returnUrl,
      ...(outcome ? { outcome } : {}),
    };
  }
  return {
    kind: "response",
    response: new Response(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>bKash payment</title></head><body><p>Payment ${escape(payment.id)} is ${escape(status)}.</p></body></html>`,
      { headers: { "content-type": "text/html; charset=utf-8" }, status: 200 }
    ),
    ...(outcome ? { outcome } : {}),
  };
}

/**
 * What a payment is worth, from the strongest source that answers. `execute` first, because
 * it settles an authorized payment. Any code it does not map (`2062`, `2068` and `2117`, the
 * "already completed" answers, are the expected ones) falls through to `query/payment`. So
 * does no answer at all, which is the step bKash's own flow prescribes. Not reaching
 * `query/payment` either throws rather than settling anything.
 */
async function settle(
  env: PaymentEnv,
  paymentId: string,
  headers: Record<string, string>
): Promise<Answer<PaymentResponse>> {
  let executed: Answer<PaymentResponse>;
  try {
    executed = await call<PaymentResponse>(
      env,
      EXECUTE_PATH,
      { paymentId },
      "execute",
      headers
    );
  } catch (error) {
    if (!noAnswer(error)) {
      throw error;
    }
    return await queryPayment(env, paymentId, headers);
  }
  if (
    executed.ok ||
    executed.code === CANCELLED ||
    DECLINED_CODES.has(executed.code)
  ) {
    return executed;
  }
  return await queryPayment(env, paymentId, headers);
}

function queryPayment(
  env: PaymentEnv,
  paymentId: string,
  headers: Record<string, string>
): Promise<Answer<PaymentResponse>> {
  return call<PaymentResponse>(
    env,
    QUERY_PATH,
    { paymentId },
    "query",
    headers
  );
}

/**
 * The verdict an answer is worth for this payment, or nothing.
 *
 * A completed answer that does not describe the row is a `provider_error`, never a silent
 * accept: an underpayment quietly accepted is how an order ships at the wrong price. A
 * declined code is `failed`, a cancelled one is `cancelled`. Anything still in flight is
 * nothing, and the webhook or a later return asks again.
 */
function outcomeFor(
  payment: Payment,
  answer: Answer<PaymentResponse>
): PaymentOutcome | undefined {
  if (!answer.ok) {
    if (answer.code === CANCELLED) {
      return { paymentId: payment.id, status: "cancelled" };
    }
    if (DECLINED_CODES.has(answer.code)) {
      return {
        paymentId: payment.id,
        providerData: {
          declineCode: answer.code,
          declineMessage: answer.message || null,
        },
        status: "failed",
      };
    }
    throw failure(answer, "bkash could not report the payment");
  }

  const { body } = answer;
  if (body.transactionStatus?.trim() !== COMPLETED) {
    return undefined;
  }
  const mismatch = mismatchIn(payment, body);
  if (mismatch) {
    throw new PaymentError(
      "provider_error",
      `bkash reported a completed payment for "${payment.id}" but ${mismatch}. The payment stays pending for a person to reconcile.`,
      { providerCode: "mismatch", retryable: false }
    );
  }
  const trxId = body.trxId?.trim() ?? "";
  if (!trxId) {
    throw new PaymentError(
      "provider_error",
      "bkash reported a completed payment with no trxId.",
      { providerCode: "no_trx_id", retryable: false }
    );
  }
  return {
    paymentId: payment.id,
    providerData: {
      payerAccount: body.payerAccount ?? null,
      paymentExecuteTime: body.paymentExecuteTime ?? null,
    },
    settledAmount: minor(body.amount),
    status: "successful",
    transactionId: trxId,
    transactionIdNormalized: trxId.toUpperCase(),
  };
}

/**
 * Why a completed answer does not describe the row, or null. The amount is compared in
 * minor units, because bKash writes `499.00`, `499.0` and `499` for the same figure.
 */
function mismatchIn(payment: Payment, body: PaymentResponse): string | null {
  const invoice = invoiceOf(body);
  if (invoice !== undefined && invoice !== field(payment.id)) {
    return `it names invoice ${invoice}`;
  }
  const currency = body.currency?.trim().toUpperCase();
  if (currency !== payment.currency) {
    return `it was charged in ${currency ?? "(none)"}, not ${payment.currency}`;
  }
  const charged = minor(body.amount);
  if (charged !== payment.amount) {
    return `it was charged ${major(charged)}, not ${major(payment.amount)}`;
  }
  return null;
}

function invoiceOf(body: PaymentResponse): string | undefined {
  return (body.merchantInvoiceNumber ?? body.merchantInvoice)?.trim();
}

/**
 * A refund call that got no answer may still have moved money. `refund/payment/status` lists
 * every refund on the transaction, so the sum says which: this refund landed, nothing shows
 * yet, or something a person must look at. The list may lag behind a refund in progress, and
 * refunds made in the merchant portal break the sum, so neither of the last two is retried.
 */
async function reconcileRefund(
  env: PaymentEnv,
  payment: Payment,
  input: RefundInput,
  headers: Record<string, string>,
  original: PaymentError
): Promise<RefundResult> {
  const unknown = (cause: unknown) =>
    new PaymentError(
      "provider_error",
      `The bkash refund for payment "${payment.id}" got no answer and its outcome is unknown. Check the transaction in the bKash merchant portal before you refund again.`,
      { cause, providerCode: "refund_unknown", retryable: false }
    );

  let status: Answer<RefundStatusResponse>;
  try {
    status = await call<RefundStatusResponse>(
      env,
      REFUND_STATUS_PATH,
      {
        paymentId: storedPaymentId(payment) ?? "",
        trxId: payment.transactionId?.trim() ?? "",
      },
      "refund status",
      headers
    );
  } catch (error) {
    throw unknown(error);
  }
  if (!status.ok) {
    throw unknown(original);
  }

  const done = (status.body.refundTransactions ?? []).filter(
    (refund) => refund.refundTransactionStatus?.trim() === COMPLETED
  );
  const total = done.reduce(
    (sum, refund) => sum + minor(refund.refundAmount),
    0
  );

  if (total === payment.refundedAmount + input.amount) {
    const [newest] = done.toSorted((a, b) =>
      (b.completedTime ?? "").localeCompare(a.completedTime ?? "")
    );
    return { providerRefundId: newest?.refundTrxId?.trim() || null };
  }
  if (total === payment.refundedAmount) {
    throw new PaymentError(
      "provider_error",
      `The bkash refund for payment "${payment.id}" got no answer, and bKash lists no matching refund yet. bKash's refund list can lag behind a refund in progress: wait a minute and check the transaction in the bKash merchant portal before you refund again.`,
      { cause: original, providerCode: "refund_not_found", retryable: false }
    );
  }
  throw unknown(original);
}

// --- the bKash codes this file maps ------------------------------------------------------

/** bKash's "Transaction has already been cancelled". */
const CANCELLED = "2069";

/**
 * Codes that mean the payer's wallet refused: a wrong wallet, PIN or OTP, an expired step,
 * no balance, or an account that may not pay. Kept apart from the unknown case: a code this
 * file does not recognise is a gap in this list, not a failed payment.
 */
const DECLINED_CODES = new Set([
  "2009",
  "2010",
  "2011",
  "2013",
  "2014",
  "2015",
  "2016",
  "2017",
  "2018",
  "2019",
  "2023",
  "2037",
  "2038",
  "2043",
  "2045",
  "2057",
  "2058",
  "2059",
]);

/** Refund refusals: too much, already reversed, no such transaction, no permission. */
const REFUND_REFUSED_CODES = new Set(["2026", "2028", "2034", "2035", "2042"]);

/** The request this file built was malformed. A bug here, or a field bKash tightened. */
const INVALID_REQUEST_CODES = new Set([
  "2004",
  "2005",
  "2006",
  "2007",
  "2008",
  "2025",
  "2031",
  "2048",
  "2049",
  "2063",
  "2065",
]);

/** bKash is under maintenance. Worth another go, later. */
const RETRYABLE_CODES = new Set(["503"]);

/**
 * One bKash refusal as a `PaymentError`, the raw code kept in `providerCode` and bKash's own
 * message at the end of the text. Anything unrecognised is `provider_error` and not
 * retryable: repeating a call bKash answered with a code nobody has read is how a second
 * payment gets taken.
 */
function failure(
  refusal: { code: string; message: string },
  context: string
): PaymentError {
  const { code } = refusal;
  const message = `${context}: ${refusal.message || code || "no reason given"}`;
  if (DECLINED_CODES.has(code) || REFUND_REFUSED_CODES.has(code)) {
    return new PaymentError("declined", message, {
      providerCode: code,
      retryable: false,
    });
  }
  if (INVALID_REQUEST_CODES.has(code)) {
    return new PaymentError("invalid_request", message, {
      providerCode: code,
      retryable: false,
    });
  }
  return new PaymentError("provider_error", message, {
    providerCode: code || "no_code",
    retryable: RETRYABLE_CODES.has(code),
  });
}

/** Whether a thrown error means bKash may never have seen the request, or never answered it. */
function noAnswer(error: unknown): error is PaymentError {
  return error instanceof PaymentError && error.retryable;
}

// --- the wire ----------------------------------------------------------------------------

/**
 * One request against bKash, as JSON, with the 30-second timeout. The body is read before
 * the HTTP status is judged, because the specification does not say which status an error
 * answer comes with, and an `externalCode` on a 4xx is the only reason anyone gets.
 *
 * A refusal answers `{ ok: false }`. Not reaching bKash, a timeout, and a 5xx or 429 without
 * a code throw `provider_error` with `retryable: true`.
 */
async function call<Body>(
  env: PaymentEnv,
  path: string,
  body: Record<string, string>,
  what: string,
  headers: Record<string, string>
): Promise<Answer<Body>> {
  let response: Response;
  let payload: string;
  try {
    response = await fetch(`${hostOf(env)}${path}`, {
      body: JSON.stringify(body),
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        ...headers,
      },
      method: "POST",
      // A followed redirect replays the credentials in these headers and this body at the host
      // it names. Workers refuse `redirect: "error"`, so take the raw 3xx: it is not `ok`.
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    payload = await response.text();
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    throw new PaymentError(
      "provider_error",
      timedOut
        ? `bkash did not answer the ${what} request within ${String(TIMEOUT_MS / 1000)} seconds`
        : `bkash: the ${what} request did not complete`,
      {
        cause: error,
        providerCode: timedOut ? "timeout" : "unreachable",
        retryable: true,
      }
    );
  }

  const parsed = parseObject(payload);
  if (parsed) {
    const refusal = refusalIn(parsed);
    if (refusal) {
      return { ok: false, ...refusal };
    }
  }
  if (!response.ok) {
    const { status } = response;
    throw new PaymentError(
      "provider_error",
      `bkash answered HTTP ${String(status)} to the ${what} request`,
      {
        providerCode: `http_${String(status)}`,
        retryable: status >= 500 || status === 429,
      }
    );
  }
  if (!parsed) {
    throw new PaymentError(
      "provider_error",
      `bkash answered the ${what} request with something that is not JSON`,
      { providerCode: "unreadable", retryable: true }
    );
  }
  return { body: parsed as Body, ok: true };
}

/**
 * The code and message an answer refuses with, or null. V2 refuses with `externalCode`. A
 * `statusCode` other than `0000` is read too, so a host that answers in the older shape
 * cannot have a refusal settled as a success.
 */
function refusalIn(
  body: Record<string, unknown>
): { code: string; message: string } | null {
  const external = stringOf(body.externalCode);
  const status = stringOf(body.statusCode);
  const code = external || (status && status !== "0000" ? status : "");
  if (!code) {
    return null;
  }
  return {
    code,
    message: stringOf(body.errorMessageEn) || stringOf(body.statusMessage),
  };
}

function parseObject(payload: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(payload);
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function stringOf(value: unknown): string {
  if (typeof value === "string") {
    return value.trim();
  }
  return typeof value === "number" ? String(value) : "";
}

/** Every call but the token calls carries these two. */
function authHeaders(env: PaymentEnv, token: string): Record<string, string> {
  return {
    authorization: token,
    "x-app-key": required(env, "BKASH_APP_KEY"),
  };
}

async function readJsonBody(
  request: Request
): Promise<Record<string, string> | undefined> {
  try {
    const body: unknown = await request.json();
    return body && typeof body === "object"
      ? (body as Record<string, string>)
      : undefined;
  } catch {
    // An empty body, or not JSON. There is nothing to look up.
    return undefined;
  }
}

/** The payment id a notification names, directly or inside SNS's `Message` string. */
function notifiedPaymentId(body: Record<string, string>): string {
  const direct = idIn(body);
  if (direct) {
    return direct;
  }
  try {
    const inner: unknown = JSON.parse(body.Message ?? "");
    if (inner && typeof inner === "object") {
      return idIn(inner as Record<string, string>);
    }
  } catch {
    // Not JSON, or no `Message` at all.
  }
  return "";
}

function idIn(record: Record<string, string>): string {
  return (record.paymentId ?? record.paymentID)?.trim() ?? "";
}

/** Hosts a `SubscribeURL` may point at. Anything else is not fetched. */
const BKASH_HOSTS = /(^|\.)(bka\.sh|bkash\.com|amazonaws\.com)$/;

/**
 * The SNS handshake. The host check is the whole guard: without it a public route would
 * fetch any URL a stranger names.
 */
async function confirmSubscription(url: string | undefined): Promise<void> {
  if (!url) {
    return;
  }
  let host: string;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") {
      return;
    }
    host = parsed.hostname;
  } catch {
    return;
  }
  if (!BKASH_HOSTS.test(host)) {
    return;
  }
  try {
    await fetch(url, {
      method: "GET",
      // The host check above holds for this URL only, not for one it redirects to.
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    // bKash re-sends the confirmation.
  }
}

// --- env and small conversions ------------------------------------------------------------

/** Whether this environment has everything the provider needs, without throwing. */
function configured(env: PaymentEnv): boolean {
  return (
    text(env, "KV_PROVIDER") !== "" &&
    CREDENTIALS.every((key) => text(env, key) !== "")
  );
}

/**
 * Refuse before any work, naming the first key that is unset. Run per call rather than in
 * `bkash()`, because the factory runs at module load where no environment exists yet.
 * `KV_PROVIDER` is in the list because the token lives in `kv`: `dependsOn` puts the
 * capability on disk and cannot make anyone configure it.
 */
function assertConfigured(env: PaymentEnv): void {
  for (const key of CREDENTIALS) {
    required(env, key);
  }
  if (!text(env, "KV_PROVIDER")) {
    throw new PaymentError(
      "invalid_request",
      "bkash keeps its gateway token in the kv capability, and KV_PROVIDER is unset. Set it to an installed kv provider: `memory` for local development, `cloudflare` for a deployed Worker.",
      { providerCode: "unconfigured" }
    );
  }
}

function required(env: PaymentEnv, key: string): string {
  const value = text(env, key);
  if (!value) {
    throw new PaymentError(
      "invalid_request",
      `bkash is not configured here: ${key} is unset. Run \`saasaloy env\` then \`pnpm env:setup\` for local development, and \`wrangler secret put ${key}\` for a deployed Worker.`,
      { providerCode: "unconfigured" }
    );
  }
  return value;
}

function text(env: PaymentEnv, key: string): string {
  const value = env[key];
  return typeof value === "string" ? value.trim() : "";
}

/** Anything that is not exactly `live` selects the sandbox, so a typo cannot take real money. */
function hostOf(env: PaymentEnv): string {
  return text(env, "BKASH_MODE") === "live" ? LIVE_URL : SANDBOX_URL;
}

/**
 * The bKash payment id kept on the row. A row created through the beta API holds it as
 * `paymentID`; reading both keeps that row's return and refund working.
 */
function storedPaymentId(payment: Payment): string | undefined {
  const value =
    payment.providerData?.paymentId ?? payment.providerData?.paymentID;
  return typeof value === "string" ? value : undefined;
}

function field(value: string): string {
  return value.replaceAll(REFUSED_CHARACTERS, "").slice(0, MAX_FIELD);
}

/** `49900` → `"499.00"`. The only form bKash accepts a figure in. */
function major(amount: number): string {
  return (amount / 100).toFixed(2);
}

/** `"499.00"` → `49900`. Rounded, never truncated. */
function minor(amount: string | undefined): number {
  return Math.round(Number(amount ?? "0") * 100);
}

function escape(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
