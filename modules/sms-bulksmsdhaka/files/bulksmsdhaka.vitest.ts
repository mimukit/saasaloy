// Tests for the Bulk SMS Dhaka provider.
//
// `fetch` is stubbed, so nothing touches the network.
//
// The code table below is transcribed from https://bulksmsdhaka.net/developers/v2 (read
// 2026-12-06).

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bulksmsdhaka } from "./bulksmsdhaka";
import { SmsError } from "../provider";
import type { ResolvedSmsMessage, SmsEnv, SmsErrorCode } from "../provider";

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
    expect.assert(
      error instanceof SmsError,
      `expected SmsError, got ${String(error)}`
    );

    return error;
  }

  expect.unreachable("expected send() to throw");
}

function rawReply(text: string, status: number): void {
  globalThis.fetch = (() =>
    Promise.resolve(new Response(text, { status }))) as typeof fetch;
}

describe("bulksmsdhaka: success", () => {
  it("is selected by the name `bulksmsdhaka`", () => {
    expect(bulksmsdhaka().name).toBe("bulksmsdhaka");
  });

  it("returns an integer message_id as a string messageId", async () => {
    respondWith(ok(accepted(98_765)));
    const result = await bulksmsdhaka().send(ENV, message());

    expect(result).toStrictEqual({ messageId: "98765" });
  });

  it("accepts success whatever data.status holds", async () => {
    respondWith(ok(accepted(5, "Failed")));
    const result = await bulksmsdhaka().send(ENV, message());

    expect(result).toStrictEqual({ messageId: "5" });
  });

  it("posts JSON with a Bearer header, no key in the URL or body, and to without the +", async () => {
    await bulksmsdhaka().send(ENV, message());

    expect(calls).toHaveLength(1);

    const [call] = calls;

    expect.assert(call);

    expect(call.url).toBe("https://bulksmsdhaka.net/api/v2/sms/send");
    expect(call.url.includes("secret-key")).toBeFalsy();
    expect(call.url.includes("?")).toBeFalsy();
    expect(call.init.method).toBe("POST");
    expect(call.headers.get("authorization")).toBe("Bearer secret-key");
    expect(call.headers.get("content-type")).toBe("application/json");
    expect(call.headers.get("accept")).toBe("application/json");
    // Workers reject `redirect: "error"`, so the provider must ask for `"manual"`.
    expect(call.init.redirect).toBe("manual");
    expect.assert(call.init.signal instanceof AbortSignal);
    expect(call.body).toStrictEqual({
      to: "8801712345678",
      sender_id: "ACME",
      message: "Your code is 123456",
    });
    expect(JSON.stringify(call.body).includes("secret-key")).toBeFalsy();
  });

  it("honors BULKSMSDHAKA_API_URL, trailing slash and all", async () => {
    await bulksmsdhaka().send(
      { ...ENV, BULKSMSDHAKA_API_URL: "https://relay.example.com/" },
      message()
    );

    expect(calls[0]?.url).toBe("https://relay.example.com/api/v2/sms/send");
  });

  it("sends one request per recipient and returns the first id", async () => {
    respondWith(ok(accepted(111)), ok(accepted(222)));
    const result = await bulksmsdhaka().send(
      ENV,
      message({ to: ["+8801711111111", "+8801822222222"] })
    );

    expect(calls.map((call) => call.body.to)).toStrictEqual([
      "8801711111111",
      "8801822222222",
    ]);
    expect(result).toStrictEqual({ messageId: "111" });
  });
});

describe("bulksmsdhaka: refused before any request", () => {
  it("throws provider_error when the API key is missing", async () => {
    const error = await sendError(
      { ...ENV, BULKSMSDHAKA_API_KEY: undefined },
      message()
    );

    expect(error.code).toBe("provider_error");
    expect(error.retryable).toBeFalsy();
    expect(calls).toHaveLength(0);
  });

  it("throws provider_error when the API key is blank", async () => {
    const error = await sendError(
      { ...ENV, BULKSMSDHAKA_API_KEY: "" },
      message()
    );

    expect(error.code).toBe("provider_error");
    expect(calls).toHaveLength(0);
  });

  it("throws invalid_message when there is no sender", async () => {
    const error = await sendError(ENV, message({ from: undefined }));

    expect(error.code).toBe("invalid_message");
    expect(error.retryable).toBeFalsy();
    expect(calls).toHaveLength(0);
  });

  it("throws invalid_number for a non-+880 recipient anywhere in to[]", async () => {
    const error = await sendError(
      ENV,
      message({ to: ["+8801711111111", "+14155550123"] })
    );

    expect(error.code).toBe("invalid_number");
    expect(error.retryable).toBeFalsy();
    expect(error.message).toMatch(/\+14155550123/);
    expect(calls).toHaveLength(0);
  });

  it("throws invalid_number for a +880 number with the wrong length", async () => {
    const error = await sendError(ENV, message({ to: ["+880171"] }));

    expect(error.code).toBe("invalid_number");
    expect(calls).toHaveLength(0);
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

      expect(error.code).toBe(expected);
      expect(error.retryable).toBe(retryable);
      expect(error.providerCode).toBe(code);
      expect(error.message).toMatch(new RegExp(text));
    });
  }

  it("throws on an HTTP 200 that carries success: false", async () => {
    respondWith(ok(rejected("INVALID_API_KEY", "Invalid API key")));
    const error = await sendError(ENV, message());

    expect(error.code).toBe("account_error");
    expect(error.providerCode).toBe("INVALID_API_KEY");
  });

  it("uses the HTTP status as providerCode when the error body has no code", async () => {
    respondWith({
      body: { success: false, error: { message: "x" } },
      status: 422,
    });
    const error = await sendError(ENV, message());

    expect(error.code).toBe("provider_error");
    expect(error.retryable).toBeFalsy();
    expect(error.providerCode).toBe("422");
  });

  it("does not retry a JSON HTTP 500 with no error code", async () => {
    respondWith({ body: { success: false }, status: 500 });
    const error = await sendError(ENV, message());

    expect(error.code).toBe("provider_error");
    expect(error.retryable).toBeFalsy();
    expect(error.providerCode).toBe("500");
    expect(error.message).toMatch(/no error code/);
  });

  it("throws provider_error, not retryable, on a 2xx body without success: true", async () => {
    respondWith(ok({ data: { message_id: 1 } }));
    const error = await sendError(ENV, message());

    expect(error.code).toBe("provider_error");
    expect(error.retryable).toBeFalsy();
    expect(error.providerCode).toBe("200");
  });

  it("throws provider_error when success is true but message_id is missing", async () => {
    respondWith(ok({ success: true, data: { status: "Pending" } }));
    const error = await sendError(ENV, message());

    expect(error.code).toBe("provider_error");
    expect(error.retryable).toBeFalsy();
    expect(error.message).toMatch(/message_id/);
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

    expect(error.code).toBe("rate_limited");
    expect(error.retryable).toBeFalsy();
    expect(calls).toHaveLength(2);
  });
});

describe("bulksmsdhaka: transport failures", () => {
  it("does not retry a bare HTTP 500, naming the status", async () => {
    rawReply("Internal Server Error", 500);
    const error = await sendError(ENV, message());

    expect(error.code).toBe("provider_error");
    expect(error.retryable).toBeFalsy();
    expect(error.providerCode).toBe("500");
    expect(error.message).toMatch(/unreadable response \(HTTP 500\)/);
  });

  it("maps an HTTP 200 HTML page to provider_error, naming its first 200 characters", async () => {
    const page = `<html>\n  <body>${"x".repeat(500)}</body>\n</html>`;
    rawReply(page, 200);

    const error = await sendError(ENV, message());

    expect(error.code).toBe("provider_error");
    expect(error.retryable).toBeFalsy();

    const extract = error.message.split("(HTTP 200): ")[1] ?? "";

    expect(extract).toHaveLength(200);
    expect(extract.startsWith("<html> <body>xxx")).toBeTruthy();
  });

  it("says the body was empty", async () => {
    rawReply("", 503);
    const error = await sendError(ENV, message());

    expect(error.message).toMatch(/\(HTTP 503\): \(empty body\)/);
    expect(error.retryable).toBeFalsy();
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

    expect(error.code).toBe("provider_error");
    expect(error.retryable).toBeFalsy();
    expect(error.message).toMatch(/redirect \(HTTP 302\)/);
  });

  it("maps a thrown fetch to provider_error, not retryable, with the cause", async () => {
    const failure = new TypeError("connection reset");
    globalThis.fetch = (() => Promise.reject(failure)) as typeof fetch;

    const error = await sendError(ENV, message());

    expect(error.code).toBe("provider_error");
    expect(error.retryable).toBeFalsy();
    expect(error.cause).toBe(failure);
  });

  it("maps a timeout to provider_error, not retryable", async () => {
    const abort = new DOMException("timed out", "TimeoutError");
    globalThis.fetch = (() => Promise.reject(abort)) as typeof fetch;

    const error = await sendError(ENV, message());

    expect(error.code).toBe("provider_error");
    expect(error.retryable).toBeFalsy();
    expect(error.message).toMatch(/timed out/);
    expect(error.cause).toBe(abort);
  });
});
