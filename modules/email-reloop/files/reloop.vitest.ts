import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { reloop } from "./reloop";
import { EmailError } from "../provider";
import type {
  EmailEnv,
  EmailErrorCode,
  ResolvedEmailMessage,
} from "../provider";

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
    expect.assert(error instanceof EmailError, "send threw a non-EmailError");

    return error;
  }

  expect.unreachable("send resolved, but a rejection was expected");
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

  expect(error.code).toBe(expected);
  expect(error.retryable).toBe(retryable);
  expect(error.providerCode).toBe(code ?? String(status));
  expect(error.message).toBe("reloop: rejected");
  expect(calls).toHaveLength(1);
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

    expect(error.code).toBe("too_large");
    expect(error.providerCode).toBe("payload_too_large");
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

    expect(error.message).toBe(
      "reloop: Invalid request — reply_to: must be on the from domain; to.0: Invalid email"
    );
  });

  it("reads the same fields nested under an error key", async () => {
    respondWith(429, { error: { code: "rate_limited", message: "slow down" } });
    const error = await sendError();

    expect(error.providerCode).toBe("rate_limited");
    expect(error.message).toMatch(/slow down/);
  });

  it("tolerates a non-JSON error body and names the status", async () => {
    next = () =>
      Promise.resolve(
        new Response("<html>Bad Gateway</html>", { status: 502 })
      );
    const error = await sendError();

    expect(error.code).toBe("provider_error");
    expect(error.retryable).toBeTruthy();
    expect(error.providerCode).toBe("502");
    expect(error.message).toMatch(/HTTP 502/);
  });
});

describe("reloop: request failures", () => {
  it("maps a fetch that rejects to a retryable provider_error, once", async () => {
    const cause = new TypeError("fetch failed");
    next = () => Promise.reject(cause);
    const error = await sendError();

    expect(error.code).toBe("provider_error");
    expect(error.retryable).toBeTruthy();
    expect(error.cause).toBe(cause);
    expect(error.message).toMatch(/request failed/);
    expect(calls).toHaveLength(1);
  });

  it("names a timeout apart from other failures", async () => {
    next = () => Promise.reject(new DOMException("timed out", "TimeoutError"));
    const error = await sendError();

    expect(error.retryable).toBeTruthy();
    expect(error.message).toMatch(/timed out/);
  });

  it("throws before the request when RELOOP_API_KEY is unset", async () => {
    const error = await sendError({ EMAIL_PROVIDER: "reloop" });

    expect(error.code).toBe("provider_error");
    expect(error.message).toMatch(/RELOOP_API_KEY/);
    expect(calls).toHaveLength(0);
  });

  it("refuses a plain-HTTP RELOOP_API_URL that is not loopback", async () => {
    const error = await sendError({
      ...ENV,
      RELOOP_API_URL: "http://reloop.example.com",
    });

    expect(error.code).toBe("provider_error");
    expect(error.message).toMatch(/must use HTTPS/);
    expect(calls).toHaveLength(0);
  });

  it("refuses a RELOOP_API_URL that is not a URL", async () => {
    const error = await sendError({ ...ENV, RELOOP_API_URL: "reloop.sh" });

    expect(error.message).toMatch(/not a valid URL/);
    expect(calls).toHaveLength(0);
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

    expect(result.messageId).toBe("log_1");
    expect(calls[0]?.url).toBe("https://reloop.sh/api/mail/v1/send");

    const { init = {} } = calls[0] ?? {};

    expect(init.method).toBe("POST");
    expect(init.redirect).toBe("manual");
    expect.assert(init.signal instanceof AbortSignal);
    expect(init.headers).toStrictEqual({
      "x-api-key": "rl_test",
      "content-type": "application/json",
    });
    expect(JSON.parse(String(init.body))).toStrictEqual({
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

    expect("reply_to" in JSON.parse(String(calls[0]?.init.body))).toBeFalsy();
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

    expect(calls[0]?.url).toBe("https://mail.example.com/api/mail/v1/send");
    expect(calls[1]?.url).toBe("http://localhost:3000/api/mail/v1/send");
  });

  it("throws, not retryable, when a 2xx carries no id, even with a messageId", async () => {
    respondWith(200, { success: true, messageId: "<abc@reloop.sh>" });
    const error = await sendError();

    expect(error.code).toBe("provider_error");
    expect(error.retryable).toBeFalsy();
  });
});

const KEY = "order-7-shipped";

async function keyedError(key = KEY): Promise<EmailError> {
  try {
    await reloop().send(ENV, { ...MESSAGE, idempotencyKey: key });
  } catch (error) {
    expect.assert(error instanceof EmailError, "send threw a non-EmailError");

    return error;
  }

  expect.unreachable("send resolved, but a rejection was expected");
}

async function expectKeyRefused(key: string): Promise<void> {
  const error = await keyedError(key);

  expect(error.code).toBe("invalid_message");
  expect(error.retryable).toBeFalsy();
  expect(calls).toHaveLength(0);
}

function sentKey(call = 0): string | null {
  return new Headers(calls[call]?.init.headers).get("idempotency-key");
}

/** The vendor's documented contract: one delivery per key, and the first response replayed. */
function vendorThatDeduplicates() {
  const deliveries: string[] = [];
  const seen = new Map<string, string>();
  return {
    deliveries,
    accept(): Response {
      const init: RequestInit = calls.at(-1)?.init ?? {};
      const key = new Headers(init.headers).get("idempotency-key");
      const body = String(init.body);
      const first = key === null ? undefined : seen.get(key);
      if (first !== undefined && first !== body) {
        return Response.json(
          { code: "idempotency_key_reused", message: "changed" },
          { status: 422 }
        );
      }
      if (first === undefined) {
        deliveries.push(body);
      }
      if (key !== null) {
        seen.set(key, body);
      }
      return Response.json({ id: "log_1", messageId: "<smtp>" });
    },
  };
}

describe("reloop: idempotency key", () => {
  it("sends the caller's key in the Idempotency-Key header, and not in the body", async () => {
    respondWith(200, { id: "log_1", messageId: "<smtp>" });
    await reloop().send(ENV, { ...MESSAGE, idempotencyKey: KEY });

    expect(sentKey()).toBe(KEY);
    expect(String(calls[0]?.init.body).includes(KEY)).toBeFalsy();
  });

  it("sends no header when the caller gives no key", async () => {
    respondWith(200, { id: "log_1", messageId: "<smtp>" });
    await reloop().send(ENV, MESSAGE);

    expect(sentKey()).toBeNull();
  });

  it("delivers once when a send that timed out after acceptance is retried with its key", async () => {
    const vendor = vendorThatDeduplicates();
    next = () => {
      vendor.accept();
      return Promise.reject(new DOMException("timed out", "TimeoutError"));
    };
    const error = await keyedError();

    expect(error.retryable).toBeTruthy();

    next = () => Promise.resolve(vendor.accept());
    const result = await reloop().send(ENV, {
      ...MESSAGE,
      idempotencyKey: KEY,
    });

    expect(result.messageId).toBe("log_1");
    expect(vendor.deliveries).toHaveLength(1);
  });

  it("reports a key reused for another message as invalid_message", async () => {
    const vendor = vendorThatDeduplicates();
    next = () => Promise.resolve(vendor.accept());
    await reloop().send(ENV, {
      ...MESSAGE,
      idempotencyKey: KEY,
      subject: "First",
    });
    const error = await keyedError();

    expect(error.code).toBe("invalid_message");
    expect(error.retryable).toBeFalsy();
    expect(vendor.deliveries).toHaveLength(1);
  });

  for (const { status, code, expected, retryable } of [
    {
      status: 400,
      code: "invalid_idempotency_key",
      expected: "invalid_message",
      retryable: false,
    },
    {
      status: 422,
      code: "idempotency_key_reused",
      expected: "invalid_message",
      retryable: false,
    },
    {
      status: 409,
      code: "idempotency_in_progress",
      expected: "provider_error",
      retryable: true,
    },
    {
      status: 409,
      code: "conflict",
      expected: "provider_error",
      retryable: false,
    },
    {
      status: 422,
      code: "validation_error",
      expected: "provider_error",
      retryable: false,
    },
  ] as const) {
    it(`maps ${status} ${code} to ${expected}, retryable ${retryable}`, async () => {
      respondWith(status, { code, message: "rejected" });
      const error = await keyedError();

      expect(error.code).toBe(expected);
      expect(error.retryable).toBe(retryable);
      expect(error.providerCode).toBe(code);
    });
  }

  it("makes an unreadable 2xx retryable only with a caller key", async () => {
    respondWith(200, {});

    await expect(keyedError()).resolves.toHaveProperty("retryable", true);
    await expect(sendError()).resolves.toHaveProperty("retryable", false);
  });

  it("accepts a key at the vendor cap", async () => {
    respondWith(200, { id: "log_1", messageId: "<smtp>" });
    const key = "k".repeat(500);
    await reloop().send(ENV, { ...MESSAGE, idempotencyKey: key });

    expect(sentKey()).toBe(key);
  });

  for (const [why, key] of [
    ["longer than the vendor cap", "k".repeat(501)],
    ["not printable ASCII", "order-৭"],
    ["a line break", "order\n7"],
  ] as const) {
    it(`refuses a key that is ${why} before the request`, () =>
      expectKeyRefused(key));
  }
});

async function expectRedirectRefused(status: number): Promise<void> {
  next = () =>
    Promise.resolve(
      new Response(null, {
        status,
        headers: { location: "https://other-host.test/steal" },
      })
    );
  const error = await sendError();

  expect(error.code).toBe("provider_error");
  expect(error.retryable).toBeFalsy();
  expect(error.providerCode).toBe(String(status));
  expect(error.message).toBe(`reloop: refused redirect (HTTP ${status})`);
  expect(calls).toHaveLength(1);
  // Workers throw on `redirect: "error"`, so the provider must ask for "manual".
  expect(calls[0]?.init.redirect).toBe("manual");
}

describe("reloop: redirects", () => {
  for (const status of [301, 302, 307, 308]) {
    it(`refuses a ${status}, not retryable, and names the status`, () =>
      expectRedirectRefused(status));
  }
});
