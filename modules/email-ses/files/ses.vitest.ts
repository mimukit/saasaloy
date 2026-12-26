// `fetch` is stubbed, so nothing touches the network; `aws4fetch` is the real package
// from the root devDependencies, so the signature in each captured request is the one a
// project sends.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ses } from "./ses";
import { EmailError } from "../provider";
import type {
  EmailEnv,
  EmailErrorCode,
  ResolvedEmailMessage,
} from "../provider";

const ENV: EmailEnv = {
  EMAIL_PROVIDER: "ses",
  SES_REGION: "eu-west-1",
  SES_ACCESS_KEY_ID: "AKIDEXAMPLE",
  SES_SECRET_ACCESS_KEY: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
};

const MESSAGE: ResolvedEmailMessage = {
  to: ["a@example.com", "b@example.com"],
  from: "app@example.com",
  subject: "Hi",
  html: "<p>Hi</p>",
  text: "Hi",
};

// The value SES documents, compared byte for byte with the payload.
// oxlint-disable-next-line unicorn/text-encoding-identifier-case
const UTF8 = "UTF-8";

const realFetch = globalThis.fetch;
let requests: Request[];
let next: () => Promise<Response>;

function respondWith(
  status: number,
  body: unknown,
  headers: Record<string, string> = {}
): void {
  next = () => Promise.resolve(Response.json(body, { status, headers }));
}

beforeEach(() => {
  requests = [];
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    requests.push(new Request(input, init));
    return next();
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

async function sendError(
  env: EmailEnv = ENV,
  message: ResolvedEmailMessage = MESSAGE
): Promise<EmailError> {
  try {
    await ses().send(env, message);
  } catch (error) {
    expect.assert(error instanceof EmailError, "send threw a non-EmailError");

    return error;
  }

  expect.unreachable("send resolved, but a rejection was expected");
}

describe("ses: request", () => {
  it("signs a POST to the regional SendEmail endpoint", async () => {
    respondWith(200, { MessageId: "0102-abc" });
    const result = await ses().send(ENV, MESSAGE);

    expect(result.messageId).toBe("0102-abc");
    expect(requests).toHaveLength(1);

    const [request] = requests;

    expect.assert(request);

    expect(request.method).toBe("POST");
    expect(request.url).toBe(
      "https://email.eu-west-1.amazonaws.com/v2/email/outbound-emails"
    );
    expect(request.headers.get("authorization") ?? "").toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/\d{8}\/eu-west-1\/ses\/aws4_request, /
    );
    expect(request.headers.get("x-amz-date")).toMatch(/^\d{8}T\d{6}Z$/);
    expect(request.redirect).toBe("manual");
  });

  it("maps the message onto Content.Simple with UTF-8 parts", async () => {
    respondWith(200, { MessageId: "id" });
    await ses().send(ENV, { ...MESSAGE, replyTo: "help@example.com" });

    await expect(requests[0]?.json()).resolves.toStrictEqual({
      FromEmailAddress: "app@example.com",
      Destination: { ToAddresses: ["a@example.com", "b@example.com"] },
      ReplyToAddresses: ["help@example.com"],
      Content: {
        Simple: {
          Subject: { Data: "Hi", Charset: UTF8 },
          Body: {
            Html: { Data: "<p>Hi</p>", Charset: UTF8 },
            Text: { Data: "Hi", Charset: UTF8 },
          },
        },
      },
    });
  });

  it("omits ReplyToAddresses when the message has no replyTo", async () => {
    respondWith(200, { MessageId: "id" });
    await ses().send(ENV, MESSAGE);

    const payload = (await requests[0]?.json()) as Record<string, unknown>;

    expect("ReplyToAddresses" in payload).toBeFalsy();
  });

  it("throws when a 2xx carries no MessageId", async () => {
    respondWith(200, {});
    const error = await sendError();

    expect(error.code).toBe("provider_error");
    expect(error.retryable).toBeFalsy();
  });
});

async function expectRegionRefused(region: string) {
  const error = await sendError({ ...ENV, SES_REGION: region });

  expect(error.code).toBe("provider_error");
  expect(error.message).toMatch(/SES_REGION/);
  expect(requests).toHaveLength(0);
}

async function expectRegionAccepted(region: string) {
  respondWith(200, { MessageId: "id" });
  await ses().send({ ...ENV, SES_REGION: region }, MESSAGE);

  expect(new URL(requests[0]?.url ?? "").host).toBe(
    `email.${region}.amazonaws.com`
  );
}

async function expectKeyRequired(key: string) {
  const error = await sendError({ ...ENV, [key]: "" });

  expect(error.code).toBe("provider_error");
  expect(error.message).toMatch(new RegExp(key));
  expect(requests).toHaveLength(0);
}

describe("ses: configuration checks", () => {
  for (const region of [
    "us-east",
    "US-EAST-1",
    "evil.example.com/x",
    "us-east-1 ",
  ]) {
    it(`refuses SES_REGION ${JSON.stringify(region)} before any fetch`, () =>
      expectRegionRefused(region));
  }

  for (const region of ["us-east-1", "ap-southeast-2", "us-gov-west-1"]) {
    it(`accepts SES_REGION ${region}`, () => expectRegionAccepted(region));
  }

  for (const key of [
    "SES_REGION",
    "SES_ACCESS_KEY_ID",
    "SES_SECRET_ACCESS_KEY",
  ]) {
    it(`throws before the request when ${key} is unset`, () =>
      expectKeyRequired(key));
  }
});

interface Mapping {
  status: number;
  type?: string;
  expected: EmailErrorCode;
  retryable: boolean;
}

function describeMapping({ status, type, expected, retryable }: Mapping) {
  return `${status}${type ? ` ${type}` : ""} to ${expected}, retryable ${retryable}`;
}

/** Answer the next request with `status` and the type header, then check the mapped error. */
async function expectMapping({ status, type, expected, retryable }: Mapping) {
  respondWith(
    status,
    { message: "rejected" },
    type
      ? {
          "x-amzn-ErrorType": `${type}:http://internal.amazon.com/coral/com.amazonaws.sesv2/`,
        }
      : {}
  );
  const error = await sendError();

  expect(error.code).toBe(expected);
  expect(error.retryable).toBe(retryable);
  expect(error.providerCode).toBe(type ?? String(status));
  expect(requests).toHaveLength(1);
}

describe("ses: error mapping", () => {
  const cases: Mapping[] = [
    {
      status: 429,
      type: "TooManyRequestsException",
      expected: "rate_limited",
      retryable: true,
    },
    {
      status: 400,
      type: "LimitExceededException",
      expected: "rate_limited",
      retryable: false,
    },
    {
      status: 400,
      type: "MailFromDomainNotVerifiedException",
      expected: "sender_not_verified",
      retryable: false,
    },
    {
      status: 400,
      type: "SendingPausedException",
      expected: "provider_error",
      retryable: false,
    },
    {
      status: 400,
      type: "AccountSuspendedException",
      expected: "provider_error",
      retryable: false,
    },
    {
      status: 400,
      type: "MessageRejected",
      expected: "provider_error",
      retryable: false,
    },
    {
      status: 400,
      type: "BadRequestException",
      expected: "provider_error",
      retryable: false,
    },
    {
      status: 404,
      type: "NotFoundException",
      expected: "provider_error",
      retryable: false,
    },
    { status: 429, expected: "rate_limited", retryable: true },
    { status: 403, expected: "provider_error", retryable: false },
    { status: 500, expected: "provider_error", retryable: true },
    { status: 503, expected: "provider_error", retryable: true },
    { status: 418, expected: "provider_error", retryable: false },
  ];

  for (const mapping of cases) {
    it(`maps ${describeMapping(mapping)} from the x-amzn-ErrorType header`, () =>
      expectMapping(mapping));
  }

  it("reads the type from a body __type when the header is absent", async () => {
    respondWith(400, {
      __type: "com.amazonaws.sesv2#MailFromDomainNotVerifiedException",
      message: "MAIL FROM domain not verified",
    });
    const error = await sendError();

    expect(error.code).toBe("sender_not_verified");
    expect(error.providerCode).toBe("MailFromDomainNotVerifiedException");
    expect(error.message).toMatch(/MAIL FROM domain not verified/);
  });

  it("reads the type from a body code when no __type is present", async () => {
    respondWith(429, {
      code: "TooManyRequestsException",
      Message: "slow down",
    });
    const error = await sendError();

    expect(error.code).toBe("rate_limited");
    expect(error.providerCode).toBe("TooManyRequestsException");
    expect(error.message).toMatch(/slow down/);
  });

  it("keeps an unlisted type in providerCode with the status mapping", async () => {
    respondWith(
      400,
      { message: "nope" },
      { "x-amzn-ErrorType": "SomethingNewException" }
    );
    const error = await sendError();

    expect(error.code).toBe("provider_error");
    expect(error.retryable).toBeFalsy();
    expect(error.providerCode).toBe("SomethingNewException");
  });

  it("makes exactly one fetch call on a 503", async () => {
    respondWith(503, { message: "unavailable" });
    const error = await sendError();

    expect(error.retryable).toBeTruthy();
    expect(requests).toHaveLength(1);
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

describe("ses: request failures", () => {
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
});

describe("ses: idempotency key", () => {
  it("sends the same request with a key as without one, because SES takes no key", async () => {
    respondWith(200, { MessageId: "0102-abc" });
    await ses().send(ENV, MESSAGE);
    await ses().send(ENV, { ...MESSAGE, idempotencyKey: "order-7-shipped" });

    const [plain, keyed] = requests;

    expect.assert(plain && keyed);
    await expect(keyed.text()).resolves.toBe(await plain.text());
    expect([...keyed.headers.keys()]).toStrictEqual([...plain.headers.keys()]);
  });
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
  expect(error.message).toBe(`ses: refused redirect (HTTP ${status})`);
  expect(requests).toHaveLength(1);
  // Workers throw on `redirect: "error"`, so the provider must ask for "manual".
  expect(requests[0]?.redirect).toBe("manual");
}

describe("ses: redirects", () => {
  for (const status of [301, 302, 307, 308]) {
    it(`refuses a ${status}, not retryable, and names the status`, () =>
      expectRedirectRefused(status));
  }
});
