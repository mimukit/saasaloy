// Tests for the Plunk provider's error mapping.
//
// `fetch` is stubbed, so nothing touches the network. The expected table pins the mapping
// in `plunk.ts` as it stands; it does not change it.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { plunk } from "./plunk";
import { EmailError } from "../provider";
import type {
  EmailEnv,
  EmailErrorCode,
  ResolvedEmailMessage,
} from "../provider";

const ENV: EmailEnv = { EMAIL_PROVIDER: "plunk", PLUNK_API_KEY: "sk_test" };

const MESSAGE: ResolvedEmailMessage = {
  to: ["user@example.com"],
  from: "app@example.com",
  subject: "Hi",
  html: "<p>Hi</p>",
  text: "Hi",
};

const realFetch = globalThis.fetch;
let calls: string[];
let inits: RequestInit[];
let next: () => Promise<Response>;

function respondWith(status: number, body: unknown): void {
  next = () => Promise.resolve(Response.json(body, { status }));
}

beforeEach(() => {
  calls = [];
  inits = [];
  globalThis.fetch = ((input: RequestInfo | URL, init: RequestInit = {}) => {
    calls.push(String(input));
    inits.push(init);
    return next();
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

async function sendError(): Promise<EmailError> {
  try {
    await plunk().send(ENV, MESSAGE);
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

/** Answer the next request with `status`, then check the mapped error. */
async function expectMapping({ status, code, expected, retryable }: Mapping) {
  respondWith(status, {
    error: { message: "rejected", ...(code ? { code } : {}) },
  });
  const error = await sendError();

  expect(error.code).toBe(expected);
  expect(error.retryable).toBe(retryable);
  expect(error.providerCode).toBe(code ?? String(status));
  expect(calls).toHaveLength(1);
}

describe("plunk: status mapping", () => {
  const cases: Mapping[] = [
    { status: 429, expected: "rate_limited", retryable: true },
    { status: 413, expected: "too_large", retryable: false },
    {
      status: 422,
      code: "PAYLOAD_TOO_LARGE",
      expected: "too_large",
      retryable: false,
    },
    { status: 401, expected: "provider_error", retryable: false },
    { status: 403, expected: "provider_error", retryable: false },
    { status: 404, expected: "provider_error", retryable: false },
    { status: 422, expected: "provider_error", retryable: false },
    { status: 500, expected: "provider_error", retryable: true },
    { status: 503, expected: "provider_error", retryable: true },
    { status: 418, expected: "provider_error", retryable: false },
  ];

  for (const mapping of cases) {
    it(`maps ${describeMapping(mapping)}`, () => expectMapping(mapping));
  }

  it("lets a body code refine the status: a 422 with a size code is too_large, not provider_error", async () => {
    respondWith(422, { code: "MESSAGE_SIZE_EXCEEDED", message: "too big" });
    const error = await sendError();

    expect(error.code).toBe("too_large");
    expect(error.providerCode).toBe("MESSAGE_SIZE_EXCEEDED");
    expect(error.message).toMatch(/too big/);
  });

  it("keeps the per-field detail of a 422 in the message", async () => {
    respondWith(422, {
      error: {
        message: "Invalid payload",
        errors: [{ path: ["to", 0], message: "Invalid email" }],
      },
    });
    const error = await sendError();

    expect(error.message).toMatch(/Invalid payload — to\.0: Invalid email/);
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

describe("plunk: request failures", () => {
  it("maps a fetch that rejects to a retryable provider_error", async () => {
    const cause = new TypeError("fetch failed");
    next = () => Promise.reject(cause);
    const error = await sendError();

    expect(error.code).toBe("provider_error");
    expect(error.retryable).toBeTruthy();
    expect(error.cause).toBe(cause);
    expect(error.message).toMatch(/request failed/);
  });

  it("names a timeout apart from other failures", async () => {
    next = () => Promise.reject(new DOMException("timed out", "TimeoutError"));
    const error = await sendError();

    expect(error.retryable).toBeTruthy();
    expect(error.message).toMatch(/timed out/);
  });

  it("throws before the request when PLUNK_API_KEY is unset", async () => {
    await expect(
      plunk().send({ EMAIL_PROVIDER: "plunk" }, MESSAGE)
    ).rejects.toThrow(
      expect.toSatisfy(
        (error: unknown) =>
          error instanceof EmailError &&
          error.code === "provider_error" &&
          /PLUNK_API_KEY/.test(error.message)
      )
    );
    expect(calls).toHaveLength(0);
  });

  it("refuses a plain-HTTP PLUNK_API_URL that is not loopback", async () => {
    await expect(
      plunk().send(
        { ...ENV, PLUNK_API_URL: "http://plunk.example.com" },
        MESSAGE
      )
    ).rejects.toThrow(
      expect.toSatisfy(
        (error: unknown) =>
          error instanceof EmailError && /must use HTTPS/.test(error.message)
      )
    );
    expect(calls).toHaveLength(0);
  });
});

describe("plunk: success", () => {
  it("returns the first recipient's email id", async () => {
    respondWith(200, { data: { emails: [{ email: "msg_1" }] } });
    const result = await plunk().send(ENV, MESSAGE);

    expect(result.messageId).toBe("msg_1");
    expect(calls[0]).toBe("https://next-api.useplunk.com/v1/send");
  });

  it("throws when a 2xx carries no message id", async () => {
    respondWith(200, {});
    const error = await sendError();

    expect(error.code).toBe("provider_error");
    expect(error.retryable).toBeFalsy();
  });
});

const KEY = "order-7-shipped";
const ACCEPTED = { data: { emails: [{ email: "em_1" }] } };

async function keyedError(key = KEY): Promise<EmailError> {
  try {
    await plunk().send(ENV, { ...MESSAGE, idempotencyKey: key });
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
  return new Headers(inits[call]?.headers).get("idempotency-key");
}

/** Plunk's documented 409. `originalStatusCode` is null while the first request still runs. */
function keyReused(originalStatusCode?: number | null) {
  return {
    success: false,
    error: {
      code: "IDEMPOTENCY_KEY_REUSED",
      message: `Idempotency-Key "${KEY}" has already been used`,
      statusCode: 409,
      details: {
        key: KEY,
        originalRequest: "POST /v1/send",
        ...(originalStatusCode === undefined ? {} : { originalStatusCode }),
      },
    },
  };
}

describe("plunk: idempotency key", () => {
  it("sends the caller's key in the Idempotency-Key header, and not in the body", async () => {
    respondWith(200, ACCEPTED);
    await plunk().send(ENV, { ...MESSAGE, idempotencyKey: KEY });

    expect(sentKey()).toBe(KEY);
    expect(String(inits[0]?.body).includes(KEY)).toBeFalsy();
  });

  it("sends no header when the caller gives no key", async () => {
    respondWith(200, ACCEPTED);
    await plunk().send(ENV, MESSAGE);

    expect(sentKey()).toBeNull();
  });

  it("delivers once when a send that timed out after acceptance is retried with its key", async () => {
    const claimed = new Set<string>();
    let deliveries = 0;
    const accept = () => {
      const key = new Headers(inits.at(-1)?.headers).get("idempotency-key");
      if (key !== null && claimed.has(key)) {
        return Response.json(keyReused(200), { status: 409 });
      }
      deliveries += 1;
      if (key !== null) {
        claimed.add(key);
      }
      return Response.json(ACCEPTED);
    };
    next = () => {
      accept();
      return Promise.reject(new DOMException("timed out", "TimeoutError"));
    };

    await expect(keyedError()).resolves.toHaveProperty("retryable", true);

    next = () => Promise.resolve(accept());
    const error = await keyedError();

    expect(error.code).toBe("provider_error");
    expect(error.retryable).toBeFalsy();
    expect(error.providerCode).toBe("IDEMPOTENCY_KEY_REUSED");
    expect(error.message).toMatch(/the first request answered HTTP 200/);
    expect(deliveries).toBe(1);
  });

  for (const [original, retryable, detail] of [
    [null, true, /still running/],
    [500, false, /the first request answered HTTP 500/],
    [undefined, false, /already been used/],
  ] as const) {
    it(`maps a 409 whose first request status is ${original} to provider_error, retryable ${retryable}`, async () => {
      respondWith(409, keyReused(original));
      const error = await keyedError();

      expect(error.code).toBe("provider_error");
      expect(error.retryable).toBe(retryable);
      expect(error.providerCode).toBe("IDEMPOTENCY_KEY_REUSED");
      expect(error.message).toMatch(detail);
    });
  }

  it("keeps an unreadable 2xx not retryable, because Plunk refuses the key and returns no id", async () => {
    respondWith(200, {});

    await expect(keyedError()).resolves.toHaveProperty("retryable", false);
  });

  it("accepts a key at the vendor cap", async () => {
    respondWith(200, ACCEPTED);
    const key = "k".repeat(255);
    await plunk().send(ENV, { ...MESSAGE, idempotencyKey: key });

    expect(sentKey()).toBe(key);
  });

  for (const [why, key] of [
    ["longer than the vendor cap", "k".repeat(256)],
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
  expect(error.message).toBe(`plunk: refused redirect (HTTP ${status})`);
  expect(calls).toHaveLength(1);
  // Workers throw on `redirect: "error"`, so the provider must ask for "manual".
  expect(inits[0]?.redirect).toBe("manual");
}

describe("plunk: redirects", () => {
  for (const status of [301, 302, 307, 308]) {
    it(`refuses a ${status}, not retryable, and names the status`, () =>
      expectRedirectRefused(status));
  }
});
