import { smsContract } from "../testing/contract";
import { whiteinfobd } from "./whiteinfobd";

function rejected(code: number, message: string) {
  return { body: { code, message, status: "error" } };
}

smsContract("whiteinfobd", () => whiteinfobd(), {
  env: () => ({ WHITEINFOBD_API_KEY: "test" }),
  failures: [
    {
      answer: rejected(2006, "Invalid recipient"),
      code: "invalid_number",
      name: "a number the gateway refuses",
      providerCode: "2006",
      retryable: false,
    },
    {
      answer: rejected(3000, "Insufficient balance"),
      code: "account_error",
      name: "an empty balance",
      providerCode: "3000",
      retryable: false,
    },
    {
      answer: rejected(9999, "A code of next year"),
      code: "provider_error",
      name: "a code nobody has recorded",
      providerCode: "9999",
      retryable: false,
    },
  ],
  http: {
    accepted: {
      body: {
        approval: "approved",
        batch_id: "batch_1",
        code: 1000,
        message: "Message queued",
        message_id: "msg_111",
        recipients: 1,
        status: "processing",
      },
    },
    worker: {
      make: (exports: { whiteinfobd: typeof whiteinfobd }) =>
        exports.whiteinfobd(),
      module: new URL("whiteinfobd.ts", import.meta.url),
    },
  },
  liveKeys: ["WHITEINFOBD_API_KEY"],
});
