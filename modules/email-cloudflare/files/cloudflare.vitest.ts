// Tests for the Cloudflare Email Sending provider's error mapping.
//
// The `send_email` binding is a stub on `env`, so nothing touches Cloudflare.

import { describe, expect, it } from "vitest";
import { cloudflare } from "./cloudflare";
import { EmailError } from "../provider";
import type {
  EmailEnv,
  EmailErrorCode,
  ResolvedEmailMessage,
} from "../provider";

const MESSAGE: ResolvedEmailMessage = {
  to: ["user@example.com"],
  from: "app@example.com",
  subject: "Hi",
  html: "<p>Hi</p>",
  text: "Hi",
};

/** An env whose `EMAIL` binding rejects every send with `thrown`. */
function failingEnv(thrown: unknown): EmailEnv {
  return {
    EMAIL_PROVIDER: "cloudflare",
    EMAIL: { send: () => Promise.reject(thrown) },
  };
}

/** A runtime-style error: an `Error` carrying a `code` string. */
function runtimeError(code: string): Error {
  return Object.assign(new Error(`send failed: ${code}`), { code });
}

async function sendError(env: EmailEnv): Promise<EmailError> {
  try {
    await cloudflare().send(env, MESSAGE);
  } catch (error) {
    expect.assert(error instanceof EmailError, "send threw a non-EmailError");

    return error;
  }

  expect.unreachable("send resolved, but a rejection was expected");
}

describe("cloudflare: error mapping", () => {
  const cases: [string, EmailErrorCode, boolean][] = [
    ["E_SENDER_NOT_VERIFIED", "sender_not_verified", false],
    ["E_RATE_LIMIT_EXCEEDED", "rate_limited", true],
    ["E_CONTENT_TOO_LARGE", "too_large", false],
    ["E_INTERNAL_SERVER_ERROR", "provider_error", true],
  ];

  for (const [raw, expected, retryable] of cases) {
    it(`maps ${raw} to ${expected}, retryable ${retryable}`, async () => {
      const thrown = runtimeError(raw);
      const error = await sendError(failingEnv(thrown));

      expect(error.code).toBe(expected);
      expect(error.retryable).toBe(retryable);
      expect(error.providerCode).toBe(raw);
      expect(error.cause).toBe(thrown);
      expect(error.message).toBe(thrown.message);
    });
  }

  it("maps an unknown code to provider_error, not retryable, keeping the raw code", async () => {
    const error = await sendError(failingEnv(runtimeError("E_SOMETHING_NEW")));

    expect(error.code).toBe("provider_error");
    expect(error.retryable).toBeFalsy();
    expect(error.providerCode).toBe("E_SOMETHING_NEW");
  });

  it("maps a thrown value with no code to provider_error with no providerCode", async () => {
    const error = await sendError(failingEnv(new Error("socket hang up")));

    expect(error.code).toBe("provider_error");
    expect(error.retryable).toBeFalsy();
    expect(error.providerCode).toBeUndefined();
    expect(error.message).toBe("socket hang up");
  });

  it("maps a thrown non-Error to provider_error with its string form", async () => {
    const error = await sendError(failingEnv("boom"));

    expect(error.code).toBe("provider_error");
    expect(error.message).toBe("boom");
  });

  it("passes an EmailError from the binding through untouched", async () => {
    const original = new EmailError("rate_limited", "slow down", {
      retryable: true,
    });
    const error = await sendError(failingEnv(original));

    expect(error).toBe(original);
  });
});

describe("cloudflare: binding", () => {
  it("throws provider_error when the binding is missing", async () => {
    const error = await sendError({ EMAIL_PROVIDER: "cloudflare" });

    expect(error.code).toBe("provider_error");
    expect(error.message).toMatch(/No `EMAIL` Email Sending binding/);
  });

  it("reads the binding name from the options, and returns the message id", async () => {
    const sent: unknown[] = [];
    const result = await cloudflare({ binding: "MAILER" }).send(
      {
        EMAIL_PROVIDER: "cloudflare",
        MAILER: {
          send: (payload: unknown) => {
            sent.push(payload);
            return Promise.resolve({ messageId: "cf-1" });
          },
        },
      },
      MESSAGE
    );

    expect(result.messageId).toBe("cf-1");
    expect(sent).toHaveLength(1);
  });
});

describe("cloudflare: idempotency key", () => {
  it("sends the same payload with a key as without one, because the binding takes no key", async () => {
    const sent: unknown[] = [];
    const env: EmailEnv = {
      EMAIL: {
        send: (payload: unknown) => {
          sent.push(payload);
          return Promise.resolve({ messageId: `cf-${sent.length}` });
        },
      },
    };
    await cloudflare().send(env, MESSAGE);
    await cloudflare().send(env, { ...MESSAGE, idempotencyKey: "order-7" });

    expect(sent).toHaveLength(2);
    expect(sent[1]).toStrictEqual(sent[0]);
  });
});
