import { emailContract } from "../testing/contract";
import { plunk } from "./plunk";

emailContract("plunk", () => plunk(), {
  env: () => ({ PLUNK_API_KEY: "sk_test" }),
  failures: {
    recorded: [
      {
        answer: { body: { error: { message: "slow down" } }, status: 429 },
        code: "rate_limited",
        name: "429 over the rate limit",
        providerCode: "429",
        retryable: true,
      },
      {
        answer: {
          body: { error: { code: "PAYLOAD_TOO_LARGE", message: "too big" } },
          status: 422,
        },
        code: "too_large",
        name: "422 on a message over the size limit",
        providerCode: "PAYLOAD_TOO_LARGE",
        retryable: false,
      },
      {
        answer: { body: { error: { message: "wrong key" } }, status: 401 },
        code: "provider_error",
        name: "401 on a wrong key",
        providerCode: "401",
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
    accepted: {
      body: {
        data: {
          emails: [
            { contact: { email: "first@example.com" }, email: "em_1" },
            { contact: { email: "second@example.com" }, email: "em_2" },
          ],
        },
        success: true,
      },
    },
    worker: {
      make: (exports: { plunk: typeof plunk }) => exports.plunk(),
      module: new URL("plunk.ts", import.meta.url),
    },
  },
  liveKeys: ["PLUNK_API_KEY"],
});
