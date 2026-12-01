// Repo-only: the descriptor ships `reloop.ts` and `env.ts`, and this file runs on `node:test`
// via `pnpm test:modules` with `fetch` stubbed.

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { reloop } from "./reloop.ts";
import { EmailError } from "../provider.ts";
import type {
  EmailEnv,
  EmailErrorCode,
  ResolvedEmailMessage,
} from "../provider.ts";

const ENV: EmailEnv = { EMAIL_PROVIDER: "reloop", RELOOP_API_KEY: "rl_test" };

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

async function sendError(env: EmailEnv = ENV): Promise<EmailError> {
  try {
    await reloop().send(env, MESSAGE);
  } catch (error) {
    assert.ok(error instanceof EmailError, "send threw a non-EmailError");
    return error;
  }
  assert.fail("send resolved, but a rejection was expected");
}

interface Mapping {
  status: number;
  code?: string;
  expected: EmailErrorCode;
  retryable: boolean;
}

function describeMapping({ status, code, expected, retryable }: Mapping) {
  const withCode = code ? ` with code ${code}` : "";
  return `${status}${withCode} to ${expected}, retryable ${retryable}`;
}

/** Answer the next request with a Reloop error body, then check the mapped error. */
async function expectMapping({ status, code, expected, retryable }: Mapping) {
  respondWith(status, {
    message: "rejected",
    why: "because",
    fix: "do this",
    link: "https://reloop.sh/docs",
    ...(code ? { code } : {}),
  });
  const error = await sendError();

  assert.equal(error.code, expected);
  assert.equal(error.retryable, retryable);
  assert.equal(error.providerCode, code ?? String(status));
  assert.equal(error.message, "reloop: rejected");
  assert.equal(calls.length, 1);
}

describe("reloop: error mapping", () => {
  const cases: Mapping[] = [
    {
      status: 400,
      code: "bad_request",
      expected: "provider_error",
      retryable: false,
    },
    {
      status: 401,
      code: "unauthorized",
      expected: "provider_error",
      retryable: false,
    },
    {
      status: 402,
      code: "payment_required",
      expected: "rate_limited",
      retryable: false,
    },
    {
      status: 403,
      code: "forbidden",
      expected: "provider_error",
      retryable: false,
    },
    {
      status: 404,
      code: "not_found",
      expected: "provider_error",
      retryable: false,
    },
    {
      status: 409,
      code: "conflict",
      expected: "provider_error",
      retryable: false,
    },
    {
      status: 413,
      code: "payload_too_large",
      expected: "too_large",
      retryable: false,
    },
    {
      status: 422,
      code: "validation_error",
      expected: "provider_error",
      retryable: false,
    },
    {
      status: 429,
      code: "rate_limited",
      expected: "rate_limited",
      retryable: true,
    },
    {
      status: 500,
      code: "internal_error",
      expected: "provider_error",
      retryable: true,
    },
    {
      status: 503,
      code: "service_unavailable",
      expected: "provider_error",
      retryable: true,
    },
    { status: 429, expected: "rate_limited", retryable: true },
    { status: 402, expected: "rate_limited", retryable: false },
    { status: 413, expected: "too_large", retryable: false },
    { status: 502, expected: "provider_error", retryable: true },
    { status: 418, expected: "provider_error", retryable: false },
    {
      status: 400,
      code: "some_new_code",
      expected: "provider_error",
      retryable: false,
    },
  ];

  for (const mapping of cases) {
    it(`maps ${describeMapping(mapping)}`, () => expectMapping(mapping));
  }

  it("lets the code refine the status: payload_too_large on a 400 is too_large", async () => {
    respondWith(400, { code: "payload_too_large", message: "too big" });
    const error = await sendError();

    assert.equal(error.code, "too_large");
    assert.equal(error.providerCode, "payload_too_large");
  });

  it("keeps the errors[] detail of a validation_error in the message", async () => {
    respondWith(422, {
      code: "validation_error",
      message: "Invalid request",
      errors: [
        { path: "reply_to", message: "must be on the from domain" },
        { path: ["to", 0], message: "Invalid email" },
      ],
    });
    const error = await sendError();

    assert.equal(
      error.message,
      "reloop: Invalid request — reply_to: must be on the from domain; to.0: Invalid email"
    );
  });

  it("reads the same fields nested under an error key", async () => {
    respondWith(429, { error: { code: "rate_limited", message: "slow down" } });
    const error = await sendError();

    assert.equal(error.providerCode, "rate_limited");
    assert.match(error.message, /slow down/);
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

describe("reloop: request failures", () => {
  it("maps a fetch that rejects to a retryable provider_error, once", async () => {
    const cause = new TypeError("fetch failed");
    next = () => Promise.reject(cause);
    const error = await sendError();

    assert.equal(error.code, "provider_error");
    assert.equal(error.retryable, true);
    assert.equal(error.cause, cause);
    assert.match(error.message, /request failed/);
    assert.equal(calls.length, 1);
  });

  it("names a timeout apart from other failures", async () => {
    next = () => Promise.reject(new DOMException("timed out", "TimeoutError"));
    const error = await sendError();

    assert.equal(error.retryable, true);
    assert.match(error.message, /timed out/);
  });

  it("throws before the request when RELOOP_API_KEY is unset", async () => {
    const error = await sendError({ EMAIL_PROVIDER: "reloop" });

    assert.equal(error.code, "provider_error");
    assert.match(error.message, /RELOOP_API_KEY/);
    assert.equal(calls.length, 0);
  });

  it("refuses a plain-HTTP RELOOP_API_URL that is not loopback", async () => {
    const error = await sendError({
      ...ENV,
      RELOOP_API_URL: "http://reloop.example.com",
    });

    assert.equal(error.code, "provider_error");
    assert.match(error.message, /must use HTTPS/);
    assert.equal(calls.length, 0);
  });

  it("refuses a RELOOP_API_URL that is not a URL", async () => {
    const error = await sendError({ ...ENV, RELOOP_API_URL: "reloop.sh" });

    assert.match(error.message, /not a valid URL/);
    assert.equal(calls.length, 0);
  });
});

describe("reloop: request and success", () => {
  const OK = {
    success: true,
    messageId: "<abc@reloop.sh>",
    status: "queued",
    timestamp: "2026-12-01T00:00:00Z",
    id: "log_1",
  };

  it("posts the mapped payload to the hosted endpoint and returns the log id", async () => {
    respondWith(200, OK);
    const result = await reloop().send(ENV, {
      ...MESSAGE,
      replyTo: "support@example.com",
    });

    assert.equal(result.messageId, "log_1");
    assert.equal(calls[0].url, "https://reloop.sh/api/mail/v1/send");
    const { init } = calls[0];
    assert.equal(init.method, "POST");
    assert.equal(init.redirect, "error");
    assert.ok(init.signal instanceof AbortSignal);
    assert.deepEqual(init.headers, {
      "x-api-key": "rl_test",
      "content-type": "application/json",
    });
    assert.deepEqual(JSON.parse(String(init.body)), {
      from: "app@example.com",
      to: ["user@example.com", "other@example.com"],
      subject: "Hi",
      html: "<p>Hi</p>",
      text: "Hi",
      reply_to: "support@example.com",
    });
  });

  it("omits reply_to when the message has no replyTo", async () => {
    respondWith(200, OK);
    await reloop().send(ENV, MESSAGE);

    assert.equal("reply_to" in JSON.parse(String(calls[0].init.body)), false);
  });

  it("appends the send path to a self-hosted origin, trailing slash or not", async () => {
    respondWith(200, OK);
    await reloop().send(
      { ...ENV, RELOOP_API_URL: "https://mail.example.com/" },
      MESSAGE
    );
    await reloop().send(
      { ...ENV, RELOOP_API_URL: "http://localhost:3000" },
      MESSAGE
    );

    assert.equal(calls[0].url, "https://mail.example.com/api/mail/v1/send");
    assert.equal(calls[1].url, "http://localhost:3000/api/mail/v1/send");
  });

  it("throws, not retryable, when a 2xx carries no id, even with a messageId", async () => {
    respondWith(200, { success: true, messageId: "<abc@reloop.sh>" });
    const error = await sendError();

    assert.equal(error.code, "provider_error");
    assert.equal(error.retryable, false);
  });
});
