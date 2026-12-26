import { smsContract } from "../testing/contract";
import { khudebarta } from "./khudebarta";

/** The gateway answers HTTP 200 on every failure. The status is in the body. */
function rejected(status: string, description: string) {
  return {
    body: {
      Message_ID: "-1",
      Status: status,
      StatusDescription: description,
      Text: "REJECTD",
    },
  };
}

smsContract("khudebarta", () => khudebarta(), {
  env: () => ({ KHUDEBARTA_API_KEY: "test", KHUDEBARTA_SECRET_KEY: "test" }),
  failures: [
    {
      answer: rejected("-3", "Invalid Dest No."),
      code: "invalid_number",
      name: "a number the gateway refuses",
      providerCode: "-3",
      retryable: false,
    },
    {
      answer: rejected("-44", "ContactNo Blocked"),
      code: "opted_out",
      name: "a recipient who opted out",
      providerCode: "-44",
      retryable: false,
    },
    {
      answer: rejected("-4", "Insufficient Balance"),
      code: "account_error",
      name: "an empty balance",
      providerCode: "-4",
      retryable: false,
    },
  ],
  http: {
    accepted: {
      body: {
        Message_ID: "31771702",
        Status: "0",
        StatusDescription: "",
        Text: "ACCEPTD",
      },
    },
    worker: {
      make: (exports: { khudebarta: typeof khudebarta }) =>
        exports.khudebarta(),
      module: new URL("khudebarta.ts", import.meta.url),
    },
  },
  liveKeys: ["KHUDEBARTA_API_KEY", "KHUDEBARTA_SECRET_KEY"],
});
