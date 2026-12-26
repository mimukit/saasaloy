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
import { definePush } from "../define";
import { PushError } from "../provider";
import type {
  PushEnv,
  PushErrorCode,
  PushMessage,
  PushProvider,
  PushReceipt,
  PushTicket,
  ResolvedPushMessage,
} from "../provider";

// The cases every `push` provider passes, written once. Call it from a test file beside your
// provider, such as `src/providers/mine.contract.test.ts`:
//
// ```ts
// import { pushContract } from "../testing/contract";
// import { mine } from "./mine";
//
// pushContract("mine", () => mine(), {
//   env: () => ({ MINE_API_KEY: "test" }),
//   needsEnv: true,
//   http: {
//     accepted: { body: { ids: ["1", "2"] } },
//     worker: {
//       make: (exports: { mine: typeof mine }) => exports.mine(),
//       module: new URL("mine.ts", import.meta.url),
//     },
//   },
// });
// ```
//
// Each case drives the provider through `definePush`, so it sees what the queue job sees.
// Assert only what `provider.ts` promises here: a fact about one vendor (its field names, its
// limits) belongs in that provider's own test.
//
// A provider that calls its vendor over HTTP passes `http`. The suite then answers every
// request with a recorded reply, and calls the vendor from the real Workers runtime, whose
// `fetch` refuses options that Node accepts.
//
// This file ships only while the project's testing mode is on. Import it from test files.

/** One recorded refusal of the whole request, and the `PushError` it must become. */
export interface PushVendorFailure {
  /** What happened, for the test name, such as "429 over the rate limit". */
  name: string;
  /** What the vendor gives back, copied from a real failure: the status and the body. */
  answer: VendorAnswer;
  code: PushErrorCode;
  retryable: boolean;
  /** Omit when the failure carries no code of the vendor's own. */
  providerCode?: string;
}

/** One recorded refusal of the second phone only, and the ticket it must become. */
export interface PushRefusedPhone {
  /** For the test name, such as "a dead phone". */
  name: string;
  /** The vendor's reply to a send that took the first phone and refused the second. */
  answer: VendorReply;
  code: PushErrorCode;
  providerCode?: string;
}

/** The vendor's reply to one receipt check, and the ids it is about. */
export interface PushReceiptReply {
  answer: VendorReply;
  /** Handed to the phone's platform. */
  delivered: string;
  /** Refused, because the phone takes no more pushes. */
  dead: string;
  /** An id the reply says nothing about. */
  missing: string;
}

export interface PushHttp {
  /** The vendor's reply to a push it accepted for both phones. */
  accepted: VendorReply;
  /** Needed when the provider has `receipts()`. */
  receipts?: PushReceiptReply;
  /** The provider's file and how to build it, for the calls in the Workers runtime. */
  worker: WorkerModule<PushProvider>;
}

export interface PushContractOptions {
  /** The env the provider reads: its secrets. The suite sets `PUSH_PROVIDER`. */
  env?: () => PushEnv;
  /** The provider cannot send without `env`. */
  needsEnv?: boolean;
  http?: PushHttp;
  failures?: PushVendorFailure[];
  refused?: PushRefusedPhone[];
  /** Two device tokens in the vendor's format. */
  to?: [string, string];
  /**
   * The env keys that reach the real vendor. The live case runs only when each of them, and
   * `CONTRACT_PUSH_TOKEN`, is set in the shell that runs the tests. It shows one real push on
   * the phone that token names.
   */
  liveKeys?: string[];
}

/** The device tokens of every case. */
export const CONTRACT_TOKENS: [string, string] = [
  "contract-phone-1",
  "contract-phone-2",
];

/** A host no vendor uses, so a request to it is a followed redirect. */
const ELSEWHERE = "https://elsewhere.example.test/";

/** Register the shared cases for one provider. */
export function pushContract(
  name: string,
  makeProvider: () => PushProvider,
  options: PushContractOptions = {}
): void {
  const { http } = options;
  const to = options.to ?? CONTRACT_TOKENS;
  const message: PushMessage = {
    body: "It arrives on Tuesday",
    data: { url: "/orders/7" },
    id: "contract-push-7",
    title: "Order 7 has shipped",
    to,
  };
  const envOf = () => options.env?.() ?? {};

  /** Send through the core, with the vendor answering `answer` when it is on HTTP. */
  async function send(
    sent: PushMessage = message,
    env: PushEnv = envOf(),
    answer: VendorAnswer | undefined = http?.accepted
  ) {
    const stub = stubVendor(
      answer ?? new Error("this provider called fetch, so pass `http`")
    );
    try {
      const tickets = await connect(makeProvider(), env).send(sent);
      return { requests: stub.requests, tickets };
    } catch (error) {
      return { error, requests: stub.requests };
    } finally {
      stub.restore();
    }
  }

  describe(`${name}: the push provider contract`, () => {
    it("declares a name", () => {
      expect(makeProvider().name).toMatch(/^\S+$/);
    });

    it("answers with one accepted ticket for each phone", async () => {
      const { error, tickets } = await send();
      expect(error).toBeUndefined();
      expect(tickets?.map(({ token }) => token).toSorted()).toStrictEqual(
        [...to].toSorted()
      );
      expect(tickets?.every(({ accepted }) => accepted)).toBe(true);
    });

    it("sends a push that is only a title", async () => {
      const { error, tickets } = await send({
        id: message.id,
        title: message.title,
        to,
      });
      expect(error).toBeUndefined();
      expect(tickets).toHaveLength(2);
    });

    describe.runIf(options.needsEnv === true)("without its env", () => {
      it("refuses the send and does not call it retryable", async () => {
        const { error, requests } = await send(message, {});
        expect(error).toBeInstanceOf(PushError);
        expect(error).toMatchObject({ retryable: false });
        // The provider's own refusal says what is missing. The core's wrapper does not.
        expect((error as PushError).cause).toBeUndefined();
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
            expect(error).toBeInstanceOf(PushError);
            expect(error).toMatchObject({ code, retryable });
            expect((error as PushError).providerCode).toBe(providerCode);
          }
        );
      });
    }

    if (options.refused !== undefined) {
      describe("a refused phone", () => {
        // The core deletes the row of an `unregistered` phone, so the ticket must name the
        // right one.
        it.each(options.refused ?? [])(
          "reports $name as $code, and keeps the other",
          async ({ answer, code, providerCode }) => {
            const { error, tickets } = await send(message, envOf(), answer);
            expect(error).toBeUndefined();
            const byToken = new Map(tickets?.map((item) => [item.token, item]));
            expect(byToken.get(to[0])).toMatchObject({ accepted: true });
            expect(byToken.get(to[1])).toMatchObject({
              accepted: false,
              failure: {
                code,
                ...(providerCode === undefined ? {} : { providerCode }),
              },
            });
          }
        );
      });
    }

    const live = liveEnv(...(options.liveKeys ?? []), "CONTRACT_PUSH_TOKEN");
    describe.runIf(options.liveKeys !== undefined && live !== undefined)(
      "the real vendor",
      () => {
        it("sends one push", async () => {
          const { CONTRACT_PUSH_TOKEN = "" } = live ?? {};
          const tickets = await connect(makeProvider(), {
            ...envOf(),
            ...live,
          }).send({ ...message, to: [CONTRACT_PUSH_TOKEN] });
          expect(tickets).toMatchObject([{ accepted: true }]);
        }, 60_000);
      }
    );
  });

  function describeHttp({ accepted, receipts, worker }: PushHttp): void {
    it("hands the vendor each phone, the text and the data", async () => {
      const { requests } = await send();
      const sent = requestText(requests);
      for (const part of [
        ...to,
        "Order 7 has shipped",
        "It arrives on Tuesday",
        "/orders/7",
      ]) {
        expect(sent).toContain(part);
      }
    });

    it("turns a request that got no answer into a provider_error", async () => {
      const cause = new TypeError("fetch failed");
      const { error } = await send(message, envOf(), cause);
      expect(error).toBeInstanceOf(PushError);
      expect(error).toMatchObject({ code: "provider_error" });
      expect((error as PushError).cause).toBe(cause);
      // The core wraps a raw throw too, and then the message says nothing.
      expect((error as PushError).message).not.toMatch(/: send failed$/);
    });

    // The vendor may have taken the push before the connection broke. Only its id lets the
    // phone replace the first one, so without it a retry shows the push twice.
    it("calls a lost request retryable only when it carried the push's id", async () => {
      const { error, requests } = await send(
        message,
        envOf(),
        new TypeError("fetch failed")
      );
      expect(error).toBeInstanceOf(PushError);
      expect(
        !(error as PushError).retryable ||
          requestText(requests).includes(message.id)
      ).toBe(true);
    });

    it("does not report a push it cannot read the answer of", async () => {
      const { error } = await send(message, envOf(), { body: {} });
      expect(error).toBeInstanceOf(PushError);
      expect(error).toMatchObject({ code: "provider_error", retryable: false });
    });

    // Errors go to the log, and a token is enough to push to the phone.
    it("keeps the tokens and the text out of its errors", async () => {
      const { error } = await send(message, envOf(), {
        body: {
          error: `bad: ${to[0]} ${message.title}`,
          errors: [{ message: `bad: ${to[0]} ${message.title}` }],
          message: `bad: ${to[0]} ${message.title}`,
        },
        status: 400,
      });
      expect(error).toBeInstanceOf(PushError);
      const { message: text, providerCode } = error as PushError;
      for (const secret of [...to, "Order 7", "Tuesday"]) {
        expect(`${text} ${providerCode ?? ""}`).not.toContain(secret);
      }
    });

    describe.runIf(makeProvider().receipts !== undefined)("receipts", () => {
      // `unregistered` deletes a phone. An id with no answer yet is asked about again, so it
      // must not read as delivered.
      it("tells a delivered push, a dead phone and a missing answer apart", async () => {
        expect(receipts, "pass `http.receipts`").toBeDefined();
        const { answer, dead, delivered, missing } =
          receipts as PushReceiptReply;
        const stub = stubVendor(answer);
        try {
          const found = await connect(makeProvider(), envOf()).receipts([
            delivered,
            dead,
            missing,
          ]);
          const byId = new Map(found.map((item) => [item.receiptId, item]));
          expect([...byId.keys()].toSorted()).toStrictEqual(
            [dead, delivered].toSorted()
          );
          expect(byId.get(delivered)?.failure).toBeUndefined();
          expect(byId.get(dead)?.failure?.code).toBe("unregistered");
        } finally {
          stub.restore();
        }
      });

      it("throws when the check gets no answer", async () => {
        const stub = stubVendor(new TypeError("fetch failed"));
        try {
          await expect(
            connect(makeProvider(), envOf()).receipts(["r1"])
          ).rejects.toMatchObject({
            code: "provider_error",
            message: expect.not.stringMatching(
              /: receipt check failed$/
            ) as string,
            name: "PushError",
          });
        } finally {
          stub.restore();
        }
      });
    });

    describe("in the Workers runtime", () => {
      let runner: WorkerRunner<
        { env: PushEnv; message?: ResolvedPushMessage; receiptIds?: string[] },
        PushTicket[] | PushReceipt[] | undefined
      >;
      const env = () => ({ ...envOf(), PUSH_PROVIDER: makeProvider().name });
      const input = () => ({
        env: env(),
        message: { ...message, data: { url: "/orders/7" }, ttlSeconds: 60 },
      });

      beforeAll(async () => {
        runner = await openWorker(worker, async (provider, call) =>
          call.message
            ? await provider.send(call.env, call.message)
            : await provider.receipts?.(call.env, call.receiptIds ?? [])
        );
      }, 60_000);

      afterAll(async () => {
        await runner?.close();
      });

      it("sends", async () => {
        const { error, requests, value } = await runner.call(input(), accepted);
        expect(error).toBeUndefined();
        expect(value).toHaveLength(2);
        expect(requests.length).toBeGreaterThan(0);
      });

      it.runIf(receipts !== undefined)("reads receipts", async () => {
        const { answer, dead, delivered } = receipts as PushReceiptReply;
        const { error, value } = await runner.call(
          { env: env(), receiptIds: [delivered, dead] },
          answer
        );
        expect(error).toBeUndefined();
        expect(value).toHaveLength(2);
      });

      // A followed redirect replays the credential and the device tokens at whatever host the
      // reply names.
      it("refuses a redirect and calls no other host", async () => {
        const { error, requests } = await runner.call(input(), {
          headers: { location: ELSEWHERE },
          status: 307,
        });
        expect(requests.map(({ url }) => url)).not.toContain(ELSEWHERE);
        expect(error).toMatchObject({
          code: "provider_error",
          name: "PushError",
          retryable: false,
        });
      });
    });
  }
}

function connect(provider: PushProvider, env: PushEnv = {}) {
  return definePush({ providers: [provider] }).create({
    ...env,
    PUSH_PROVIDER: provider.name,
  });
}
