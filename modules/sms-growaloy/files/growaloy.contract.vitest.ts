import { CONTRACT_NUMBERS, smsContract } from "../testing/contract";
import { growaloy } from "./growaloy";

function rejected(status: number, code: string, message: string) {
  return { body: { error: { code, message } }, status };
}

smsContract("growaloy", () => growaloy(), {
  env: () => ({ GROWALOY_API_KEY: "test" }),
  failures: [
    {
      answer: rejected(429, "rate_limited", "Too many requests"),
      code: "rate_limited",
      name: "429 over the rate limit",
      providerCode: "rate_limited",
      retryable: true,
    },
    {
      answer: rejected(500, "internal_error", "Something broke"),
      code: "provider_error",
      name: "500 with no key from the caller",
      providerCode: "internal_error",
      retryable: false,
    },
    {
      answer: rejected(400, "something_new", "A code of next year"),
      code: "provider_error",
      name: "a code nobody has recorded",
      providerCode: "something_new",
      retryable: false,
    },
  ],
  http: {
    accepted: {
      body: {
        messages: CONTRACT_NUMBERS.map((to, index) => ({
          body: "Order 7 has shipped",
          cost: 35,
          encoding: "gsm7",
          id: `msg_${index + 1}`,
          segments: 1,
          status: "queued",
          to,
        })),
        replayed: false,
        skipped: [],
      },
      status: 201,
    },
    worker: {
      make: (exports: { growaloy: typeof growaloy }) => exports.growaloy(),
      module: new URL("growaloy.ts", import.meta.url),
    },
  },
  liveKeys: ["GROWALOY_API_KEY"],
});
