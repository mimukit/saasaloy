// Tests for the Expo push provider, against a local HTTP server that answers as Expo
// documents. It uses the real `fetch`, never a stub, and never reaches Expo. Repo-only: the
// descriptor does not list it. `pnpm test:modules` runs it.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { IncomingHttpHeaders, Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, it } from "node:test";
import { definePush } from "../../push/files/src/define.ts";
import { PushError } from "../../push/files/src/provider.ts";
import { expoPush } from "./expo.ts";

interface Seen {
  path: string;
  headers: IncomingHttpHeaders;
  body: unknown;
}

interface Answer {
  status?: number;
  headers?: Record<string, string>;
  /** A string goes out as it is; anything else as JSON. `undefined` drops the connection. */
  body?: unknown;
}

let server: Server;
let base = "";
const seen: Seen[] = [];
const answers: ((request: Seen) => Answer)[] = [];

before(async () => {
  server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const entry: Seen = {
        body: JSON.parse(Buffer.concat(chunks).toString() || "null"),
        headers: request.headers,
        path: request.url ?? "",
      };
      seen.push(entry);
      const answer = answers.shift()?.(entry) ?? {};
      if (answer.body === undefined) {
        request.socket.destroy();
        return;
      }
      response.writeHead(answer.status ?? 200, answer.headers);
      response.end(
        typeof answer.body === "string"
          ? answer.body
          : JSON.stringify(answer.body)
      );
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => {
  server.close();
});

beforeEach(() => {
  seen.length = 0;
  answers.length = 0;
});

function client(env: Record<string, unknown> = {}) {
  return definePush({ providers: [expoPush()] }).create({
    EXPO_PUSH_URL: base,
    PUSH_PROVIDER: "expo",
    ...env,
  });
}

const A = "ExponentPushToken[aaaa]";
const B = "ExpoPushToken[bbbb]";
const MESSAGE = { id: "n1", title: "Hello", to: [A, B] };

/** The messages of one send request. */
function messages(index: number): unknown[] {
  const body = seen[index]?.body;
  return Array.isArray(body) ? body : [];
}

/** One ok ticket for each message of the request. */
function allOk({ body }: Seen): Answer {
  return {
    body: {
      data: (body as { to: string }[]).map(({ to }) => ({
        id: `receipt-${to}`,
        status: "ok",
      })),
    },
  };
}

async function failure(send: Promise<unknown>): Promise<PushError> {
  try {
    await send;
  } catch (error) {
    assert.ok(error instanceof PushError, "expected a PushError");
    return error;
  }
  return assert.fail("expected the call to fail");
}

describe("expoPush: send", () => {
  it("sends one message for each token and pairs the tickets by order", async () => {
    answers.push(() => ({
      body: {
        data: [
          { id: "r-a", status: "ok" },
          {
            details: { error: "DeviceNotRegistered" },
            message: `"${B}" is not registered`,
            status: "error",
          },
        ],
      },
    }));
    const tickets = await client().send({
      ...MESSAGE,
      body: "World",
      data: { url: "/x" },
    });

    assert.deepEqual(tickets, [
      { accepted: true, receiptId: "r-a", token: A },
      {
        accepted: false,
        failure: { code: "unregistered", providerCode: "DeviceNotRegistered" },
        token: B,
      },
    ]);
    assert.equal(seen[0]?.path, "/--/api/v2/push/send");
    assert.deepEqual(messages(0)[0], {
      body: "World",
      data: { url: "/x" },
      priority: "high",
      sound: "default",
      tag: "n1",
      title: "Hello",
      to: A,
      ttl: 14_400,
    });
  });

  it("sends the access token only when it is set", async () => {
    answers.push(allOk, allOk, allOk);
    await client().send(MESSAGE);
    await client({ EXPO_ACCESS_TOKEN: "" }).send(MESSAGE);
    await client({ EXPO_ACCESS_TOKEN: "test-token" }).send(MESSAGE);
    assert.deepEqual(
      seen.map(({ headers }) => headers.authorization),
      [undefined, undefined, "Bearer test-token"]
    );
  });

  it("splits more than 100 devices, and keeps the first half when the second fails", async () => {
    answers.push(allOk, () => ({ body: "down", status: 503 }));
    const to = Array.from({ length: 130 }, (_, i) => `ExponentPushToken[${i}]`);
    const tickets = await client().send({ ...MESSAGE, to });

    assert.deepEqual(
      seen.map(({ body }) => (body as unknown[]).length),
      [100, 30]
    );
    assert.equal(tickets.filter((ticket) => ticket.accepted).length, 100);
    assert.deepEqual(tickets.at(-1), {
      accepted: false,
      failure: { code: "provider_error", providerCode: "503" },
      token: "ExponentPushToken[129]",
    });
  });

  it("answers for a malformed token without sending it", async () => {
    answers.push(allOk);
    const tickets = await client().send({ ...MESSAGE, to: ["nonsense", A] });
    assert.deepEqual(tickets[0], {
      accepted: false,
      failure: { code: "unregistered", providerCode: "InvalidToken" },
      token: "nonsense",
    });
    assert.equal(messages(0).length, 1);
  });

  it("refuses a redirect and never calls the other host", async () => {
    let followed = 0;
    const other = createServer((_request, response) => {
      followed += 1;
      response.end("{}");
    });
    await new Promise<void>((resolve) => {
      other.listen(0, "127.0.0.1", resolve);
    });
    const { port } = other.address() as AddressInfo;
    answers.push(() => ({
      body: "",
      headers: { location: `http://127.0.0.1:${port}/` },
      status: 307,
    }));
    const error = await failure(client().send(MESSAGE));
    other.close();

    assert.equal(error.code, "provider_error");
    assert.equal(error.providerCode, "307");
    assert.equal(error.retryable, false);
    assert.equal(followed, 0);
  });

  const refusals: [
    name: string,
    answer: Answer,
    code: string,
    providerCode: string | undefined,
    retryable: boolean,
  ][] = [
    ["429", { body: "", status: 429 }, "rate_limited", "429", true],
    ["a 5xx", { body: "", status: 502 }, "provider_error", "502", true],
    [
      "a refused access token",
      { body: { errors: [{ code: "UNAUTHORIZED" }] }, status: 401 },
      "account_error",
      "UNAUTHORIZED",
      false,
    ],
    [
      "tokens of two projects",
      {
        body: { errors: [{ code: "PUSH_TOO_MANY_EXPERIENCE_IDS" }] },
        status: 400,
      },
      "provider_error",
      "PUSH_TOO_MANY_EXPERIENCE_IDS",
      false,
    ],
    [
      "an error under HTTP 200",
      { body: { errors: [{ code: "TOO_MANY_REQUESTS" }] } },
      "rate_limited",
      "TOO_MANY_REQUESTS",
      true,
    ],
    [
      "a 200 that is not JSON",
      { body: "<html>" },
      "provider_error",
      undefined,
      false,
    ],
    [
      "too few tickets",
      { body: { data: [{ id: "r", status: "ok" }] } },
      "provider_error",
      undefined,
      false,
    ],
    ["a dropped connection", {}, "provider_error", undefined, true],
  ];
  for (const [name, answer, code, providerCode, retryable] of refusals) {
    it(`maps ${name}`, async () => {
      answers.push(() => answer);
      const error = await failure(client().send(MESSAGE));
      assert.deepEqual(
        [error.code, error.providerCode, error.retryable],
        [code, providerCode, retryable]
      );
      assert.doesNotMatch(error.message, /PushToken/);
    });
  }
});

describe("expoPush: receipts", () => {
  it("maps each receipt and leaves out the ones Expo does not have yet", async () => {
    answers.push(() => ({
      body: {
        data: {
          r1: { status: "ok" },
          r2: { details: { error: "DeviceNotRegistered" }, status: "error" },
          r3: { details: { error: "MismatchSenderId" }, status: "error" },
          r4: { details: { error: "SomethingNew" }, status: "error" },
        },
      },
    }));
    assert.deepEqual(await client().receipts(["r1", "r2", "r3", "r4", "r5"]), [
      { receiptId: "r1" },
      {
        failure: { code: "unregistered", providerCode: "DeviceNotRegistered" },
        receiptId: "r2",
      },
      {
        failure: { code: "account_error", providerCode: "MismatchSenderId" },
        receiptId: "r3",
      },
      {
        failure: { code: "provider_error", providerCode: "SomethingNew" },
        receiptId: "r4",
      },
    ]);
    assert.equal(seen[0]?.path, "/--/api/v2/push/getReceipts");
    assert.deepEqual(seen[0]?.body, { ids: ["r1", "r2", "r3", "r4", "r5"] });
  });

  it("asks for at most 1000 at a time", async () => {
    answers.push(
      () => ({ body: { data: {} } }),
      () => ({ body: { data: {} } })
    );
    await client().receipts(Array.from({ length: 1001 }, (_, i) => `r${i}`));
    assert.deepEqual(
      seen.map(({ body }) => (body as { ids: string[] }).ids.length),
      [1000, 1]
    );
  });
});
