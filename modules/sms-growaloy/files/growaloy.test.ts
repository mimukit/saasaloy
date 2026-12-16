// Tests for the Growaloy provider. Repo-only: the descriptor does not ship this file, and it runs
// on `node:test` via `pnpm test:modules`.
//
// `fetch` is stubbed, so nothing touches the network. `../provider` resolves through the shim
// beside this module to the real `packages/sms` contract, so `SmsError`'s retryable coercion is
// the one a deployed Worker gets.
//
// The error table below is transcribed from https://growaloy.com/docs/sms/errors.md (read
// 2026-12-16) and plan 0140's error map.

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { growaloy } from "./growaloy.ts";
import { SmsError } from "../provider.ts";
import type { ResolvedSmsMessage, SmsEnv, SmsErrorCode } from "../provider.ts";

const ENV: SmsEnv = {
  SMS_PROVIDER: "growaloy",
  GROWALOY_API_KEY: "secret-key",
};

const BODY = "Your code is 123456";
const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/;

function message(
  overrides: Partial<ResolvedSmsMessage> = {}
): ResolvedSmsMessage {
  return {
    to: ["+8801712345678"],
    body: BODY,
    estimatedSegments: 1,
    ...overrides,
  };
}

function sentMessage(id: string, to: string, body = BODY) {
  return {
    id,
    to,
    body,
    status: "queued",
    segments: 1,
    encoding: "gsm7",
    cost: 35,
  };
}

function created(
  ids: string[] = ["msg_1"],
  to: string[] = ["+8801712345678"],
  extra: Record<string, unknown> = {}
) {
  return {
    messages: ids.map((id, i) => sentMessage(id, to[i] ?? to[0] ?? "")),
    replayed: false,
    skipped: [],
    ...extra,
  };
}

function failure(code: string, text: string) {
  return { error: { code, message: text } };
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

const realFetch = globalThis.fetch;
let calls: Call[];
let replies: Reply[];

function respondWith(...replyList: Reply[]): void {
  replies = replyList;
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
    const next = replies.shift() ?? { body: created(), status: 201 };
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
    await growaloy().send(env, msg);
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
  globalThis.fetch = ((input: RequestInfo | URL, init: RequestInit = {}) => {
    calls.push({
      url: String(input),
      init,
      headers: new Headers(init.headers),
      body: {},
    });
    return Promise.resolve(new Response(text, { status }));
  }) as typeof fetch;
}

function rejectFetch(thrown: unknown): void {
  globalThis.fetch = (() => Promise.reject(thrown)) as typeof fetch;
}

/** Read through a function, so a test built in a loop holds no reference to `calls`. */
function requestCount(): number {
  return calls.length;
}

describe("growaloy: success", () => {
  it("is selected by the name `growaloy`", () => {
    assert.equal(growaloy().name, "growaloy");
  });

  it("returns the first messages[].id on a 201", async () => {
    respondWith({ body: created(["msg_1"]), status: 201 });
    const result = await growaloy().send(ENV, message());
    assert.deepEqual(result, { messageId: "msg_1" });
  });

  it("returns the first messages[].id on a 200 replay with the same body and recipients", async () => {
    respondWith({
      body: created(["msg_1"], ["+8801712345678"], { replayed: true }),
      status: 200,
    });
    const result = await growaloy().send(
      ENV,
      message({ idempotencyKey: "otp-1" })
    );
    assert.deepEqual(result, { messageId: "msg_1" });
  });

  it("posts exactly { to, body } with Bearer and Idempotency-Key headers", async () => {
    await growaloy().send(ENV, message({ idempotencyKey: "order-7-shipped" }));

    assert.equal(calls.length, 1);
    const [call] = calls;
    assert.equal(call.url, "https://api.growaloy.com/v1/messages");
    assert.ok(!call.url.includes("secret-key"));
    assert.equal(call.init.method, "POST");
    assert.equal(call.headers.get("authorization"), "Bearer secret-key");
    assert.equal(call.headers.get("idempotency-key"), "order-7-shipped");
    assert.equal(call.headers.get("content-type"), "application/json");
    assert.equal(call.headers.get("accept"), "application/json");
    // Workers reject `redirect: "error"`, so the provider must ask for `"manual"`.
    assert.equal(call.init.redirect, "manual");
    assert.ok(call.init.signal instanceof AbortSignal);
    assert.deepEqual(call.body, { to: ["+8801712345678"], body: BODY });
  });

  it("honors GROWALOY_API_URL, trailing slash and all", async () => {
    await growaloy().send(
      { ...ENV, GROWALOY_API_URL: "https://test.growaloy.example/" },
      message()
    );
    assert.equal(calls[0].url, "https://test.growaloy.example/v1/messages");
  });

  it("sends the caller key verbatim", async () => {
    await growaloy().send(
      ENV,
      message({ idempotencyKey: " Key With Spaces " })
    );
    assert.equal(calls[0].headers.get("idempotency-key"), "Key With Spaces");
    // `Headers` trims surrounding whitespace by the Fetch spec; the provider passed it as given.
    assert.equal(
      (calls[0].init.headers as Record<string, string>)["idempotency-key"],
      " Key With Spaces "
    );
  });

  it("makes a different UUID for each send that has no caller key", async () => {
    await growaloy().send(ENV, message());
    await growaloy().send(ENV, message());
    const first = calls[0].headers.get("idempotency-key") ?? "";
    const second = calls[1].headers.get("idempotency-key") ?? "";
    assert.match(first, UUID);
    assert.match(second, UUID);
    assert.notEqual(first, second);
  });

  it("sends the whole list in one request and returns the first id", async () => {
    const to = ["+8801711111111", "+8801822222222"];
    respondWith({ body: created(["msg_a", "msg_b"], to), status: 201 });
    const result = await growaloy().send(ENV, message({ to }));
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].body.to, to);
    assert.deepEqual(result, { messageId: "msg_a" });
  });

  it("returns the first id when some recipients were skipped", async () => {
    const to = ["+8801711111111", "+8801822222222"];
    respondWith({
      body: created(["msg_a"], ["+8801711111111"], {
        skipped: ["+8801822222222"],
      }),
      status: 201,
    });
    const result = await growaloy().send(ENV, message({ to }));
    assert.deepEqual(result, { messageId: "msg_a" });
  });

  it("never sends from or SMS_FROM", async () => {
    await growaloy().send(
      { ...ENV, SMS_FROM: "ACME" },
      message({ from: "OTHER" })
    );
    const raw = String(calls[0].init.body);
    assert.ok(!raw.includes("ACME"));
    assert.ok(!raw.includes("OTHER"));
    assert.deepEqual(Object.keys(calls[0].body).toSorted(), ["body", "to"]);
  });

  it("passes a body of exactly 1600 UTF-16 units, emoji included", async () => {
    await growaloy().send(ENV, message({ body: "😀".repeat(800) }));
    assert.equal(calls.length, 1);
  });
});

describe("growaloy: refused before any request", () => {
  const cases: [string, SmsEnv, Partial<ResolvedSmsMessage>, SmsErrorCode][] = [
    [
      "a missing API key",
      { ...ENV, GROWALOY_API_KEY: undefined },
      {},
      "provider_error",
    ],
    ["a blank API key", { ...ENV, GROWALOY_API_KEY: "" }, {}, "provider_error"],
    [
      "1001 recipients",
      ENV,
      { to: Array.from({ length: 1001 }, () => "+8801712345678") },
      "invalid_message",
    ],
    [
      "a 129-character key",
      ENV,
      { idempotencyKey: "k".repeat(129) },
      "invalid_message",
    ],
    [
      "a body of 1601 ASCII characters",
      ENV,
      { body: "a".repeat(1601) },
      "message_too_long",
    ],
    [
      "a body of 1601 UTF-16 units with emoji",
      ENV,
      { body: `${"😀".repeat(800)}a` },
      "message_too_long",
    ],
    [
      "a non-+880 recipient anywhere in to[]",
      ENV,
      { to: ["+8801711111111", "+14155550123"] },
      "invalid_number",
    ],
    [
      "a +880 number with the wrong length",
      ENV,
      { to: ["+880171"] },
      "invalid_number",
    ],
  ];

  for (const [label, env, overrides, expected] of cases) {
    it(`${label} → ${expected}, not retryable`, async () => {
      const error = await sendError(env, message(overrides));
      assert.equal(error.code, expected);
      assert.equal(error.retryable, false);
      assert.equal(requestCount(), 0);
    });
  }

  it("accepts a 128-character key", async () => {
    await growaloy().send(ENV, message({ idempotencyKey: "k".repeat(128) }));
    assert.equal(calls.length, 1);
  });

  it("accepts exactly 1000 recipients", async () => {
    const to = Array.from(
      { length: 1000 },
      (_, i) => `+88017${String(i).padStart(8, "0")}`
    );
    respondWith({ body: created(["msg_1"], to), status: 201 });
    await growaloy().send(ENV, message({ to }));
    assert.equal(calls.length, 1);
  });
});

describe("growaloy: error map", () => {
  // [HTTP status, vendor code, expected code, retryable with a caller key, without one]
  const table: [number, string, SmsErrorCode, boolean, boolean][] = [
    [401, "unauthorized", "account_error", false, false],
    [402, "insufficient_balance", "account_error", false, false],
    [403, "forbidden", "account_error", false, false],
    [403, "verification_required", "account_error", false, false],
    [429, "rate_limited", "rate_limited", true, true],
    [500, "internal_error", "provider_error", true, false],
    [503, "service_unavailable", "provider_error", true, false],
    [400, "invalid_input", "provider_error", false, false],
    [403, "phone_required", "provider_error", false, false],
    [404, "not_found", "provider_error", false, false],
    [409, "conflict", "provider_error", false, false],
    [415, "unsupported_media_type", "provider_error", false, false],
    [422, "quiet_hours", "provider_error", false, false],
    [418, "something_new", "provider_error", false, false],
  ];

  for (const [status, code, expected, withKey, withoutKey] of table) {
    it(`${code} (HTTP ${status}) → ${expected}, retryable ${withKey} with a caller key, ${withoutKey} without`, async () => {
      const text = `vendor says ${code}`;

      respondWith({ body: failure(code, text), status });
      const keyed = await sendError(ENV, message({ idempotencyKey: "otp-1" }));
      assert.equal(keyed.code, expected);
      assert.equal(keyed.retryable, withKey);
      assert.equal(keyed.providerCode, code);
      assert.match(keyed.message, new RegExp(text));

      respondWith({ body: failure(code, text), status });
      const unkeyed = await sendError(ENV, message());
      assert.equal(unkeyed.code, expected);
      assert.equal(unkeyed.retryable, withoutKey);
      assert.equal(unkeyed.providerCode, code);
    });
  }

  it("uses the HTTP status as providerCode when the error body has no code", async () => {
    respondWith({ body: { error: { message: "x" } }, status: 422 });
    const error = await sendError(ENV, message({ idempotencyKey: "otp-1" }));
    assert.equal(error.code, "provider_error");
    assert.equal(error.retryable, false);
    assert.equal(error.providerCode, "422");
  });

  it("treats a 429 with no code as rate_limited", async () => {
    respondWith({ body: {}, status: 429 });
    const error = await sendError(ENV, message());
    assert.equal(error.code, "rate_limited");
    assert.equal(error.retryable, true);
    assert.equal(error.providerCode, "429");
  });

  it("throws provider_error, not retryable, on a 2xx with no messages list", async () => {
    respondWith({ body: { ok: true }, status: 201 });
    const error = await sendError(ENV, message({ idempotencyKey: "otp-1" }));
    assert.equal(error.code, "provider_error");
    assert.equal(error.retryable, false);
    assert.equal(error.providerCode, "201");
  });

  it("throws provider_error on a 202, even with a messages list", async () => {
    respondWith({ body: created(), status: 202 });
    const error = await sendError(ENV, message());
    assert.equal(error.code, "provider_error");
    assert.equal(error.retryable, false);
  });

  it("throws provider_error when the first message has no id", async () => {
    respondWith({
      body: { messages: [{ to: "+8801712345678" }], replayed: false },
      status: 201,
    });
    const error = await sendError(ENV, message());
    assert.equal(error.code, "provider_error");
    assert.equal(error.retryable, false);
    assert.match(error.message, /no id/);
  });

  it("throws opted_out when every recipient was skipped", async () => {
    respondWith({
      body: { messages: [], replayed: false, skipped: ["+8801712345678"] },
      status: 201,
    });
    const error = await sendError(ENV, message({ idempotencyKey: "otp-1" }));
    assert.equal(error.code, "opted_out");
    assert.equal(error.retryable, false);
    assert.equal(error.providerCode, "skipped");
  });

  it("reads a skipped entry that is an object with to", async () => {
    respondWith({
      body: {
        messages: [],
        replayed: false,
        skipped: [{ to: "+8801712345678", reason: "opted_out" }],
      },
      status: 201,
    });
    const error = await sendError(ENV, message());
    assert.equal(error.code, "opted_out");
  });
});

describe("growaloy: ambiguous failures", () => {
  const ambiguous: [string, () => void][] = [
    [
      "a JSON 500",
      () =>
        respondWith({
          body: failure("internal_error", "Growaloy failed"),
          status: 500,
        }),
    ],
    [
      "a timeout",
      () => rejectFetch(new DOMException("timed out", "TimeoutError")),
    ],
    ["a network error", () => rejectFetch(new TypeError("connection reset"))],
    ["an HTML 502", () => rawReply("<html>Bad Gateway</html>", 502)],
    ["an empty 2xx body", () => rawReply("", 201)],
  ];

  for (const [label, arrange] of ambiguous) {
    it(`${label} is retryable with a caller key`, async () => {
      arrange();
      const error = await sendError(ENV, message({ idempotencyKey: "otp-1" }));
      assert.equal(error.code, "provider_error");
      assert.equal(error.retryable, true);
    });

    it(`${label} is not retryable without a caller key`, async () => {
      arrange();
      const error = await sendError(ENV, message());
      assert.equal(error.code, "provider_error");
      assert.equal(error.retryable, false);
    });
  }

  it("does not retry an unreadable 4xx body, even with a caller key", async () => {
    rawReply("<html>Not Found</html>", 404);
    const error = await sendError(ENV, message({ idempotencyKey: "otp-1" }));
    assert.equal(error.code, "provider_error");
    assert.equal(error.retryable, false);
    assert.equal(error.providerCode, "404");
  });

  it("treats an unreadable 429 as rate_limited", async () => {
    rawReply("Too Many Requests", 429);
    const error = await sendError(ENV, message());
    assert.equal(error.code, "rate_limited");
    assert.equal(error.retryable, true);
  });

  it("keeps a body read that fails mid-stream retryable only with a caller key", async () => {
    const cut = () => {
      globalThis.fetch = (() =>
        Promise.resolve(
          new Response(
            new ReadableStream({
              pull(controller) {
                controller.error(new DOMException("timed out", "TimeoutError"));
              },
            }),
            { status: 201 }
          )
        )) as typeof fetch;
    };

    cut();
    const keyed = await sendError(ENV, message({ idempotencyKey: "otp-1" }));
    assert.equal(keyed.code, "provider_error");
    assert.equal(keyed.retryable, true);

    cut();
    const unkeyed = await sendError(ENV, message());
    assert.equal(unkeyed.retryable, false);
  });

  it("names the status and the first 200 characters of an unreadable body", async () => {
    rawReply(`<html>\n  <body>${"x".repeat(500)}</body>\n</html>`, 502);
    const error = await sendError(ENV, message());
    assert.equal(error.providerCode, "502");
    const extract = error.message.split("(HTTP 502): ")[1] ?? "";
    assert.equal(extract.length, 200);
    assert.ok(extract.startsWith("<html> <body>xxx"));
  });

  it("names a timeout and keeps the cause", async () => {
    const abort = new DOMException("timed out", "TimeoutError");
    rejectFetch(abort);
    const error = await sendError(ENV, message());
    assert.match(error.message, /timed out/);
    assert.equal(error.cause, abort);
  });

  it("refuses a redirect, never retryable, even with a caller key", async () => {
    globalThis.fetch = (() =>
      Promise.resolve(
        new Response(null, {
          status: 302,
          headers: { location: "https://elsewhere.example/v1/messages" },
        })
      )) as typeof fetch;

    const error = await sendError(ENV, message({ idempotencyKey: "otp-1" }));
    assert.equal(error.code, "provider_error");
    assert.equal(error.retryable, false);
    assert.match(error.message, /redirect \(HTTP 302\)/);
  });
});

describe("growaloy: replay check", () => {
  it("throws invalid_message when the replayed body differs", async () => {
    respondWith({
      body: {
        messages: [
          sentMessage("msg_1", "+8801712345678", "Your code is 111111"),
        ],
        replayed: true,
        skipped: [],
      },
      status: 200,
    });
    const error = await sendError(ENV, message({ idempotencyKey: "otp-1" }));
    assert.equal(error.code, "invalid_message");
    assert.equal(error.retryable, false);
    assert.match(
      error.message,
      /idempotency key otp-1 was used for a different message/
    );
  });

  it("throws invalid_message when the replay lists a recipient that was not sent", async () => {
    respondWith({
      body: created(["msg_1"], ["+8801899999999"], { replayed: true }),
      status: 200,
    });
    const error = await sendError(ENV, message({ idempotencyKey: "otp-1" }));
    assert.equal(error.code, "invalid_message");
    assert.equal(error.retryable, false);
  });

  it("throws invalid_message when a sent recipient is in neither messages nor skipped", async () => {
    respondWith({
      body: created(["msg_1"], ["+8801711111111"], { replayed: true }),
      status: 200,
    });
    const error = await sendError(
      ENV,
      message({
        to: ["+8801711111111", "+8801822222222"],
        idempotencyKey: "otp-1",
      })
    );
    assert.equal(error.code, "invalid_message");
  });

  it("accepts a replay whose sent recipient is in skipped", async () => {
    respondWith({
      body: created(["msg_1"], ["+8801711111111"], {
        replayed: true,
        skipped: ["+8801822222222"],
      }),
      status: 200,
    });
    const result = await growaloy().send(
      ENV,
      message({
        to: ["+8801711111111", "+8801822222222"],
        idempotencyKey: "otp-1",
      })
    );
    assert.deepEqual(result, { messageId: "msg_1" });
  });
});
