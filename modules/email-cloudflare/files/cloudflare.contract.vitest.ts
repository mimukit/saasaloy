import { openBindings } from "@repo/workers-testing";
import type { Bindings } from "@repo/workers-testing";
import { afterAll, beforeAll, describe } from "vitest";
import { emailContract } from "../testing/contract";
import { cloudflare } from "./cloudflare";

/** An error as the binding throws it: an `Error` with a `code`. */
function thrown(code: string): Error {
  return Object.assign(new Error(`send failed: ${code}`), { code });
}

describe("the cloudflare email provider", () => {
  let bindings: Bindings;

  beforeAll(async () => {
    bindings = await openBindings({ send_email: [{ name: "EMAIL" }] });
  }, 60_000);

  afterAll(async () => {
    await bindings?.close();
  });

  emailContract("cloudflare", () => cloudflare(), {
    env: () => ({ EMAIL: bindings.env.EMAIL }),
    failures: {
      recorded: [
        {
          answer: thrown("E_SENDER_NOT_VERIFIED"),
          code: "sender_not_verified",
          name: "a sender on a domain with no onboarding",
          providerCode: "E_SENDER_NOT_VERIFIED",
          retryable: false,
        },
        {
          answer: thrown("E_RATE_LIMIT_EXCEEDED"),
          code: "rate_limited",
          name: "a send over the rate limit",
          providerCode: "E_RATE_LIMIT_EXCEEDED",
          retryable: true,
        },
        {
          answer: thrown("E_SOMETHING_NEW"),
          code: "provider_error",
          name: "a code nobody has recorded",
          providerCode: "E_SOMETHING_NEW",
          retryable: false,
        },
        {
          answer: new Error("something odd"),
          code: "provider_error",
          name: "a failure with no code",
          retryable: false,
        },
      ],
      subject: (answer) => ({
        env: { EMAIL: { send: () => Promise.reject(answer) } },
        provider: cloudflare(),
      }),
    },
  });
});
