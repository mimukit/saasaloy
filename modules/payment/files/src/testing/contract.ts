import { liveEnv, openWorker, stubVendor } from "@repo/workers-testing";
import type {
  VendorAnswer,
  VendorScript,
  WorkerModule,
  WorkerRunner,
} from "@repo/workers-testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PaymentError } from "../provider";
import type {
  CallbackResult,
  CreateResult,
  Payment,
  PaymentEnv,
  PaymentErrorCode,
  PaymentProvider,
  SubmitInput,
} from "../provider";

// The cases every `payment` provider passes, written once. Call it from a test file beside
// your provider, such as `src/providers/mine.contract.test.ts`:
//
// ```ts
// import { paymentContract } from "../testing/contract";
// import { mine } from "./mine";
//
// paymentContract("mine", () => mine(), {
//   env: () => ({ MINE_SECRET: "test" }),
//   http: {
//     accepted: { body: { checkoutUrl: "https://pay.example.com/1" } },
//     worker: {
//       make: (exports: { mine: typeof mine }) => exports.mine(),
//       module: new URL("mine.ts", import.meta.url),
//     },
//   },
// });
// ```
//
// The cases call the provider itself, not `definePayment`: the core needs a store, and its
// own tests cover the status machine. Assert only what `provider.ts` promises here: a fact
// about one vendor (its field names, its codes) belongs in that provider's own test.
//
// A provider that calls its vendor over HTTP passes `http`. The suite then answers every
// request with a recorded reply, and creates one payment from the real Workers runtime, whose
// `fetch` refuses options that Node accepts.
//
// This file ships only while the project's testing mode is on. Import it from test files.

/** One recorded vendor failure of `create`, and what the provider must turn it into. */
export interface PaymentVendorFailure {
  /** What happened, for the test name, such as "a wrong store password". */
  name: string;
  /** What the vendor gives back, copied from a real failure: the status and the body. */
  answer: VendorAnswer;
  code: PaymentErrorCode;
  retryable: boolean;
  /** Omit when the failure carries no code of the vendor's own. */
  providerCode?: string;
}

/** What a payer types for one manual method, and the same thing typed another way. */
export interface PaymentSubmission {
  method: string;
  input: SubmitInput;
  /** The same transaction with other case or spaces. It must normalize to one id. */
  again: SubmitInput;
}

export interface PaymentHttp {
  /** What the vendor answers while it opens a payment, one answer or one for each request. */
  accepted: VendorScript;
  /** The provider's file and how to build it, for the call in the Workers runtime. */
  worker: WorkerModule<PaymentProvider>;
}

export interface PaymentContractOptions {
  /** The env the provider reads: its credentials. */
  env?: () => PaymentEnv;
  /** The currency of the test payment. Default `BDT`. */
  currency?: string;
  http?: PaymentHttp;
  /** Failures of `create`. */
  failures?: PaymentVendorFailure[];
  /** For a provider with `submit`: one entry for each method it takes. */
  submissions?: PaymentSubmission[];
  /** The paths `handleCallback` serves, such as `ipn`. */
  callbackPaths?: string[];
  /**
   * The env keys that reach the vendor's **sandbox**. The live case runs only when each one
   * is set in the shell that runs the tests. It opens one payment and pays nothing.
   */
  liveKeys?: string[];
}

const API = "http://localhost:4000";

/** A host no vendor uses, so a request to it is a followed redirect. */
const ELSEWHERE = "https://elsewhere.example.test/";

/** Register the shared cases for one provider. */
export function paymentContract(
  name: string,
  makeProvider: () => PaymentProvider,
  options: PaymentContractOptions = {}
): void {
  const { http } = options;
  const declared = makeProvider();
  const envOf = (): PaymentEnv => ({
    BETTER_AUTH_URL: API,
    ...options.env?.(),
    PAYMENT_PROVIDER: declared.name,
  });
  const available = declared
    .methods(envOf())
    .filter((method) => method.available)
    .map(({ id }) => id);

  const row = (method = available[0] ?? "card"): Payment =>
    newPayment(declared.name, method, options.currency ?? "BDT");

  /** Call the provider, with the vendor answering `script` when it is on HTTP. */
  async function withVendor<Output>(
    call: () => Promise<Output> | undefined,
    script: VendorScript | undefined = http?.accepted
  ) {
    const stub = stubVendor(
      script ?? new Error("this provider called fetch, so pass `http`")
    );
    try {
      return { requests: stub.requests, value: await call() };
    } catch (error) {
      return { error, requests: stub.requests };
    } finally {
      stub.restore();
    }
  }

  const create = (
    payment: Payment,
    env: PaymentEnv = envOf(),
    script?: VendorScript
  ) =>
    withVendor(
      () =>
        makeProvider().create(env, {
          callbackUrl: (path = "") =>
            `${API}/payment/callback/${declared.name}/${path}`,
          payment,
        }),
      script
    );

  describe(`${name}: the payment provider contract`, () => {
    it("declares a name", () => {
      expect(declared.name).toMatch(/^[^\s,]+$/);
    });

    it("lists each method once, with a label, and can take one of them", () => {
      const methods = makeProvider().methods(envOf());
      const ids = methods.map(({ id }) => id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const { id, label } of methods) {
        expect(id).toMatch(/\S/);
        expect(label).toMatch(/\S/);
      }
      expect(available).not.toStrictEqual([]);
    });

    // The core asks for the methods to build a page, before anybody has set a key.
    it("lists its methods with no env, and does not throw", () => {
      expect(makeProvider().methods({})).toHaveLength(
        declared.methods(envOf()).length
      );
    });

    describe.runIf(options.env !== undefined)("without its env", () => {
      it("offers no method and refuses a payment", async () => {
        const bare = { PAYMENT_PROVIDER: declared.name };
        expect(
          makeProvider()
            .methods(bare)
            .filter((method) => method.available)
        ).toStrictEqual([]);
        const { error, requests } = await create(row(), bare);
        expect(error).toBeInstanceOf(PaymentError);
        expect(error).toMatchObject({ retryable: false });
        expect(requests).toStrictEqual([]);
      });
    });

    describe("create", () => {
      it.each(available)("answers a next step for %s", async (method) => {
        const { error, value } = await create(row(method));
        expect(error).toBeUndefined();
        expect.assert(value, "create answered nothing");
        checkNext(value);
        // The core stores it as JSON.
        const kept = value.providerData ?? {};
        const stored = JSON.stringify(kept);
        expect(JSON.parse(stored)).toStrictEqual(kept);
      });
    });

    describe.runIf(declared.submit !== undefined)("submit", () => {
      it.each(options.submissions ?? [])(
        "gives one id for one $method transaction, however it is typed",
        async ({ again, input, method }) => {
          const submit = (typed: SubmitInput) =>
            makeProvider().submit?.(envOf(), row(method), typed);
          const first = await submit(input);
          const second = await submit(again);
          expect(first?.transactionId).toMatch(/\S/);
          expect(first?.transactionIdNormalized).toMatch(/\S/);
          expect(second?.transactionIdNormalized).toBe(
            first?.transactionIdNormalized
          );
        }
      );

      it("refuses a submission with no transaction id", async () => {
        const { error } = await withVendor(async () =>
          makeProvider().submit?.(envOf(), row(), {})
        );
        expect(error).toBeInstanceOf(PaymentError);
        expect(error).toMatchObject({
          code: "invalid_request",
          retryable: false,
        });
      });
    });

    describe.runIf(declared.handleCallback !== undefined)(
      "handleCallback",
      () => {
        const receive = (path: string, body: string) =>
          withVendor<CallbackResult>(
            () =>
              makeProvider().handleCallback?.(
                envOf(),
                new Request(
                  `${API}/payment/callback/${declared.name}/${path}?status=success`,
                  {
                    body,
                    headers: {
                      "content-type": "application/x-www-form-urlencoded",
                    },
                    method: "POST",
                  }
                ),
                path,
                { payment: () => Promise.resolve(undefined) }
              ),
            { status: 500 }
          );

        // Ignored or refused, as the provider likes: one that checks a signature first refuses.
        it("moves no payment on a path it does not serve", async () => {
          expectNoVerdict(await receive("no/such/path", "status=VALID"));
        });

        // Nothing on the request is evidence. Here the store holds no such payment and the
        // vendor confirms nothing, so a verdict can only come from the request.
        it.each(options.callbackPaths ?? [])(
          "reports no verdict from a forged request to %s",
          async (path) => {
            expectNoVerdict(
              await receive(
                path,
                "status=VALID&tran_id=forged&val_id=forged&paymentId=forged&action=pay"
              )
            );
          }
        );
      }
    );

    describe.runIf(http === undefined)("refund", () => {
      it("records a refund and says so", async () => {
        const { error, value } = await withVendor(() =>
          makeProvider().refund(envOf(), row(), { amount: 100 })
        );
        expect(error).toBeUndefined();
        expect([null, undefined, expect.any(String)]).toContainEqual(
          value?.providerRefundId
        );
        expect(value).toBeTypeOf("object");
      });
    });

    if (http !== undefined) {
      describeHttp(http);
    }

    if (options.failures !== undefined) {
      describe("vendor failures", () => {
        it.each(options.failures ?? [])(
          "maps $name to $code",
          async ({ answer, code, providerCode, retryable }) => {
            const { error } = await create(row(), envOf(), answer);
            expect(error).toBeInstanceOf(PaymentError);
            expect(error).toMatchObject({ code, retryable });
            expect((error as PaymentError).providerCode).toBe(providerCode);
          }
        );
      });
    }

    const live = liveEnv(...(options.liveKeys ?? []));
    describe.runIf(options.liveKeys !== undefined && live !== undefined)(
      "the vendor's sandbox",
      () => {
        it("opens one payment", async () => {
          const payment = row();
          checkNext(
            await makeProvider().create(
              { ...envOf(), ...live },
              {
                callbackUrl: (path = "") =>
                  `${API}/payment/callback/${declared.name}/${path}`,
                payment,
              }
            )
          );
        }, 60_000);
      }
    );
  });

  function describeHttp({ accepted, worker }: PaymentHttp): void {
    it("turns a request that got no answer into a provider_error", async () => {
      const cause = new TypeError("fetch failed");
      const { error } = await create(row(), envOf(), cause);
      expect(error).toBeInstanceOf(PaymentError);
      expect(error).toMatchObject({ code: "provider_error" });
      expect((error as PaymentError).cause).toBe(cause);
    });

    describe("in the Workers runtime", () => {
      let runner: WorkerRunner<
        { env: PaymentEnv; payment: Payment; url: string },
        CreateResult
      >;
      const input = () => ({
        env: envOf(),
        payment: row(),
        url: `${API}/payment/callback/${declared.name}/`,
      });

      beforeAll(async () => {
        runner = await openWorker(worker, (provider, sent) =>
          provider.create(sent.env, {
            callbackUrl: (path = "") => sent.url + path,
            payment: sent.payment,
          })
        );
      }, 60_000);

      afterAll(async () => {
        await runner?.close();
      });

      it("creates a payment", async () => {
        const { error, requests, value } = await runner.call(input(), accepted);
        expect(error).toBeUndefined();
        expect.assert(value, "create answered nothing");
        checkNext(value);
        expect(requests.length).toBeGreaterThan(0);
      });

      // A followed redirect replays the credential at whatever host the reply names.
      it("refuses a redirect and calls no other host", async () => {
        const { error, requests } = await runner.call(input(), {
          headers: { location: ELSEWHERE },
          status: 307,
        });
        expect(requests.map(({ url }) => url)).not.toContain(ELSEWHERE);
        expect(error).toMatchObject({
          code: "provider_error",
          name: "PaymentError",
          retryable: false,
        });
      });
    });
  }
}

/** Check that a callback reported nothing, or was refused in the capability's own words. */
function expectNoVerdict(answer: {
  error?: unknown;
  value?: CallbackResult;
}): void {
  if (answer.error === undefined) {
    expect(answer.value).toBeDefined();
    expect(answer.value).not.toHaveProperty("outcome");
  } else {
    expect(answer.error).toBeInstanceOf(PaymentError);
  }
}

/** Check that a payer can act on what `create` answered, and the core can record it. */
function checkNext(next: CreateResult): void {
  expect(["client", "instructions", "redirect", "settled"]).toContain(
    next.kind
  );
  checkOutcome(next);
  if (next.kind === "redirect") {
    expect(new URL(next.url).protocol).toMatch(/^https?:$/);
  }
  if (next.kind === "client") {
    expect(next.token).toMatch(/\S/);
  }
  if (next.kind === "instructions") {
    const { account, fields, note } = next.instructions;
    const ids = fields.map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
    // With no account, the note is all a payer has to go on.
    expect(account?.number ?? note).toMatch(/\S/);
  }
}

/**
 * Check a verdict `create` answered. The core refuses the same wrong forms and closes the
 * payment as `failed`, by which time the provider may hold the money.
 */
function checkOutcome({ kind, outcome }: CreateResult): void {
  if (kind === "settled") {
    // Nothing else would ever move the payment out of `pending`.
    expect(outcome, "`settled` needs an `outcome`").toBeDefined();
  }
  // Left out, a `successful` payment settles on its own amount.
  if (outcome?.settledAmount !== undefined) {
    expect(outcome.settledAmount).toSatisfy(
      Number.isSafeInteger,
      "`settledAmount` is a whole number of minor units"
    );
    expect(outcome.settledAmount).toBeGreaterThanOrEqual(
      outcome.status === "successful" ? 1 : 0
    );
  }
}

function newPayment(
  provider: string,
  method: string,
  currency: string
): Payment {
  const now = new Date();
  return {
    amount: 49_900,
    claimedAmount: null,
    createdAt: now,
    currency,
    id: "pay_contract_1",
    method,
    provider,
    providerData: null,
    referenceId: "order_7",
    referenceType: "order",
    refundedAmount: 0,
    returnUrl: null,
    senderAccount: null,
    settledAmount: null,
    settledAt: null,
    status: "pending",
    submittedAt: null,
    transactionId: null,
    transactionIdNormalized: null,
    updatedAt: now,
    userId: "user_1",
  };
}
