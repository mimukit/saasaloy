import { withDb } from "@repo/db/client";
import {
  listPushDevices,
  registerPushDevice,
} from "@repo/db/repositories/push-devices";
import { sessions } from "@repo/db/schema/auth";
import { seedId } from "@repo/db/seed/id";
import { testDatabase } from "@repo/db/testing";
import { PushError } from "@repo/push";
import { eq } from "drizzle-orm";
import { inspect } from "node:util";
import { describe, expect, it } from "vitest";
import { asQueueWork, checkPushReceipts, deliverPush } from "./push-delivery";
import type { Db } from "@repo/db/client";
import type { PushClient, PushMessage } from "@repo/push";
import type { PushReceiptsPayload } from "@repo/queue/jobs/push";
import type { PushDeliveryDeps } from "./push-delivery";

// The two push jobs on the test database, with a stub vendor. These are the privacy rules of
// the module, so each one has a case here.
//
// In the saasaloy repo this file is named `.vitest.ts`, so `pnpm test:modules` does not
// collect it. The descriptor renames it.

const database = testDatabase();

const ana = seedId("users", "member");
const ben = seedId("users", "admin");
const PROVIDER = "stub";

function inDb<T>(body: (db: Db) => Promise<T>): Promise<T> {
  return withDb({ env: database.env, executionCtx: { waitUntil: noop } }, body);
}

function noop(): void {
  // A test has no request to keep alive.
}

/** Sign a user in, as a session row. */
async function signIn(userId: string): Promise<string> {
  const id = crypto.randomUUID();
  await inDb((db) =>
    db.insert(sessions).values({
      audience: "client",
      expiresAt: new Date(Date.now() + 60_000),
      id,
      token: id,
      userId,
    })
  );
  return id;
}

async function register(
  userId: string,
  token: string,
  options: { at?: Date; provider?: string; sessionId?: string } = {}
): Promise<string> {
  const id = crypto.randomUUID();
  const sessionId = options.sessionId ?? (await signIn(userId));
  await inDb((db) =>
    registerPushDevice(
      db,
      {
        id,
        platform: "android",
        provider: options.provider ?? PROVIDER,
        sessionId,
        token,
        userId,
      },
      options.at
    )
  );
  return id;
}

async function tokensOf(userId: string): Promise<string[]> {
  const devices = await inDb((db) => listPushDevices(db, userId, PROVIDER));
  return devices.map((device) => device.token).toSorted();
}

function world(push: Partial<PushClient> = {}) {
  const sent: PushMessage[] = [];
  const queued: { payload: PushReceiptsPayload; delaySeconds: number }[] = [];
  const reports: Record<string, unknown>[] = [];
  const deps: PushDeliveryDeps = {
    enqueueReceipts: (payload, delaySeconds) => {
      queued.push({ delaySeconds, payload });
      return Promise.resolve();
    },
    inDb,
    push: {
      provider: PROVIDER,
      receipts: () => Promise.resolve([]),
      send: (message) => {
        sent.push(message);
        return Promise.resolve(
          message.to.map((token) => ({
            accepted: true as const,
            receiptId: `r-${token}`,
            token,
          }))
        );
      },
      ...push,
    },
    report: (message, fields) => {
      reports.push({ message, ...fields });
    },
  };
  return { deps, queued, reports, sent };
}

function hello(userId: string) {
  return { data: { url: "/x" }, id: "n1", title: "Hello", userId };
}

const EARLIER = new Date(Date.now() - 60 * 60 * 1000);

describe(deliverPush, () => {
  it("sends to every phone of the user and to nobody else's", async () => {
    await register(ana, "ana-phone");
    await register(ana, "ana-tablet");
    await register(ben, "ben-phone");
    const { deps, sent } = world();
    await deliverPush(deps, hello(ana));

    expect(sent).toHaveLength(1);
    expect(sent[0]?.to.toSorted()).toStrictEqual(["ana-phone", "ana-tablet"]);
    expect(sent[0]?.data).toStrictEqual({ recipientId: ana, url: "/x" });
  });

  it("sends the first user nothing after the phone moved to the second", async () => {
    const first = await register(ana, "shared-phone");
    const second = await register(ben, "shared-phone");
    const { deps, sent } = world();
    await deliverPush(deps, hello(ana));

    expect(sent).toStrictEqual([]);
    expect(second).not.toBe(first);

    await deliverPush(deps, hello(ben));

    expect(sent[0]?.to).toStrictEqual(["shared-phone"]);
  });

  it("sends nothing once the session is gone", async () => {
    const sessionId = await signIn(ana);
    await register(ana, "ana-phone", { sessionId });
    await inDb((db) => db.delete(sessions).where(eq(sessions.id, sessionId)));
    const { deps, sent } = world();
    await deliverPush(deps, hello(ana));

    expect(sent).toStrictEqual([]);
    await expect(tokensOf(ana)).resolves.toStrictEqual([]);
  });

  it("skips a phone that registered under another provider", async () => {
    await register(ana, "ana-phone", { provider: "other" });
    const { deps, sent } = world();
    await deliverPush(deps, hello(ana));

    expect(sent).toStrictEqual([]);
  });

  it("queues one receipt check, later", async () => {
    const deviceId = await register(ana, "ana-phone");
    const { deps, queued } = world();
    await deliverPush(deps, hello(ana));

    expect(queued).toMatchObject([
      {
        delaySeconds: 900,
        payload: {
          provider: PROVIDER,
          receipts: [{ deviceId, receiptId: "r-ana-phone" }],
          round: 0,
        },
      },
    ]);
  });

  it("deletes a phone the vendor refuses at once, and reports other failures", async () => {
    await register(ana, "dead", { at: EARLIER });
    await register(ana, "big", { at: EARLIER });
    const { deps, reports } = world({
      send: () =>
        Promise.resolve([
          { accepted: false, failure: { code: "unregistered" }, token: "dead" },
          {
            accepted: false,
            failure: { code: "too_large", providerCode: "MessageTooBig" },
            token: "big",
          },
        ]),
    });
    await deliverPush(deps, hello(ana));

    await expect(tokensOf(ana)).resolves.toStrictEqual(["big"]);
    expect(reports).toMatchObject([{ code: "too_large" }]);
  });

  it("throws what the vendor throws, so the queue can retry", async () => {
    await register(ana, "ana-phone");
    const error = new PushError("rate_limited", "slow", { retryable: true });
    const { deps } = world({ send: () => Promise.reject(error) });

    await expect(deliverPush(deps, hello(ana))).rejects.toBe(error);
  });

  it("does not throw after the push went out, and still deletes a dead phone", async () => {
    await register(ana, "ana-phone", { at: EARLIER });
    await register(ana, "dead", { at: EARLIER });
    const { deps, reports } = world({
      send: () =>
        Promise.resolve([
          { accepted: true, receiptId: "r1", token: "ana-phone" },
          { accepted: false, failure: { code: "unregistered" }, token: "dead" },
        ]),
    });
    deps.enqueueReceipts = () => Promise.reject(new Error("queue down"));

    await expect(deliverPush(deps, hello(ana))).resolves.toBeUndefined();
    expect(reports).toHaveLength(1);
    await expect(tokensOf(ana)).resolves.toStrictEqual(["ana-phone"]);
  });
});

describe(checkPushReceipts, () => {
  const gone = (receiptIds: string[]) =>
    Promise.resolve(
      receiptIds.map((receiptId) => ({
        failure: {
          code: "unregistered" as const,
          providerCode: "DeviceNotRegistered",
        },
        receiptId,
      }))
    );

  function check(deviceId: string, sentAt = new Date()): PushReceiptsPayload {
    return {
      provider: PROVIDER,
      receipts: [{ deviceId, receiptId: "r1" }],
      round: 0,
      sentAt: sentAt.toISOString(),
    };
  }

  it("deletes the phone of a DeviceNotRegistered receipt, and only that one", async () => {
    const deviceId = await register(ana, "dead", { at: EARLIER });
    await register(ana, "alive", { at: EARLIER });
    const { deps } = world({ receipts: gone });
    await checkPushReceipts(deps, check(deviceId));

    await expect(tokensOf(ana)).resolves.toStrictEqual(["alive"]);
  });

  it("keeps a phone that registered again after the send", async () => {
    const deviceId = await register(ana, "ana-phone");
    const { deps } = world({ receipts: gone });
    await checkPushReceipts(deps, check(deviceId, EARLIER));

    await expect(tokensOf(ana)).resolves.toStrictEqual(["ana-phone"]);
  });

  it("keeps the phone of a delivered push", async () => {
    const deviceId = await register(ana, "ana-phone", { at: EARLIER });
    const { deps, queued } = world({
      receipts: (ids) =>
        Promise.resolve(ids.map((receiptId) => ({ receiptId }))),
    });
    await checkPushReceipts(deps, check(deviceId));

    await expect(tokensOf(ana)).resolves.toStrictEqual(["ana-phone"]);
    expect(queued).toStrictEqual([]);
  });

  it("asks again for a missing receipt, three times in all", async () => {
    const deviceId = await register(ana, "ana-phone", { at: EARLIER });
    const { deps, queued } = world();
    await checkPushReceipts(deps, check(deviceId));

    expect(queued).toMatchObject([
      { delaySeconds: 900, payload: { round: 1 } },
    ]);

    await checkPushReceipts(deps, { ...check(deviceId), round: 2 });

    expect(queued).toHaveLength(1);
  });

  it("does nothing after a provider change", async () => {
    const deviceId = await register(ana, "ana-phone", { at: EARLIER });
    const { deps } = world({ receipts: gone });
    await checkPushReceipts(deps, { ...check(deviceId), provider: "old" });

    await expect(tokensOf(ana)).resolves.toStrictEqual(["ana-phone"]);
  });
});

describe(asQueueWork, () => {
  it("keeps the code and retryable of a PushError, which the queue consumer reads", async () => {
    const error = new PushError("rate_limited", "slow", {
      providerCode: "429",
      retryable: true,
    });

    await expect(
      asQueueWork(() => Promise.reject(error))
    ).rejects.toMatchObject({
      code: "rate_limited",
      name: "QueueError",
      providerCode: "429",
      retryable: true,
    });
  });
});

describe(registerPushDevice, () => {
  const input = {
    id: crypto.randomUUID(),
    platform: "android",
    provider: PROVIDER,
    token: "secret-token",
    userId: ana,
  } as const;

  it("answers false when the session ended during the request", async () => {
    await expect(
      inDb((db) => registerPushDevice(db, { ...input, sessionId: "gone" }))
    ).resolves.toBeFalsy();
  });

  it("never quotes the token in a database error", async () => {
    const sessionId = await signIn(ana);
    // Postgres refuses a NUL in a text value, and Drizzle quotes every parameter.
    const failure: unknown = await inDb((db) =>
      registerPushDevice(db, {
        ...input,
        sessionId,
        token: "secret-token\u0000",
      })
    ).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(Error);
    expect(inspect(failure, { depth: null })).not.toContain("secret-token");
  });
});
