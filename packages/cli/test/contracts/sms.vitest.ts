// The planted faults of the `sms` contract suite. See `prove.ts`.

import { describe } from "vitest";
import { growaloy } from "../../../../modules/sms-growaloy/files/growaloy.ts";
import { SmsError } from "../../../../modules/sms/files/src/provider.ts";
import type { SmsProvider } from "../../../../modules/sms/files/src/provider.ts";
import {
  CONTRACT_NUMBERS,
  smsContract,
} from "../../../../modules/sms/files/src/testing/contract.ts";
import type { SmsContractOptions } from "../../../../modules/sms/files/src/testing/contract.ts";
import { querySms } from "./form-providers.ts";
import { prove, settle, WORKER_FAULTS } from "./prove.ts";
import type { Faults } from "./prove.ts";

const options: SmsContractOptions = {
  env: () => ({ GROWALOY_API_KEY: "test" }),
  failures: [
    {
      answer: { body: { error: { code: "rate_limited" } }, status: 429 },
      code: "rate_limited",
      name: "a rate limit",
      providerCode: "rate_limited",
      retryable: true,
    },
  ],
  http: {
    accepted: {
      body: {
        messages: CONTRACT_NUMBERS.map((to, id) => ({ id: `m${id}`, to })),
      },
      status: 201,
    },
    worker: {
      make: (exports: { growaloy: typeof growaloy }) => exports.growaloy(),
      module: new URL(
        "../../../../modules/sms-growaloy/files/growaloy.ts",
        import.meta.url
      ),
    },
  },
};
const real = growaloy();
const plant = (send: SmsProvider["send"]) =>
  smsContract("fault", () => ({ name: "fault", send }), options);
const inWorker = (make: (exports: Faults) => unknown) => () =>
  smsContract("fault", growaloy, {
    ...options,
    http: {
      ...(options.http as NonNullable<SmsContractOptions["http"]>),
      worker: {
        make: make as (exports: object) => SmsProvider,
        module: WORKER_FAULTS,
      },
    },
  });

prove("sms", () => smsContract("good", growaloy, options), [
  [
    "declares a name",
    () => smsContract("fault", () => ({ ...real, name: "" }), options),
  ],
  [
    "returns the id of the message it sent",
    () => plant(() => Promise.resolve({ messageId: " " })),
  ],
  [
    "accepts an idempotency key it may ignore",
    () =>
      plant((env, message) => {
        if (message.idempotencyKey !== undefined) {
          throw new SmsError("invalid_message", "no keys here");
        }
        return real.send(env, message);
      }),
  ],
  [
    "refuses the send and does not call it retryable",
    () => plant(() => Promise.resolve({ messageId: "msg_1" })),
  ],
  [
    "hands the vendor each number and the whole text",
    () =>
      plant((env, message) =>
        real.send(env, { ...message, body: message.body.slice(0, 10) })
      ),
  ],
  [
    "does not call a send that got no answer retryable",
    () =>
      plant(async (env, message) => {
        const { error, value } = await settle(() => real.send(env, message));
        if (value === undefined) {
          throw new SmsError("provider_error", "no answer", {
            cause: (error as SmsError).cause,
            retryable: true,
          });
        }
        return value;
      }),
  ],
  [
    "does not report a send it cannot read the id of",
    () =>
      plant(async (env, message) => {
        const { value } = await settle(() => real.send(env, message));
        return value ?? { messageId: "unknown" };
      }),
  ],
  [
    "answers unknown when a delivery check fails",
    () =>
      smsContract(
        "fault",
        () => ({
          ...real,
          status: async () => {
            const response = await fetch("https://vendor.example.test/");
            return { status: response.ok ? "delivered" : "rejected" };
          },
        }),
        options
      ),
  ],
  [
    "maps a rate limit to rate_limited",
    () =>
      plant(async (env, message) => {
        const { value } = await settle(() => real.send(env, message));
        if (value === undefined) {
          throw new SmsError("provider_error", "it failed");
        }
        return value;
      }),
  ],
  ["sends", inWorker((exports) => exports.refusesInWorkers())],
  [
    "refuses a redirect and calls no other host",
    inWorker((exports) => exports.followsRedirects()),
  ],
]);

// A correct provider with another wire format passes too. Its faults are the ones above.
describe("good | sms", () => {
  smsContract("another format", querySms, {
    env: () => ({ KEY: "test" }),
    http: {
      accepted: { body: { id: "msg_1" } },
      worker: {
        make: (exports: { querySms: typeof querySms }) => exports.querySms(),
        module: new URL("form-providers.ts", import.meta.url),
      },
    },
  });
});
