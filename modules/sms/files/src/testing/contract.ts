import {
  liveEnv,
  openWorker,
  requestText,
  stubVendor,
} from "@repo/workers-testing";
import type {
  VendorAnswer,
  VendorReply,
  WorkerModule,
  WorkerRunner,
} from "@repo/workers-testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { defineSms } from "../define";
import { SmsError } from "../provider";
import type {
  ResolvedSmsMessage,
  SmsEnv,
  SmsErrorCode,
  SmsMessage,
  SmsProvider,
  SmsResult,
} from "../provider";

// The cases every `sms` provider passes, written once. Call it from a test file beside your
// provider, such as `src/providers/mine.contract.test.ts`:
//
// ```ts
// import { smsContract } from "../testing/contract";
// import { mine } from "./mine";
//
// smsContract("mine", () => mine(), {
//   env: () => ({ MINE_API_KEY: "test" }),
//   http: {
//     accepted: { body: { id: "msg_1" } },
//     worker: {
//       make: (exports: { mine: typeof mine }) => exports.mine(),
//       module: new URL("mine.ts", import.meta.url),
//     },
//   },
// });
// ```
//
// Each case drives the provider through `defineSms`, so it sees what a route sees. Assert
// only what `provider.ts` promises here: a fact about one vendor (its field names, its status
// words) belongs in that provider's own test.
//
// A provider that calls its vendor over HTTP passes `http`. The suite then answers every
// request with a recorded reply, and sends once from the real Workers runtime, whose `fetch`
// refuses options that Node accepts.
//
// This file ships only while the project's testing mode is on. Import it from test files.

/** One recorded vendor failure, and what the provider must turn it into. */
export interface SmsVendorFailure {
  /** What happened, for the test name, such as "429 over the rate limit". */
  name: string;
  /** What the vendor gives back, copied from a real failure: the status and the body. */
  answer: VendorAnswer;
  code: SmsErrorCode;
  retryable: boolean;
  /** Omit when the failure carries no code of the vendor's own. */
  providerCode?: string;
}

export interface SmsHttp {
  /** The vendor's reply to a message it accepted for `CONTRACT_NUMBERS`. */
  accepted: VendorReply;
  /** The provider's file and how to build it, for the send in the Workers runtime. */
  worker: WorkerModule<SmsProvider>;
}

export interface SmsContractOptions {
  /** The env the provider reads: its secrets. The suite sets `SMS_PROVIDER`. */
  env?: () => SmsEnv;
  http?: SmsHttp;
  failures?: SmsVendorFailure[];
  /** Two numbers the provider takes, in E.164 form. Default `CONTRACT_NUMBERS`. */
  to?: [string, string];
  /**
   * The env keys that reach the real vendor. The live case runs only when each of them, and
   * `CONTRACT_SMS_FROM` and `CONTRACT_SMS_TO`, is set in the shell that runs the tests. It
   * sends, and pays for, one real message.
   */
  liveKeys?: string[];
}

/** The recipients of every case. */
export const CONTRACT_NUMBERS: [string, string] = [
  "+8801712345678",
  "+8801812345678",
];

/** A host no vendor uses, so a request to it is a followed redirect. */
const ELSEWHERE = "https://elsewhere.example.test/";

/** Register the shared cases for one provider. */
export function smsContract(
  name: string,
  makeProvider: () => SmsProvider,
  options: SmsContractOptions = {}
): void {
  const { http } = options;
  const to = options.to ?? CONTRACT_NUMBERS;
  const message: SmsMessage = { body: "Order 7 has shipped", from: "ACME", to };
  const envOf = () => options.env?.() ?? {};

  /** Send through the core, with the vendor answering `answer` when it is on HTTP. */
  async function send(
    sent: SmsMessage = message,
    env: SmsEnv = envOf(),
    answer: VendorAnswer | undefined = http?.accepted
  ) {
    const stub = stubVendor(
      answer ?? new Error("this provider called fetch, so pass `http`")
    );
    try {
      const result = await connect(makeProvider(), env).send(sent);
      return { requests: stub.requests, result };
    } catch (error) {
      return { error, requests: stub.requests };
    } finally {
      stub.restore();
    }
  }

  describe(`${name}: the sms provider contract`, () => {
    it("declares a name", () => {
      expect(makeProvider().name).toMatch(/^\S+$/);
    });

    it("returns the id of the message it sent", async () => {
      const { error, result } = await send();
      expect(error).toBeUndefined();
      expect(result?.messageId).toMatch(/\S/);
    });

    it("accepts an idempotency key it may ignore", async () => {
      const { error, result } = await send({
        ...message,
        idempotencyKey: "order-7-shipped",
      });
      expect(error).toBeUndefined();
      expect(result?.messageId).toMatch(/\S/);
    });

    describe.runIf(options.env !== undefined)("without its env", () => {
      it("refuses the send and does not call it retryable", async () => {
        const { error, requests } = await send(message, {});
        expect(error).toBeInstanceOf(SmsError);
        expect(error).toMatchObject({
          code: "provider_error",
          retryable: false,
        });
        // The provider's own refusal says what is missing. The core's wrapper does not.
        expect((error as SmsError).cause).toBeUndefined();
        expect(requests).toStrictEqual([]);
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
            const { error } = await send(message, envOf(), answer);
            expect(error).toBeInstanceOf(SmsError);
            expect(error).toMatchObject({ code, retryable });
            expect((error as SmsError).providerCode).toBe(providerCode);
          }
        );
      });
    }

    const live = liveEnv(
      ...(options.liveKeys ?? []),
      "CONTRACT_SMS_FROM",
      "CONTRACT_SMS_TO"
    );
    describe.runIf(options.liveKeys !== undefined && live !== undefined)(
      "the real vendor",
      () => {
        it("sends one message", async () => {
          const { CONTRACT_SMS_FROM = "", CONTRACT_SMS_TO = "" } = live ?? {};
          const sent = await connect(makeProvider(), {
            ...envOf(),
            ...live,
          }).send({
            ...message,
            from: CONTRACT_SMS_FROM,
            to: CONTRACT_SMS_TO,
          });
          expect(sent.messageId).toMatch(/\S/);
        }, 60_000);
      }
    );
  });

  function describeHttp({ accepted, worker }: SmsHttp): void {
    it("hands the vendor each number and the whole text", async () => {
      const { requests } = await send();
      const sent = requestText(requests);
      for (const number of to) {
        // The end of it, because a local gateway takes a number with no country code.
        expect(sent).toContain(number.slice(-9));
      }
      expect(sent).toContain("Order 7 has shipped");
    });

    // The vendor may have sent and billed the message before the connection broke, and with
    // no key from the caller a second call is a second message.
    it("does not call a send that got no answer retryable", async () => {
      const cause = new TypeError("fetch failed");
      const { error } = await send(message, envOf(), cause);
      expect(error).toBeInstanceOf(SmsError);
      expect(error).toMatchObject({ code: "provider_error", retryable: false });
      expect((error as SmsError).cause).toBe(cause);
      // The core wraps a raw throw too, and then the message says nothing.
      expect((error as SmsError).message).not.toMatch(/: send failed$/);
    });

    it("does not report a send it cannot read the id of", async () => {
      const { error } = await send(message, envOf(), { body: {} });
      expect(error).toBeInstanceOf(SmsError);
      expect(error).toMatchObject({ code: "provider_error", retryable: false });
    });

    it.runIf(makeProvider().status !== undefined)(
      "answers unknown when a delivery check fails",
      async () => {
        for (const answer of [
          new TypeError("fetch failed"),
          { body: "<html>Bad Gateway</html>", status: 502 },
          { body: {} },
        ]) {
          const stub = stubVendor(answer);
          try {
            const provider = makeProvider();
            // The provider itself, because the core hides a throw.
            const report = await provider.status?.(
              { ...envOf(), SMS_PROVIDER: provider.name },
              "msg_1"
            );
            expect(report).toMatchObject({
              reason: expect.any(String) as string,
              status: "unknown",
            });
          } finally {
            stub.restore();
          }
        }
      }
    );

    describe("in the Workers runtime", () => {
      let runner: WorkerRunner<
        { env: SmsEnv; message: ResolvedSmsMessage },
        SmsResult
      >;
      const input = () => ({
        env: { ...envOf(), SMS_PROVIDER: makeProvider().name },
        message: { ...message, estimatedSegments: 1, to },
      });

      beforeAll(async () => {
        runner = await openWorker(worker, (provider, sent) =>
          provider.send(sent.env, sent.message)
        );
      }, 60_000);

      afterAll(async () => {
        await runner?.close();
      });

      it("sends", async () => {
        const { error, requests, value } = await runner.call(input(), accepted);
        expect(error).toBeUndefined();
        expect(value?.messageId).toMatch(/\S/);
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
          name: "SmsError",
          retryable: false,
        });
      });
    });
  }
}

function connect(provider: SmsProvider, env: SmsEnv = {}) {
  return defineSms({ providers: [provider] }).create({
    ...env,
    SMS_PROVIDER: provider.name,
  });
}
