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
import { defineEmail } from "../define";
import { EmailError } from "../provider";
import type {
  EmailEnv,
  EmailErrorCode,
  EmailMessage,
  EmailProvider,
  EmailResult,
  ResolvedEmailMessage,
} from "../provider";

// The cases every `email` provider passes, written once. Call it from a test file beside
// your provider, such as `src/providers/mine.contract.test.ts`:
//
// ```ts
// import { emailContract } from "../testing/contract";
// import { mine } from "./mine";
//
// emailContract("mine", () => mine(), {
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
// Each case drives the provider through `defineEmail`, so it sees what a route sees. Assert
// only what `provider.ts` promises here: a fact about one vendor (its field names, its limits)
// belongs in that provider's own test.
//
// A provider that calls its vendor over HTTP passes `http`. The suite then answers every
// request with a recorded reply, and sends once from the real Workers runtime, whose `fetch`
// refuses options that Node accepts.
//
// This file ships only while the project's testing mode is on. Import it from test files.

/** One vendor failure, and what the provider must turn it into. */
export interface EmailVendorFailure {
  /** What happened, for the test name, such as "429 over the daily quota". */
  name: string;
  /**
   * What the vendor gives back, copied from a real failure: the status and the body, or the
   * `Error` a binding throws.
   */
  answer: VendorAnswer;
  code: EmailErrorCode;
  retryable: boolean;
  /** Omit when the failure carries no code of the vendor's own. */
  providerCode?: string;
}

export interface EmailHttp {
  /** The vendor's reply to a send it accepted, copied from its docs. */
  accepted: VendorReply;
  /** The provider's file and how to build it, for the send in the Workers runtime. */
  worker: WorkerModule<EmailProvider>;
}

export interface EmailContractOptions {
  /** The env the provider reads: its secret, its binding. The suite sets `EMAIL_PROVIDER`. */
  env?: () => EmailEnv;
  http?: EmailHttp;
  failures?: {
    recorded: EmailVendorFailure[];
    /**
     * A provider and env for which the vendor call fails with `answer`. Leave it out for a
     * provider with `http`: the suite answers the request itself.
     */
    subject?: (answer: VendorAnswer) => {
      provider: EmailProvider;
      env?: EmailEnv;
    };
  };
  /**
   * The env keys that reach the real vendor. The live case runs only when each of them, and
   * `CONTRACT_EMAIL_FROM` and `CONTRACT_EMAIL_TO`, is set in the shell that runs the tests. It
   * sends one real email.
   */
  liveKeys?: string[];
}

const FROM = "app@example.com";
const TO = ["first@example.com", "second@example.com"];

const MESSAGE: EmailMessage = {
  from: FROM,
  html: "<p>Order shipped</p>",
  replyTo: "help@example.com",
  subject: "Your order",
  to: TO,
};

/** A host no vendor uses, so a request to it is a followed redirect. */
const ELSEWHERE = "https://elsewhere.example.test/";

/** Register the shared cases for one provider. */
export function emailContract(
  name: string,
  makeProvider: () => EmailProvider,
  options: EmailContractOptions = {}
): void {
  const { failures, http } = options;
  const envOf = () => options.env?.() ?? {};

  /** Send through the core, with the vendor answering `answer` when it is on HTTP. */
  async function send(
    message: EmailMessage = MESSAGE,
    env: EmailEnv = envOf(),
    answer: VendorAnswer | undefined = http?.accepted
  ) {
    const stub = stubVendor(
      answer ?? new Error("this provider called fetch, so pass `http`")
    );
    const provider = makeProvider();
    try {
      const result = await connect(provider, env).send(message);
      return { requests: stub.requests, result };
    } catch (error) {
      return { error, requests: stub.requests };
    } finally {
      stub.restore();
    }
  }

  describe(`${name}: the email provider contract`, () => {
    it("declares a name", () => {
      expect(makeProvider().name).toMatch(/^\S+$/);
    });

    it("returns the id of the message it sent", async () => {
      const { error, result } = await send();
      expect(error).toBeUndefined();
      expect(result?.messageId).toMatch(/\S/);
    });

    it("sends to one recipient given as a string", async () => {
      const { error, result } = await send({ ...MESSAGE, to: TO[0] as string });
      expect(error).toBeUndefined();
      expect(result?.messageId).toMatch(/\S/);
    });

    it("accepts an idempotency key it may ignore", async () => {
      const { error, result } = await send({
        ...MESSAGE,
        idempotencyKey: "order-1-shipped",
      });
      expect(error).toBeUndefined();
      expect(result?.messageId).toMatch(/\S/);
    });

    describe.runIf(options.env !== undefined)("without its env", () => {
      it("refuses the send and does not call it retryable", async () => {
        const { error, requests } = await send(MESSAGE, {});
        expect(error).toBeInstanceOf(EmailError);
        expect(error).toMatchObject({
          code: "provider_error",
          retryable: false,
        });
        // The provider's own refusal says what is missing. The core's wrapper does not.
        expect((error as EmailError).cause).toBeUndefined();
        expect(requests).toStrictEqual([]);
      });
    });

    if (http !== undefined) {
      describeHttp(http);
    }

    if (failures !== undefined) {
      describe("vendor failures", () => {
        it.each(failures.recorded)(
          "maps $name to $code",
          async ({ answer, code, providerCode, retryable }) => {
            const subject = failures.subject?.(answer);
            const error = await (subject === undefined
              ? send(MESSAGE, envOf(), answer).then((sent) => sent.error)
              : failureOf(subject.provider, subject.env));
            expect(error).toBeInstanceOf(EmailError);
            expect(error).toMatchObject({ code, retryable });
            expect((error as EmailError).providerCode).toBe(providerCode);
            // The original stays reachable when there was one.
            if (answer instanceof Error) {
              expect((error as EmailError).cause).toBe(answer);
            }
          }
        );
      });
    }

    const live = liveEnv(
      ...(options.liveKeys ?? []),
      "CONTRACT_EMAIL_FROM",
      "CONTRACT_EMAIL_TO"
    );
    describe.runIf(options.liveKeys !== undefined && live !== undefined)(
      "the real vendor",
      () => {
        it("delivers one email", async () => {
          const { CONTRACT_EMAIL_FROM = "", CONTRACT_EMAIL_TO = "" } =
            live ?? {};
          const sent = await connect(makeProvider(), {
            ...envOf(),
            ...live,
          }).send({
            ...MESSAGE,
            from: CONTRACT_EMAIL_FROM,
            replyTo: CONTRACT_EMAIL_FROM,
            to: CONTRACT_EMAIL_TO,
          });
          expect(sent.messageId).toMatch(/\S/);
        }, 30_000);
      }
    );
  });

  function describeHttp({ accepted, worker }: EmailHttp): void {
    it("hands the vendor every part of the message", async () => {
      const { requests } = await send();
      const sent = requestText(requests);
      for (const part of [FROM, ...TO, "help@example.com", "Your order"]) {
        expect(sent).toContain(part);
      }
      expect(sent).toContain("Order shipped");
    });

    it("turns a request that got no answer into a provider_error", async () => {
      const cause = new TypeError("fetch failed");
      const { error } = await send(MESSAGE, envOf(), cause);
      expect(error).toBeInstanceOf(EmailError);
      expect(error).toMatchObject({ code: "provider_error" });
      expect((error as EmailError).cause).toBe(cause);
      // The core wraps a raw throw too, and then nobody learns whether to retry.
      expect((error as EmailError).message).not.toMatch(/: send failed$/);
    });

    it("does not report a send it cannot read the id of", async () => {
      const { error } = await send(MESSAGE, envOf(), { body: {} });
      expect(error).toBeInstanceOf(EmailError);
      expect(error).toMatchObject({ code: "provider_error" });
    });

    describe("in the Workers runtime", () => {
      let runner: WorkerRunner<
        { env: EmailEnv; message: ResolvedEmailMessage },
        EmailResult
      >;
      const input = () => ({
        env: { ...envOf(), EMAIL_PROVIDER: makeProvider().name },
        message: { ...MESSAGE, from: FROM, text: "Order shipped", to: TO },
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
          name: "EmailError",
          retryable: false,
        });
      });
    });
  }
}

function connect(provider: EmailProvider, env: EmailEnv = {}) {
  return defineEmail({ providers: [provider] }).create({
    ...env,
    EMAIL_PROVIDER: provider.name,
  });
}

async function failureOf(
  provider: EmailProvider,
  env?: EmailEnv
): Promise<unknown> {
  try {
    await connect(provider, env).send(MESSAGE);
    return undefined;
  } catch (error) {
    return error;
  }
}
