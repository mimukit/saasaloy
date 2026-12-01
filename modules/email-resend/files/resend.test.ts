// Repo-only: the descriptor ships `resend.ts` and `env.ts`, and this file runs on `node:test`
// via `pnpm test:modules`. `fetch` is stubbed, so nothing touches the network.

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { resend } from "./resend.ts";
import { EmailError } from "../provider.ts";
import type {
  EmailEnv,
  EmailErrorCode,
  ResolvedEmailMessage,
} from "../provider.ts";

const ENV: EmailEnv = { EMAIL_PROVIDER: "resend", RESEND_API_KEY: "re_test" };

const MESSAGE: ResolvedEmailMessage = {
  to: ["user@example.com", "other@example.com"],
  from: "app@example.com",
  subject: "Hi",
  html: "<p>Hi</p>",
  text: "Hi",
};

const realFetch = globalThis.fetch;
let calls: { url: string; init: RequestInit }[];
let next: () => Promise<Response>;

function respondWith(status: number, body: unknown): void {
  next = () => Promise.resolve(Response.json(body, { status }));
}

beforeEach(() => {
  calls = [];
  globalThis.fetch = ((input: RequestInfo | URL, init: RequestInit = {}) => {
    calls.push({ url: String(input), init });
    return next();
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

async function sendError(
  message: ResolvedEmailMessage = MESSAGE
): Promise<EmailError> {
  try {
    await resend().send(ENV, message);
  } catch (error) {
    assert.ok(error instanceof EmailError, "send threw a non-EmailError");
    return error;
  }
  assert.fail("send resolved, but a rejection was expected");
}

function sentPayload(): Record<string, unknown> {
  return JSON.parse(String(calls[0]?.init.body)) as Record<string, unknown>;
}

interface Mapping {
  status: number;
  name?: string;
  expected: EmailErrorCode;
  retryable: boolean;
}

function describeMapping({ status, name, expected, retryable }: Mapping) {
  const withName = name ? ` ${name}` : "";
  return `${status}${withName} to ${expected}, retryable ${retryable}`;
}

/** Answer the next request with `status` and `name`, then check the mapped error. */
async function expectMapping({ status, name, expected, retryable }: Mapping) {
  respondWith(status, {
    statusCode: status,
    message: "rejected",
    ...(name ? { name } : {}),
  });
  const error = await sendError();

  assert.equal(error.code, expected);
  assert.equal(error.retryable, retryable);
  assert.equal(error.providerCode, name ?? String(status));
  assert.match(error.message, /^resend: rejected$/);
  assert.equal(calls.length, 1);
}

describe("resend: error table", () => {
  const cases: Mapping[] = [
    {
      status: 429,
      name: "rate_limit_exceeded",
      expected: "rate_limited",
      retryable: true,
    },
    {
      status: 429,
      name: "daily_quota_exceeded",
      expected: "rate_limited",
      retryable: false,
    },
    {
      status: 429,
      name: "monthly_quota_exceeded",
      expected: "rate_limited",
      retryable: false,
    },
    {
      status: 401,
      name: "missing_api_key",
      expected: "provider_error",
      retryable: false,
    },
    {
      status: 403,
      name: "restricted_api_key",
      expected: "provider_error",
      retryable: false,
    },
    {
      status: 403,
      name: "suspended_api_key",
      expected: "provider_error",
      retryable: false,
    },
    {
      status: 400,
      name: "validation_error",
      expected: "provider_error",
      retryable: false,
    },
    {
      status: 401,
      name: "validation_error",
      expected: "provider_error",
      retryable: false,
    },
    {
      status: 403,
      name: "validation_error",
      expected: "provider_error",
      retryable: false,
    },
    {
      status: 422,
      name: "missing_required_field",
      expected: "provider_error",
      retryable: false,
    },
    {
      status: 500,
      name: "application_error",
      expected: "provider_error",
      retryable: true,
    },
    {
      status: 503,
      name: "service_unavailable",
      expected: "provider_error",
      retryable: true,
    },
    { status: 429, expected: "rate_limited", retryable: true },
    { status: 413, expected: "too_large", retryable: false },
    { status: 502, expected: "provider_error", retryable: true },
    { status: 404, expected: "provider_error", retryable: false },
    { status: 418, expected: "provider_error", retryable: false },
  ];

  for (const mapping of cases) {
    it(`maps ${describeMapping(mapping)}`, () => expectMapping(mapping));
  }

  it("falls an unknown code through to the status mapping", async () => {
    respondWith(403, { statusCode: 403, name: "email_above_quota" });
    const error = await sendError();

    assert.equal(error.code, "provider_error");
    assert.equal(error.retryable, false);
    assert.equal(error.providerCode, "email_above_quota");
  });

  it("surfaces a recipient list over the vendor cap as provider_error, not retryable", async () => {
    respondWith(422, {
      statusCode: 422,
      name: "validation_error",
      message: "Too many recipients",
    });
    const to = Array.from({ length: 51 }, (_, i) => `u${i}@example.com`);
    const error = await sendError({ ...MESSAGE, to });

    assert.equal(error.code, "provider_error");
    assert.equal(error.retryable, false);
    assert.equal((sentPayload().to as string[]).length, 51);
  });

  it("tolerates a non-JSON error body and names the status", async () => {
    next = () =>
      Promise.resolve(
        new Response("<html>Bad Gateway</html>", { status: 502 })
      );
    const error = await sendError();

    assert.equal(error.code, "provider_error");
    assert.equal(error.retryable, true);
    assert.equal(error.providerCode, "502");
    assert.match(error.message, /HTTP 502/);
  });
});

describe("resend: request failures", () => {
  it("maps a fetch that rejects to a retryable provider_error", async () => {
    const cause = new TypeError("fetch failed");
    next = () => Promise.reject(cause);
    const error = await sendError();

    assert.equal(error.code, "provider_error");
    assert.equal(error.retryable, true);
    assert.equal(error.cause, cause);
    assert.match(error.message, /request failed/);
  });

  it("names a timeout apart from other failures", async () => {
    next = () => Promise.reject(new DOMException("timed out", "TimeoutError"));
    const error = await sendError();

    assert.equal(error.retryable, true);
    assert.match(error.message, /timed out/);
  });

  it("throws before the request when RESEND_API_KEY is unset", async () => {
    await assert.rejects(
      resend().send({ EMAIL_PROVIDER: "resend" }, MESSAGE),
      (error: unknown) =>
        error instanceof EmailError &&
        error.code === "provider_error" &&
        /RESEND_API_KEY/.test(error.message)
    );
    assert.equal(calls.length, 0);
  });
});

describe("resend: request and success", () => {
  it("posts the mapped payload with the bearer key and returns the id", async () => {
    respondWith(200, { id: "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794" });
    const result = await resend().send(ENV, MESSAGE);

    assert.equal(result.messageId, "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794");
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.url, "https://api.resend.com/emails");
    const { init } = calls[0] ?? { init: {} };
    assert.equal(init.method, "POST");
    assert.equal(init.redirect, "error");
    assert.ok(init.signal instanceof AbortSignal);
    assert.equal(
      (init.headers as Record<string, string>).authorization,
      "Bearer re_test"
    );
    assert.deepEqual(sentPayload(), {
      from: "app@example.com",
      to: ["user@example.com", "other@example.com"],
      subject: "Hi",
      html: "<p>Hi</p>",
      text: "Hi",
    });
  });

  it("sends reply_to when the message sets replyTo", async () => {
    respondWith(200, { id: "msg_1" });
    await resend().send(ENV, { ...MESSAGE, replyTo: "support@example.com" });

    assert.equal(sentPayload().reply_to, "support@example.com");
  });

  it("throws when a 2xx carries no message id", async () => {
    respondWith(200, {});
    const error = await sendError();

    assert.equal(error.code, "provider_error");
    assert.equal(error.retryable, false);
  });
});
