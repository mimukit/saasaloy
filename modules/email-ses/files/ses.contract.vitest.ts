import { emailContract } from "../testing/contract";
import { ses } from "./ses";

function rejected(status: number, type: string, message: string) {
  return {
    body: { message },
    headers: {
      "x-amzn-ErrorType": `${type}:http://internal.amazon.com/coral/com.amazonaws.sesv2/`,
    },
    status,
  };
}

emailContract("ses", () => ses(), {
  // The example credentials of the AWS documentation. No account holds them.
  env: () => ({
    SES_ACCESS_KEY_ID: "AKIDEXAMPLE",
    SES_REGION: "eu-west-1",
    SES_SECRET_ACCESS_KEY: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
  }),
  failures: {
    recorded: [
      {
        answer: rejected(429, "TooManyRequestsException", "Slow down"),
        code: "rate_limited",
        name: "429 over the sending rate",
        providerCode: "TooManyRequestsException",
        retryable: true,
      },
      {
        answer: rejected(
          400,
          "MailFromDomainNotVerifiedException",
          "The MAIL FROM domain is not verified"
        ),
        code: "sender_not_verified",
        name: "400 on an unverified sender",
        providerCode: "MailFromDomainNotVerifiedException",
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
    accepted: { body: { MessageId: "0102018f-abc" } },
    worker: {
      make: (exports: { ses: typeof ses }) => exports.ses(),
      module: new URL("ses.ts", import.meta.url),
    },
  },
  liveKeys: ["SES_REGION", "SES_ACCESS_KEY_ID", "SES_SECRET_ACCESS_KEY"],
});
