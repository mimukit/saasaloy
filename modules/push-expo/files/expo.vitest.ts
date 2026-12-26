// `fetch` is stubbed with the answers Expo documents, so nothing touches the network. A stub
// accepts options that Workers refuse: run a change to the request in `workerd` once.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { definePush } from "../define";
import { expoPush } from "./expo";
import type { PushErrorCode } from "../provider";

interface Seen {
  url: string;
  init: RequestInit;
  body: unknown;
}

const A = "ExponentPushToken[aaaa]";
const B = "ExpoPushToken[bbbb]";
const MESSAGE = { id: "n1", title: "Hello", to: [A, B] };

const realFetch = globalThis.fetch;
let seen: Seen[] = [];
let answers: ((request: Seen) => Response)[] = [];

beforeEach(() => {
  seen = [];
  answers = [];
  globalThis.fetch = ((input: RequestInfo | URL, init: RequestInit = {}) => {
    const request: Seen = {
      body: JSON.parse(String(init.body)),
      init,
      url: String(input),
    };
    seen.push(request);
    const answer = answers.shift();
    return answer
      ? Promise.resolve(answer(request))
      : Promise.reject(new TypeError("connection lost"));
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

function client(env: Record<string, unknown> = {}) {
  return definePush({ providers: [expoPush()] }).create({
    PUSH_PROVIDER: "expo",
    ...env,
  });
}

/** The list one request sent: the messages, or the receipt ids. */
function sentList(index: number): unknown[] {
  const body = seen[index]?.body;
  if (Array.isArray(body)) {
    return body;
  }
  return (body as { ids: unknown[] }).ids;
}

/** One ok ticket for each message of the request. */
function allOk({ body }: Seen): Response {
  return Response.json({
    data: (body as { to: string }[]).map(({ to }) => ({
      id: `receipt-${to}`,
      status: "ok",
    })),
  });
}

describe("expoPush: send", () => {
  it("sends one message for each token and pairs the tickets by order", async () => {
    answers = [
      () =>
        Response.json({
          data: [
            { id: "r-a", status: "ok" },
            { details: { error: "DeviceNotRegistered" }, status: "error" },
          ],
        }),
    ];
    const tickets = await client().send({
      ...MESSAGE,
      body: "World",
      data: { url: "/x" },
    });

    expect(tickets).toStrictEqual([
      { accepted: true, receiptId: "r-a", token: A },
      {
        accepted: false,
        failure: { code: "unregistered", providerCode: "DeviceNotRegistered" },
        token: B,
      },
    ]);
    expect(seen[0]?.url).toBe("https://exp.host/--/api/v2/push/send");
    expect(sentList(0)[0]).toStrictEqual({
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

  it("sends the access token only when it is set, to the host the env names", async () => {
    answers = [allOk, allOk, allOk];
    await client().send(MESSAGE);
    await client({ EXPO_ACCESS_TOKEN: "" }).send(MESSAGE);
    await client({
      EXPO_ACCESS_TOKEN: "test-token",
      EXPO_PUSH_URL: "https://push.test/",
    }).send(MESSAGE);

    expect(
      seen.map(({ init }) => new Headers(init.headers).get("authorization"))
    ).toStrictEqual([null, null, "Bearer test-token"]);
    expect(seen[2]?.url).toBe("https://push.test/--/api/v2/push/send");
  });

  it("splits more than 100 devices, and keeps the first part when the second fails", async () => {
    answers = [allOk, () => new Response("down", { status: 503 })];
    const to = Array.from({ length: 130 }, (_, i) => `ExponentPushToken[${i}]`);
    const tickets = await client().send({ ...MESSAGE, to });

    expect([sentList(0).length, sentList(1).length]).toStrictEqual([100, 30]);
    expect(tickets.filter((ticket) => ticket.accepted)).toHaveLength(100);
    expect(tickets.at(-1)).toStrictEqual({
      accepted: false,
      failure: { code: "provider_error", providerCode: "503" },
      token: "ExponentPushToken[129]",
    });
  });

  it("answers for a malformed token without sending it", async () => {
    answers = [allOk];
    const tickets = await client().send({ ...MESSAGE, to: ["nonsense", A] });

    expect(tickets[0]).toStrictEqual({
      accepted: false,
      failure: { code: "unregistered", providerCode: "InvalidToken" },
      token: "nonsense",
    });
    expect(sentList(0)).toHaveLength(1);
  });

  it("asks for the raw redirect and refuses it", async () => {
    answers = [
      () =>
        new Response(null, {
          headers: { location: "https://evil.example/" },
          status: 307,
        }),
    ];

    await expect(client().send(MESSAGE)).rejects.toMatchObject({
      code: "provider_error",
      providerCode: "307",
      retryable: false,
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.init.redirect).toBe("manual");
  });

  it.each<
    [
      name: string,
      status: number,
      body: string,
      code: PushErrorCode,
      providerCode: string | undefined,
      retryable: boolean,
    ]
  >([
    ["a 429", 429, "", "rate_limited", "429", true],
    ["a 5xx", 502, "", "provider_error", "502", true],
    [
      "a refused access token",
      401,
      '{"errors":[{"code":"UNAUTHORIZED"}]}',
      "account_error",
      "UNAUTHORIZED",
      false,
    ],
    [
      "tokens of two projects",
      400,
      '{"errors":[{"code":"PUSH_TOO_MANY_EXPERIENCE_IDS"}]}',
      "provider_error",
      "PUSH_TOO_MANY_EXPERIENCE_IDS",
      false,
    ],
    [
      "an error under HTTP 200",
      200,
      '{"errors":[{"code":"TOO_MANY_REQUESTS"}]}',
      "rate_limited",
      "TOO_MANY_REQUESTS",
      true,
    ],
    [
      "a 200 that is not JSON",
      200,
      "<html>",
      "provider_error",
      undefined,
      false,
    ],
    [
      "too few tickets",
      200,
      '{"data":[{"id":"r","status":"ok"}]}',
      "provider_error",
      undefined,
      false,
    ],
  ])("maps %s", async (_name, status, body, code, providerCode, retryable) => {
    answers = [() => new Response(body, { status })];

    await expect(client().send(MESSAGE)).rejects.toMatchObject({
      code,
      message: expect.not.stringContaining("PushToken"),
      providerCode,
      retryable,
    });
  });

  it("lets a lost connection go again", async () => {
    await expect(client().send(MESSAGE)).rejects.toMatchObject({
      code: "provider_error",
      retryable: true,
    });
  });
});

describe("expoPush: receipts", () => {
  it("maps each receipt and leaves out the ones Expo does not have yet", async () => {
    const failed = (error: string) => ({ details: { error }, status: "error" });
    answers = [
      () =>
        Response.json({
          data: {
            r1: { status: "ok" },
            r2: failed("DeviceNotRegistered"),
            r3: failed("MismatchSenderId"),
            r4: failed("SomethingNew"),
          },
        }),
    ];

    await expect(
      client().receipts(["r1", "r2", "r3", "r4", "r5"])
    ).resolves.toStrictEqual([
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
    expect(seen[0]?.url).toBe("https://exp.host/--/api/v2/push/getReceipts");
  });

  it("asks for at most 1000 at a time", async () => {
    answers = [
      () => Response.json({ data: {} }),
      () => Response.json({ data: {} }),
    ];
    await client().receipts(Array.from({ length: 1001 }, (_, i) => `r${i}`));

    expect([sentList(0).length, sentList(1).length]).toStrictEqual([1000, 1]);
  });
});
