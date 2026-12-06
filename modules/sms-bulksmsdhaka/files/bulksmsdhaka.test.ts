// Tests for the Bulk SMS Dhaka provider. Repo-only: the descriptor does not ship this file, and it
// runs on `node:test` via `pnpm test:modules`.
//
// `fetch` is stubbed, so nothing touches the network. `../provider` resolves through the shim
// beside this module to the real `packages/sms` contract, so `SmsError`'s retryable coercion is
// the one a deployed Worker gets.
//
// The code table below is transcribed from https://bulksmsdhaka.net/developers/v2 (read 2026-12-06).

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { bulksmsdhaka } from "./bulksmsdhaka.ts";
import { SmsError } from "../provider.ts";
import type { ResolvedSmsMessage, SmsEnv, SmsErrorCode } from "../provider.ts";

const ENV: SmsEnv = {
  SMS_PROVIDER: "bulksmsdhaka",
  BULKSMSDHAKA_API_KEY: "secret-key",
};

function message(
  overrides: Partial<ResolvedSmsMessage> = {}
): ResolvedSmsMessage {
  return {
    to: ["+8801712345678"],
    from: "ACME",
    body: "Your code is 123456",
    estimatedSegments: 1,
    ...overrides,
  };
}

interface Call {
  url: string;
  init: RequestInit;
  headers: Headers;
  body: Record<string, unknown>;
}

interface Reply {
  body: unknown;
  status: number;
}

function accepted(messageId: unknown, status = "Pending") {
  return {
    success: true,
    data: {
      message_id: messageId,
      to: "8801712345678",
      sender_id: "ACME",
      status,
      sms_count: 1,
      cost: 0.35,
    },
  };
}

function rejected(code: string, text: string) {
  return { success: false, error: { code, message: text } };
}

const realFetch = globalThis.fetch;
let calls: Call[];
let replies: Reply[];

function respondWith(...replyList: Reply[]): void {
  replies = replyList;
}

function ok(body: unknown): Reply {
  return { body, status: 200 };
}

beforeEach(() => {
  calls = [];
  replies = [];
  globalThis.fetch = ((input: RequestInfo | URL, init: RequestInit = {}) => {
    calls.push({
      url: String(input),
      init,
      headers: new Headers(init.headers),
      body: JSON.parse(String(init.body)) as Record<string, unknown>,
    });
    const next = replies.shift() ?? ok(accepted(111));
    return Promise.resolve(Response.json(next.body, { status: next.status }));
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

async function sendError(
  env: SmsEnv,
  msg: ResolvedSmsMessage
): Promise<SmsError> {
  try {
    await bulksmsdhaka().send(env, msg);
  } catch (error) {
    assert.ok(
      error instanceof SmsError,
      `expected SmsError, got ${String(error)}`
    );
    return error;
  }
  assert.fail("expected send() to throw");
}

function rawReply(text: string, status: number): void {
  globalThis.fetch = (() =>
    Promise.resolve(new Response(text, { status }))) as typeof fetch;
}

describe("bulksmsdhaka: success", () => {
  it("is selected by the name `bulksmsdhaka`", () => {
    assert.equal(bulksmsdhaka().name, "bulksmsdhaka");
  });

  it("returns an integer message_id as a string messageId", async () => {
    respondWith(ok(accepted(98_765)));
    const result = await bulksmsdhaka().send(ENV, message());
    assert.deepEqual(result, { messageId: "98765" });
  });

  it("accepts success whatever data.status holds", async () => {
    respondWith(ok(accepted(5, "Failed")));
    const result = await bulksmsdhaka().send(ENV, message());
    assert.deepEqual(result, { messageId: "5" });
  });

  it("posts JSON with a Bearer header, no key in the URL or body, and to without the +", async () => {
    await bulksmsdhaka().send(ENV, message());

    assert.equal(calls.length, 1);
    const [call] = calls;
    assert.equal(call.url, "https://bulksmsdhaka.net/api/v2/sms/send");
    assert.ok(!call.url.includes("secret-key"));
    assert.ok(!call.url.includes("?"));
    assert.equal(call.init.method, "POST");
    assert.equal(call.headers.get("authorization"), "Bearer secret-key");
    assert.equal(call.headers.get("content-type"), "application/json");
    assert.equal(call.headers.get("accept"), "application/json");
    // Workers reject `redirect: "error"`, so the provider must ask for `"manual"`.
    assert.equal(call.init.redirect, "manual");
    assert.ok(call.init.signal instanceof AbortSignal);
    assert.deepEqual(call.body, {
      to: "8801712345678",
      sender_id: "ACME",
      message: "Your code is 123456",
    });
    assert.ok(!JSON.stringify(call.body).includes("secret-key"));
  });

  it("honors BULKSMSDHAKA_API_URL, trailing slash and all", async () => {
    await bulksmsdhaka().send(
      { ...ENV, BULKSMSDHAKA_API_URL: "https://relay.example.com/" },
      message()
    );
    assert.equal(calls[0].url, "https://relay.example.com/api/v2/sms/send");
  });

  it("sends one request per recipient and returns the first id", async () => {
    respondWith(ok(accepted(111)), ok(accepted(222)));
    const result = await bulksmsdhaka().send(
      ENV,
      message({ to: ["+8801711111111", "+8801822222222"] })
    );

    assert.deepEqual(
      calls.map((call) => call.body.to),
      ["8801711111111", "8801822222222"]
    );
    assert.deepEqual(result, { messageId: "111" });
  });
});

describe("bulksmsdhaka: refused before any request", () => {
  it("throws provider_error when the API key is missing", async () => {
    const error = await sendError(
      { ...ENV, BULKSMSDHAKA_API_KEY: undefined },
      message()
    );
    assert.equal(error.code, "provider_error");
    assert.equal(error.retryable, false);
    assert.equal(calls.length, 0);
  });

  it("throws provider_error when the API key is blank", async () => {
    const error = await sendError(
      { ...ENV, BULKSMSDHAKA_API_KEY: "" },
      message()
    );
    assert.equal(error.code, "provider_error");
    assert.equal(calls.length, 0);
  });

  it("throws invalid_message when there is no sender", async () => {
    const error = await sendError(ENV, message({ from: undefined }));
    assert.equal(error.code, "invalid_message");
    assert.equal(error.retryable, false);
    assert.equal(calls.length, 0);
  });

  it("throws invalid_number for a non-+880 recipient anywhere in to[]", async () => {
    const error = await sendError(
      ENV,
      message({ to: ["+8801711111111", "+14155550123"] })
    );
    assert.equal(error.code, "invalid_number");
    assert.equal(error.retryable, false);
    assert.match(error.message, /\+14155550123/);
    assert.equal(calls.length, 0);
  });

  it("throws invalid_number for a +880 number with the wrong length", async () => {
    const error = await sendError(ENV, message({ to: ["+880171"] }));
    assert.equal(error.code, "invalid_number");
    assert.equal(calls.length, 0);
  });
});

describe("bulksmsdhaka: rejections", () => {
  // Every documented sms/send error code with its documented HTTP status, plus the batch and
  // routing codes and a sample undocumented one.
  const table: [string, number, SmsErrorCode, boolean][] = [
    ["INVALID_NUMBER", 422, "invalid_number", false],
    ["MISSING_API_KEY", 401, "account_error", false],
    ["INVALID_API_KEY", 401, "account_error", false],
    ["TOO_MANY_FAILED_ATTEMPTS", 429, "account_error", false],
    ["ACCOUNT_INACTIVE", 403, "account_error", false],
    ["IP_NOT_ALLOWED", 403, "account_error", false],
    ["SENDER_NOT_APPROVED", 422, "account_error", false],
    ["INSUFFICIENT_BALANCE", 402, "account_error", false],
    ["DAILY_LIMIT_REACHED", 429, "account_error", false],
    ["FEATURE_DISABLED", 403, "account_error", false],
    ["LIMIT_REACHED", 403, "account_error", false],
    ["RATE_LIMITED", 429, "rate_limited", true],
    ["FLOOD_LIMIT", 429, "rate_limited", false],
    ["SERVER_ERROR", 500, "provider_error", true],
    ["SPAM_DETECTED", 422, "provider_error", false],
    ["CONTENT_BLOCKED", 422, "provider_error", false],
    ["REQUEST_REFUSED", 422, "provider_error", false],
    ["VALIDATION_ERROR", 422, "provider_error", false],
    ["KEY_IN_URL", 400, "provider_error", false],
    ["NO_VALID_RECIPIENTS", 422, "provider_error", false],
    ["TOO_MANY_RECIPIENTS", 422, "provider_error", false],
    ["IP_WHITELIST_REQUIRED", 403, "provider_error", false],
    ["BATCH_NOT_FOUND", 404, "provider_error", false],
    ["NOT_FOUND", 404, "provider_error", false],
    ["METHOD_NOT_ALLOWED", 405, "provider_error", false],
    ["SOMETHING_NEW", 418, "provider_error", false],
  ];

  for (const [code, status, expected, retryable] of table) {
    it(`${code} (HTTP ${status}) → ${expected}, retryable ${retryable}`, async () => {
      const text = `vendor says ${code.toLowerCase()}`;
      respondWith({ body: rejected(code, text), status });
      const error = await sendError(ENV, message());

      assert.equal(error.code, expected);
      assert.equal(error.retryable, retryable);
      assert.equal(error.providerCode, code);
      assert.match(error.message, new RegExp(text));
    });
  }

  it("throws on an HTTP 200 that carries success: false", async () => {
    respondWith(ok(rejected("INVALID_API_KEY", "Invalid API key")));
    const error = await sendError(ENV, message());
    assert.equal(error.code, "account_error");
    assert.equal(error.providerCode, "INVALID_API_KEY");
  });

  it("uses the HTTP status as providerCode when the error body has no code", async () => {
    respondWith({
      body: { success: false, error: { message: "x" } },
      status: 422,
    });
    const error = await sendError(ENV, message());
    assert.equal(error.code, "provider_error");
    assert.equal(error.retryable, false);
    assert.equal(error.providerCode, "422");
  });

  it("does not retry a JSON HTTP 500 with no error code", async () => {
    respondWith({ body: { success: false }, status: 500 });
    const error = await sendError(ENV, message());
    assert.equal(error.code, "provider_error");
    assert.equal(error.retryable, false);
    assert.equal(error.providerCode, "500");
    assert.match(error.message, /no error code/);
  });

  it("throws provider_error, not retryable, on a 2xx body without success: true", async () => {
    respondWith(ok({ data: { message_id: 1 } }));
    const error = await sendError(ENV, message());
    assert.equal(error.code, "provider_error");
    assert.equal(error.retryable, false);
    assert.equal(error.providerCode, "200");
  });

  it("throws provider_error when success is true but message_id is missing", async () => {
    respondWith(ok({ success: true, data: { status: "Pending" } }));
    const error = await sendError(ENV, message());
    assert.equal(error.code, "provider_error");
    assert.equal(error.retryable, false);
    assert.match(error.message, /message_id/);
  });

  it("stops at the first rejection, leaving earlier recipients sent", async () => {
    respondWith(
      ok(accepted(111)),
      { body: rejected("FLOOD_LIMIT", "Too many messages"), status: 429 },
      ok(accepted(333))
    );
    const error = await sendError(
      ENV,
      message({ to: ["+8801711111111", "+8801822222222", "+8801933333333"] })
    );
    assert.equal(error.code, "rate_limited");
    assert.equal(error.retryable, false);
    assert.equal(calls.length, 2);
  });
});

describe("bulksmsdhaka: transport failures", () => {
  it("does not retry a bare HTTP 500, naming the status", async () => {
    rawReply("Internal Server Error", 500);
    const error = await sendError(ENV, message());
    assert.equal(error.code, "provider_error");
    assert.equal(error.retryable, false);
    assert.equal(error.providerCode, "500");
    assert.match(error.message, /unreadable response \(HTTP 500\)/);
  });

  it("maps an HTTP 200 HTML page to provider_error, naming its first 200 characters", async () => {
    const page = `<html>\n  <body>${"x".repeat(500)}</body>\n</html>`;
    rawReply(page, 200);

    const error = await sendError(ENV, message());
    assert.equal(error.code, "provider_error");
    assert.equal(error.retryable, false);
    const extract = error.message.split("(HTTP 200): ")[1] ?? "";
    assert.equal(extract.length, 200);
    assert.ok(extract.startsWith("<html> <body>xxx"));
  });

  it("says the body was empty", async () => {
    rawReply("", 503);
    const error = await sendError(ENV, message());
    assert.match(error.message, /\(HTTP 503\): \(empty body\)/);
    assert.equal(error.retryable, false);
  });

  it("refuses a redirect instead of following it", async () => {
    globalThis.fetch = (() =>
      Promise.resolve(
        new Response(null, {
          status: 302,
          headers: { location: "https://elsewhere.example/api/v2/sms/send" },
        })
      )) as typeof fetch;

    const error = await sendError(ENV, message());
    assert.equal(error.code, "provider_error");
    assert.equal(error.retryable, false);
    assert.match(error.message, /redirect \(HTTP 302\)/);
  });

  it("maps a thrown fetch to provider_error, not retryable, with the cause", async () => {
    const failure = new TypeError("connection reset");
    globalThis.fetch = (() => Promise.reject(failure)) as typeof fetch;

    const error = await sendError(ENV, message());
    assert.equal(error.code, "provider_error");
    assert.equal(error.retryable, false);
    assert.equal(error.cause, failure);
  });

  it("maps a timeout to provider_error, not retryable", async () => {
    const abort = new DOMException("timed out", "TimeoutError");
    globalThis.fetch = (() => Promise.reject(abort)) as typeof fetch;

    const error = await sendError(ENV, message());
    assert.equal(error.code, "provider_error");
    assert.equal(error.retryable, false);
    assert.match(error.message, /timed out/);
    assert.equal(error.cause, abort);
  });
});
