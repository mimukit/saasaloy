import { emailContract } from "../testing/contract";
import { resend } from "./resend";

emailContract("resend", () => resend(), {
  env: () => ({ RESEND_API_KEY: "re_test" }),
  failures: {
    recorded: [
      {
        answer: {
          body: {
            message: "Too many requests",
            name: "rate_limit_exceeded",
            statusCode: 429,
          },
          status: 429,
        },
        code: "rate_limited",
        name: "429 over the rate limit",
        providerCode: "rate_limit_exceeded",
        retryable: true,
      },
      {
        answer: {
          body: {
            message: "API key is invalid",
            name: "validation_error",
            statusCode: 401,
          },
          status: 401,
        },
        code: "provider_error",
        name: "401 on a wrong key",
        providerCode: "validation_error",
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
    accepted: { body: { id: "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794" } },
    worker: {
      make: (exports: { resend: typeof resend }) => exports.resend(),
      module: new URL("resend.ts", import.meta.url),
    },
  },
  liveKeys: ["RESEND_API_KEY"],
});
