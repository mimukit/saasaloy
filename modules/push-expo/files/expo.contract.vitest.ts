import { pushContract } from "../testing/contract";
import { expoPush } from "./expo";

// The replies are the ones Expo documents, read on 2026-12-26:
// https://docs.expo.dev/push-notifications/sending-notifications/

function refusal(status: number, code: string) {
  return { body: { errors: [{ code, message: "Refused" }] }, status };
}

function phoneRefused(error: string) {
  return {
    body: {
      data: [
        { id: "ticket-1", status: "ok" },
        { details: { error }, message: "Refused", status: "error" },
      ],
    },
  };
}

pushContract("expo", () => expoPush(), {
  env: () => ({ EXPO_ACCESS_TOKEN: "test" }),
  failures: [
    {
      answer: refusal(429, "TOO_MANY_REQUESTS"),
      code: "rate_limited",
      name: "429 over the rate limit",
      providerCode: "TOO_MANY_REQUESTS",
      retryable: true,
    },
    {
      answer: refusal(401, "UNAUTHORIZED"),
      code: "account_error",
      name: "401 on a wrong access token",
      providerCode: "UNAUTHORIZED",
      retryable: false,
    },
    {
      answer: refusal(400, "PUSH_TOO_MANY_EXPERIENCE_IDS"),
      code: "provider_error",
      name: "400 on tokens of two projects",
      providerCode: "PUSH_TOO_MANY_EXPERIENCE_IDS",
      retryable: false,
    },
    {
      answer: { body: "<html>Bad Gateway</html>", status: 502 },
      code: "provider_error",
      name: "502 from a proxy",
      providerCode: "502",
      retryable: true,
    },
  ],
  http: {
    accepted: {
      body: {
        data: [
          { id: "ticket-1", status: "ok" },
          { id: "ticket-2", status: "ok" },
        ],
      },
    },
    receipts: {
      answer: {
        body: {
          data: {
            "ticket-1": { status: "ok" },
            "ticket-2": {
              details: { error: "DeviceNotRegistered" },
              message: "Refused",
              status: "error",
            },
          },
        },
      },
      dead: "ticket-2",
      delivered: "ticket-1",
      missing: "ticket-3",
    },
    worker: {
      make: (exports: { expoPush: typeof expoPush }) => exports.expoPush(),
      module: new URL("expo.ts", import.meta.url),
    },
  },
  liveKeys: [],
  refused: [
    {
      answer: phoneRefused("DeviceNotRegistered"),
      code: "unregistered",
      name: "a dead phone",
      providerCode: "DeviceNotRegistered",
    },
    {
      answer: phoneRefused("MismatchSenderId"),
      code: "account_error",
      name: "a wrong FCM key",
      providerCode: "MismatchSenderId",
    },
  ],
  to: ["ExponentPushToken[contract-1]", "ExponentPushToken[contract-2]"],
});
