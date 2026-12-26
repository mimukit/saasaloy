import type { KvClient } from "@repo/kv";
import { paymentContract } from "../testing/contract";
import { bkash } from "./bkash";

/**
 * bKash over a token store of its own, so the suite needs no `kv` provider. Everything it
 * uses is inside, because the Workers case copies its source into the Worker.
 */
function overMap(exports: { bkash: typeof bkash }) {
  const data = new Map<string, unknown>();
  const store = {
    get: <T>(key: string) =>
      Promise.resolve((data.get(key) as T | undefined) ?? null),
    key: ({ namespace, parts }: { namespace: string; parts: string[] }) =>
      [namespace, ...parts].join(":"),
    set: (key: string, value: unknown) => {
      data.set(key, value);
      return Promise.resolve();
    },
  } satisfies Pick<KvClient, "get" | "key" | "set">;
  return exports.bkash({ store: () => store as KvClient });
}

const GRANTED = {
  body: { expires_in: 3600, id_token: "token", refresh_token: "refresh" },
};

paymentContract("bkash", () => overMap({ bkash }), {
  callbackPaths: ["return/forged", "webhook"],
  env: () => ({
    BKASH_APP_KEY: "test",
    BKASH_APP_SECRET: "test",
    BKASH_PASSWORD: "test",
    BKASH_USERNAME: "test",
    KV_PROVIDER: "memory",
  }),
  // `create` asks for a token first, so each failure is the token call's.
  failures: [
    {
      answer: {
        body: { errorMessageEn: "Under maintenance", externalCode: "503" },
        status: 503,
      },
      code: "provider_error",
      name: "a maintenance window",
      providerCode: "503",
      retryable: true,
    },
    {
      answer: { body: "<html>Bad Gateway</html>", status: 502 },
      code: "provider_error",
      name: "502 from the gateway",
      providerCode: "http_502",
      retryable: true,
    },
  ],
  http: {
    accepted: ({ url }) =>
      url.endsWith("/grant-token")
        ? GRANTED
        : {
            body: {
              bkashURL: "https://sandbox.payment.bkash.com/redirect/1",
              paymentId: "TR0011",
            },
          },
    worker: { make: overMap, module: new URL("bkash.ts", import.meta.url) },
  },
  liveKeys: [
    "BKASH_APP_KEY",
    "BKASH_APP_SECRET",
    "BKASH_USERNAME",
    "BKASH_PASSWORD",
  ],
});
