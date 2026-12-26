import { emailContract } from "../testing/contract";
import { reloop } from "./reloop";

function rejected(status: number, code: string, message: string) {
  return {
    body: { code, link: "https://reloop.sh/docs", message },
    status,
  };
}

emailContract("reloop", () => reloop(), {
  env: () => ({ RELOOP_API_KEY: "rl_test" }),
  failures: {
    recorded: [
      {
        answer: rejected(429, "rate_limited", "Too many requests"),
        code: "rate_limited",
        name: "429 over the rate limit",
        providerCode: "rate_limited",
        retryable: true,
      },
      {
        answer: rejected(402, "payment_required", "The quota is used up"),
        code: "rate_limited",
        name: "402 over the quota",
        providerCode: "payment_required",
        retryable: false,
      },
      {
        answer: rejected(413, "payload_too_large", "The body is too large"),
        code: "too_large",
        name: "413 on a message over the size limit",
        providerCode: "payload_too_large",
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
  },
  http: {
    accepted: { body: { id: "msg_01HZX" } },
    worker: {
      make: (exports: { reloop: typeof reloop }) => exports.reloop(),
      module: new URL("reloop.ts", import.meta.url),
    },
  },
  liveKeys: ["RELOOP_API_KEY"],
});
