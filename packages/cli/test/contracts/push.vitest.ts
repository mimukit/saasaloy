// The planted faults of the `push` contract suite. See `prove.ts`.

import { describe } from "vitest";
import { expoPush } from "../../../../modules/push-expo/files/expo.ts";
import { PushError } from "../../../../modules/push/files/src/provider.ts";
import type {
  PushProvider,
  PushTicket,
} from "../../../../modules/push/files/src/provider.ts";
import { pushContract } from "../../../../modules/push/files/src/testing/contract.ts";
import type {
  PushContractOptions,
  PushHttp,
} from "../../../../modules/push/files/src/testing/contract.ts";
import { formPush } from "./form-providers.ts";
import { prove, settle, WORKER_FAULTS } from "./prove.ts";
import type { Faults } from "./prove.ts";

const failed = { details: { error: "DeviceNotRegistered" }, status: "error" };
const http: PushHttp = {
  accepted: {
    body: {
      data: [
        { id: "r1", status: "ok" },
        { id: "r2", status: "ok" },
      ],
    },
  },
  receipts: {
    answer: { body: { data: { r1: { status: "ok" }, r2: failed } } },
    dead: "r2",
    delivered: "r1",
    missing: "r3",
  },
  worker: {
    make: (exports: { expoPush: typeof expoPush }) => exports.expoPush(),
    module: new URL(
      "../../../../modules/push-expo/files/expo.ts",
      import.meta.url
    ),
  },
};
const options: PushContractOptions = {
  failures: [
    {
      answer: { body: "", status: 429 },
      code: "rate_limited",
      name: "a rate limit",
      providerCode: "429",
      retryable: true,
    },
  ],
  http,
  refused: [
    {
      answer: { body: { data: [{ id: "r1", status: "ok" }, failed] } },
      code: "unregistered",
      name: "a dead phone",
      providerCode: "DeviceNotRegistered",
    },
  ],
  to: ["ExponentPushToken[1]", "ExponentPushToken[2]"],
};
const real = expoPush();
const plant = (provider: Partial<PushProvider>) =>
  pushContract("fault", () => ({ ...real, ...provider }), options);
/** The real send, with what it threw changed. */
const throwing = (change: (error: PushError) => unknown) =>
  plant({
    send: async (env, message) => {
      const { error, value } = await settle(() => real.send(env, message));
      if (value === undefined) {
        throw change(error as PushError);
      }
      return value;
    },
  });
const inWorker = (make: (exports: Faults) => unknown) => () =>
  pushContract("fault", expoPush, {
    ...options,
    http: {
      ...http,
      worker: {
        make: make as (exports: object) => PushProvider,
        module: WORKER_FAULTS,
      },
    },
  });
const taken = (tokens: string[]): Promise<PushTicket[]> =>
  Promise.resolve(tokens.map((token) => ({ accepted: true, token })));

prove("push", () => pushContract("good", expoPush, options), [
  ["declares a name", () => plant({ name: "two words" })],
  [
    "answers with one accepted ticket for each phone",
    () => plant({ send: (_env, { to }) => taken(to.slice(0, 1)) }),
  ],
  [
    "sends a push that is only a title",
    () =>
      plant({
        send: (_env, { body, to }) => {
          if (body === undefined) {
            throw new PushError("invalid_message", "no body");
          }
          return taken(to);
        },
      }),
  ],
  [
    "refuses the send and does not call it retryable",
    () =>
      pushContract("fault", expoPush, {
        ...options,
        env: () => ({ EXPO_ACCESS_TOKEN: "test" }),
        needsEnv: true,
      }),
  ],
  [
    "hands the vendor each phone, the text and the data",
    () =>
      plant({
        send: (env, message) => real.send(env, { ...message, data: {} }),
      }),
  ],
  [
    "turns a request that got no answer into a provider_error",
    () => throwing((error) => error.cause ?? error),
  ],
  [
    "calls a lost request retryable only when it carried the push's id",
    () =>
      plant({
        send: (env, message) => real.send(env, { ...message, id: "other" }),
      }),
  ],
  [
    "does not report a push it cannot read the answer of",
    () =>
      plant({
        send: async (env, message) => {
          const { value } = await settle(() => real.send(env, message));
          return value ?? (await taken(message.to));
        },
      }),
  ],
  [
    "keeps the tokens and the text out of its errors",
    () =>
      plant({
        send: async (env, message) => {
          const { value } = await settle(() => real.send(env, message));
          if (value === undefined) {
            throw new PushError(
              "provider_error",
              `bad ${message.to.join(",")}`
            );
          }
          return value;
        },
      }),
  ],
  [
    "maps a rate limit to rate_limited",
    () =>
      throwing(
        ({ code, message, providerCode }) =>
          new PushError(code, message, { providerCode, retryable: false })
      ),
  ],
  [
    "reports a dead phone as unregistered, and keeps the other",
    () =>
      plant({
        // Right tickets on the wrong phones, which would delete the live one.
        send: async (env, message) => {
          const tickets = await real.send(env, message);
          const tokens = tickets.map(({ token }) => token).toReversed();
          return tickets.map((ticket, index) => ({
            ...ticket,
            token: tokens[index] ?? "",
          }));
        },
      }),
  ],
  [
    "tells a delivered push, a dead phone and a missing answer apart",
    () =>
      plant({
        receipts: async (env, ids) => {
          const found = await (real.receipts?.(env, ids) ?? []);
          const known = new Set(found.map(({ receiptId }) => receiptId));
          return [
            ...found,
            ...ids
              .filter((id) => !known.has(id))
              .map((receiptId) => ({ receiptId })),
          ];
        },
      }),
  ],
  [
    "throws when the check gets no answer",
    () =>
      plant({
        receipts: async (env, ids) => {
          const { value } = await settle(async () => real.receipts?.(env, ids));
          return value ?? [];
        },
      }),
  ],
  ["sends", inWorker((exports) => exports.refusesInWorkers())],
  ["reads receipts", inWorker((exports) => exports.refusesInWorkers())],
  [
    "refuses a redirect and calls no other host",
    inWorker((exports) => exports.followsRedirects()),
  ],
]);

// A correct provider with another wire format, a required key and no receipts passes too.
describe("good | push", () => {
  pushContract("another format", formPush, {
    env: () => ({ KEY: "test" }),
    http: {
      accepted: { body: { id: "msg_1" } },
      worker: {
        make: (exports: { formPush: typeof formPush }) => exports.formPush(),
        module: new URL("form-providers.ts", import.meta.url),
      },
    },
    needsEnv: true,
  });
});
