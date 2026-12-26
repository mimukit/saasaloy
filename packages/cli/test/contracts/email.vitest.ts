// The planted faults of the `email` contract suite. See `prove.ts`.

import { describe } from "vitest";
import { resend } from "../../../../modules/email-resend/files/resend.ts";
import { EmailError } from "../../../../modules/email/files/src/provider.ts";
import type { EmailProvider } from "../../../../modules/email/files/src/provider.ts";
import { emailContract } from "../../../../modules/email/files/src/testing/contract.ts";
import type { EmailContractOptions } from "../../../../modules/email/files/src/testing/contract.ts";
import { formEmail } from "./form-providers.ts";
import { prove, settle, WORKER_FAULTS } from "./prove.ts";
import type { Faults } from "./prove.ts";

const options: EmailContractOptions = {
  env: () => ({ RESEND_API_KEY: "test" }),
  failures: {
    recorded: [
      {
        answer: { body: { name: "daily_quota_exceeded" }, status: 429 },
        code: "rate_limited",
        name: "a used-up quota",
        providerCode: "daily_quota_exceeded",
        retryable: false,
      },
    ],
  },
  http: {
    accepted: { body: { id: "msg_1" } },
    worker: {
      make: (exports: { resend: typeof resend }) => exports.resend(),
      module: new URL(
        "../../../../modules/email-resend/files/resend.ts",
        import.meta.url
      ),
    },
  },
};
const real = resend();
const plant = (
  send: (
    ...args: Parameters<EmailProvider["send"]>
  ) => ReturnType<EmailProvider["send"]>
) => emailContract("fault", () => ({ name: "fault", send }), options);
const inWorker = (make: (exports: Faults) => unknown) => () =>
  emailContract("fault", resend, {
    ...options,
    http: {
      accepted: { body: { id: "msg_1" } },
      worker: {
        make: make as (exports: object) => EmailProvider,
        module: WORKER_FAULTS,
      },
    },
  });

prove("email", () => emailContract("good", resend, options), [
  [
    "declares a name",
    () =>
      emailContract("fault", () => ({ ...real, name: "two words" }), options),
  ],
  [
    "returns the id of the message it sent",
    () => plant(() => Promise.resolve({ messageId: "" })),
  ],
  [
    "sends to one recipient given as a string",
    () =>
      plant((env, message) => {
        if (message.to.length === 1) {
          throw new EmailError("invalid_message", "one is not a list");
        }
        return real.send(env, message);
      }),
  ],
  [
    "accepts an idempotency key it may ignore",
    () =>
      plant((env, message) => {
        if (message.idempotencyKey !== undefined) {
          throw new EmailError("invalid_message", "no keys here");
        }
        return real.send(env, message);
      }),
  ],
  [
    "refuses the send and does not call it retryable",
    () => plant(() => Promise.resolve({ messageId: "msg_1" })),
  ],
  [
    "hands the vendor every part of the message",
    () =>
      plant((env, message) =>
        real.send(env, { ...message, to: message.to.slice(0, 1) })
      ),
  ],
  [
    "turns a request that got no answer into a provider_error",
    () =>
      plant(async (env, message) => {
        const { error, value } = await settle(() => real.send(env, message));
        if (value === undefined) {
          throw (error as EmailError).cause ?? error;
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
    "maps a used-up quota to rate_limited",
    () =>
      plant(async (env, message) => {
        const { error, value } = await settle(() => real.send(env, message));
        if (value === undefined) {
          const { code, message: text, providerCode } = error as EmailError;
          throw new EmailError(code, text, { providerCode, retryable: true });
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
describe("good | email", () => {
  emailContract("another format", formEmail, {
    env: () => ({ KEY: "test" }),
    http: {
      accepted: { body: { id: "msg_1" } },
      worker: {
        make: (exports: { formEmail: typeof formEmail }) => exports.formEmail(),
        module: new URL("form-providers.ts", import.meta.url),
      },
    },
  });
});
