import { smsContract } from "../testing/contract";
import { bulksmsdhaka } from "./bulksmsdhaka";

function rejected(status: number, code: string, message: string) {
  return { body: { error: { code, message }, success: false }, status };
}

smsContract("bulksmsdhaka", () => bulksmsdhaka(), {
  env: () => ({ BULKSMSDHAKA_API_KEY: "test" }),
  failures: [
    {
      answer: rejected(400, "INVALID_NUMBER", "The number is not valid"),
      code: "invalid_number",
      name: "a number the gateway refuses",
      providerCode: "INVALID_NUMBER",
      retryable: false,
    },
    {
      answer: rejected(402, "INSUFFICIENT_BALANCE", "Recharge the account"),
      code: "account_error",
      name: "an empty balance",
      providerCode: "INSUFFICIENT_BALANCE",
      retryable: false,
    },
    {
      answer: rejected(429, "RATE_LIMITED", "Too many requests"),
      code: "rate_limited",
      name: "429 over the rate limit",
      providerCode: "RATE_LIMITED",
      retryable: true,
    },
    {
      answer: { body: "<html>Bad Gateway</html>", status: 502 },
      code: "provider_error",
      name: "502 from a proxy",
      providerCode: "502",
      retryable: false,
    },
  ],
  http: {
    accepted: {
      body: {
        data: { message_id: 111, sms_count: 1, status: "Pending" },
        success: true,
      },
    },
    worker: {
      make: (exports: { bulksmsdhaka: typeof bulksmsdhaka }) =>
        exports.bulksmsdhaka(),
      module: new URL("bulksmsdhaka.ts", import.meta.url),
    },
  },
  liveKeys: ["BULKSMSDHAKA_API_KEY"],
});
