// Tests for the White Info BD provider.
//
// `fetch` is stubbed, so nothing touches the network.
//
// The code table below is transcribed from https://sms.whiteinfobd.com/docs (read
// 2026-12-06).

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { whiteinfobd } from "./whiteinfobd";
import { SmsError } from "../provider";
import type { ResolvedSmsMessage, SmsEnv, SmsErrorCode } from "../provider";

const ENV: SmsEnv = {
  SMS_PROVIDER: "whiteinfobd",
  WHITEINFOBD_API_KEY: "secret-key",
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

const ACCEPTED = {
  status: "processing",
  code: 1000,
  message: "Message queued",
  message_id: "msg_111",
  batch_id: "batch_1",
  approval: "approved",
  recipients: 1,
  scheduled_at: null,
};

const realFetch = globalThis.fetch;
let calls: Call[];
let replies: Reply[];

function respondWith(...bodies: unknown[]): void {
  replies = bodies.map((body) => ({ body, status: 200 }));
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
    const next = replies.shift() ?? { body: ACCEPTED, status: 200 };
    return Promise.resolve(Response.json(next.body, { status: next.status }));
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

function rejected(code: number | string, text: string) {
  return { status: "error", code, message: text };
}

async function sendError(
  env: SmsEnv,
  msg: ResolvedSmsMessage
): Promise<SmsError> {
  try {
    await whiteinfobd().send(env, msg);
  } catch (error) {
    expect.assert(
      error instanceof SmsError,
      `expected SmsError, got ${String(error)}`
    );

    return error;
  }

  expect.unreachable("expected send() to throw");
}

describe("whiteinfobd: success", () => {
  it("is selected by the name `whiteinfobd`", () => {
    expect(whiteinfobd().name).toBe("whiteinfobd");
  });

  it("returns message_id as messageId on code 1000", async () => {
    const result = await whiteinfobd().send(ENV, message());

    expect(result).toStrictEqual({ messageId: "msg_111" });
  });

  it("succeeds on code 1000 whatever approval holds", async () => {
    respondWith({ ...ACCEPTED, approval: "pending" });
    const result = await whiteinfobd().send(ENV, message());

    expect(result).toStrictEqual({ messageId: "msg_111" });
  });

  it("accepts code 1000 as a numeric string and a numeric message_id", async () => {
    respondWith({ code: "1000", message_id: 4242 });
    const result = await whiteinfobd().send(ENV, message());

    expect(result).toStrictEqual({ messageId: "4242" });
  });

  it("posts JSON with a Bearer header, no key in the URL, and numbers without the +", async () => {
    await whiteinfobd().send(ENV, message());

    expect(calls).toHaveLength(1);

    const [call] = calls;

    expect.assert(call);

    expect(call.url).toBe("https://sms.whiteinfobd.com/api/v1/messages");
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
      sender_id: "ACME",
      numbers: "8801712345678",
      body: "Your code is 123456",
    });
    expect(JSON.stringify(call.body).includes("secret-key")).toBeFalsy();
  });

  it("honors WHITEINFOBD_API_URL, trailing slash and all", async () => {
    await whiteinfobd().send(
      { ...ENV, WHITEINFOBD_API_URL: "https://relay.example.com/" },
      message()
    );

    expect(calls[0]?.url).toBe("https://relay.example.com/api/v1/messages");
  });

  it("sends one request per recipient and returns the first id", async () => {
    respondWith(
      { code: 1000, message_id: "111" },
      { code: 1000, message_id: "222" }
    );
    const result = await whiteinfobd().send(
      ENV,
      message({ to: ["+8801711111111", "+8801822222222"] })
    );

    expect(calls.map((call) => call.body.numbers)).toStrictEqual([
      "8801711111111",
      "8801822222222",
    ]);
    expect(result).toStrictEqual({ messageId: "111" });
  });
});

describe("whiteinfobd: refused before any request", () => {
  it("throws provider_error when the API key is missing", async () => {
    const error = await sendError(
      { ...ENV, WHITEINFOBD_API_KEY: undefined },
      message()
    );

    expect(error.code).toBe("provider_error");
    expect(error.retryable).toBeFalsy();
    expect(calls).toHaveLength(0);
  });

  it("throws provider_error when the API key is blank", async () => {
    const error = await sendError(
      { ...ENV, WHITEINFOBD_API_KEY: "" },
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

describe("whiteinfobd: rejections", () => {
  // Every documented error code, plus a sample undocumented one.
  const table: [number, string, SmsErrorCode][] = [
    [2001, "No API key passed", "account_error"],
    [2002, "API key invalid or expired", "account_error"],
    [2003, "IP not whitelisted", "account_error"],
    [2004, "Required parameter missing", "provider_error"],
    [2005, "Sender ID not approved", "account_error"],
    [2006, "Recipient number invalid", "invalid_number"],
    [3000, "Insufficient balance", "account_error"],
    [1002, "Query processed", "provider_error"],
    [9999, "Something new", "provider_error"],
  ];

  for (const [code, text, expected] of table) {
    it(`code ${code} (${text}) → ${expected}, not retryable`, async () => {
      respondWith(rejected(code, text));
      const error = await sendError(ENV, message());

      expect(error.code).toBe(expected);
      expect(error.retryable).toBeFalsy();
      expect(error.providerCode).toBe(String(code));
      expect(error.message).toMatch(new RegExp(text));
    });
  }

  it("throws on an HTTP 200 that carries an error code", async () => {
    replies = [{ body: rejected(2002, "API key invalid"), status: 200 }];
    const error = await sendError(ENV, message());

    expect(error.code).toBe("account_error");
    expect(error.providerCode).toBe("2002");
  });

  it("does not throw on an HTTP 4xx that carries code 1000", async () => {
    replies = [{ body: { code: 1000, message_id: "m4" }, status: 422 }];
    const result = await whiteinfobd().send(ENV, message());

    expect(result).toStrictEqual({ messageId: "m4" });
  });

  it("throws provider_error, not retryable, when the body has no code", async () => {
    respondWith({ status: "processing" });
    const error = await sendError(ENV, message());

    expect(error.code).toBe("provider_error");
    expect(error.retryable).toBeFalsy();
    expect(error.providerCode).toBeUndefined();
    expect(error.message).toMatch(/no code/);
  });

  it("throws provider_error, not retryable, when the code is not numeric", async () => {
    respondWith({ code: "ok", message: "weird" });
    const error = await sendError(ENV, message());

    expect(error.code).toBe("provider_error");
    expect(error.retryable).toBeFalsy();
  });

  it("throws provider_error when code is 1000 but message_id is missing", async () => {
    respondWith({ code: 1000 });
    const error = await sendError(ENV, message());

    expect(error.code).toBe("provider_error");
    expect(error.retryable).toBeFalsy();
    expect(error.message).toMatch(/message_id/);
  });

  it("stops at the first rejection, leaving earlier recipients sent", async () => {
    respondWith(
      { code: 1000, message_id: "111" },
      rejected(2006, "Recipient number invalid"),
      { code: 1000, message_id: "333" }
    );
    const error = await sendError(
      ENV,
      message({ to: ["+8801711111111", "+8801822222222", "+8801933333333"] })
    );

    expect(error.code).toBe("invalid_number");
    expect(calls).toHaveLength(2);
  });
});

describe("whiteinfobd: transport failures", () => {
  it("maps a non-JSON body to provider_error, not retryable, naming the HTTP status", async () => {
    globalThis.fetch = (() =>
      Promise.resolve(
        new Response("<html>Bad Gateway</html>", { status: 502 })
      )) as typeof fetch;

    const error = await sendError(ENV, message());

    expect(error.code).toBe("provider_error");
    expect(error.retryable).toBeFalsy();
    expect(error.message).toMatch(/unreadable response \(HTTP 502\)/);
    expect(error.message).toMatch(/<html>Bad Gateway<\/html>/);
  });

  it("keeps only the first 200 characters of a long body, whitespace collapsed", async () => {
    const page = `<html>\n  <body>${"x".repeat(500)}</body>\n</html>`;
    globalThis.fetch = (() =>
      Promise.resolve(new Response(page, { status: 500 }))) as typeof fetch;

    const error = await sendError(ENV, message());
    const extract = error.message.split("(HTTP 500): ")[1] ?? "";

    expect(extract).toHaveLength(200);
    expect(extract.startsWith("<html> <body>xxx")).toBeTruthy();
    expect(error.retryable).toBeFalsy();
  });

  it("says the body was empty", async () => {
    globalThis.fetch = (() =>
      Promise.resolve(new Response("", { status: 503 }))) as typeof fetch;

    const error = await sendError(ENV, message());

    expect(error.message).toMatch(/\(HTTP 503\): \(empty body\)/);
    expect(error.retryable).toBeFalsy();
  });

  it("refuses a redirect instead of following it", async () => {
    globalThis.fetch = (() =>
      Promise.resolve(
        new Response(null, {
          status: 302,
          headers: { location: "https://elsewhere.example/api/v1/messages" },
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
