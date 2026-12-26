// Tests for the vendor-blind half of packages/push: the message check, the clipping, the
// defaults and the error shape. `scripts/provider-selection.test.ts` covers the selection
// rule. Repo-only: the descriptor does not list it. `pnpm test:modules` runs it.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_TTL_SECONDS,
  definePush,
  MAX_BODY_LENGTH,
  MAX_TITLE_LENGTH,
} from "./define.ts";
import { PushError } from "./provider.ts";
import type {
  PushMessage,
  PushProvider,
  ResolvedPushMessage,
} from "./provider.ts";

const MESSAGE: PushMessage = { id: "n1", title: "Hello", to: ["token-1"] };

function clientOf(provider: Partial<PushProvider> = {}) {
  const sent: ResolvedPushMessage[] = [];
  const client = definePush({
    providers: [
      {
        name: "stub",
        send(_env, message) {
          sent.push(message);
          return Promise.resolve(
            message.to.map((token) => ({ accepted: true, token }))
          );
        },
        ...provider,
      },
    ],
  }).create({ PUSH_PROVIDER: "stub" });
  return { client, sent };
}

describe("definePush: send", () => {
  it("fills in the defaults", async () => {
    const { client, sent } = clientOf();
    await client.send(MESSAGE);
    assert.deepEqual(sent, [
      {
        data: {},
        id: "n1",
        title: "Hello",
        to: ["token-1"],
        ttlSeconds: DEFAULT_TTL_SECONDS,
      },
    ]);
  });

  it("sends once to a token that is listed twice", async () => {
    const { client, sent } = clientOf();
    await client.send({ ...MESSAGE, to: ["a", "b", "a"] });
    assert.deepEqual(sent[0]?.to, ["a", "b"]);
  });

  it("clips a long title and body without splitting a character", async () => {
    const { client, sent } = clientOf();
    await client.send({
      ...MESSAGE,
      body: "😀".repeat(MAX_BODY_LENGTH + 1),
      title: "ক".repeat(MAX_TITLE_LENGTH + 1),
    });
    const { body = "", title = "" } = sent[0] ?? {};
    assert.equal([...title].length, MAX_TITLE_LENGTH);
    assert.equal([...body].length, MAX_BODY_LENGTH);
    assert.equal(body, `${"😀".repeat(MAX_BODY_LENGTH - 1)}…`);
    // Both, at their longest, leave room for the data under the 4 KiB of FCM and APNs.
    assert.ok(new TextEncoder().encode(title + body).length < 3000);
  });

  it("drops a blank body", async () => {
    const { client, sent } = clientOf();
    await client.send({ ...MESSAGE, body: "  " });
    assert.equal("body" in (sent[0] ?? {}), false);
  });

  for (const [name, change] of [
    ["no device", { to: [] }],
    ["a blank token", { to: ["a", " "] }],
    ["a blank title", { title: " " }],
    ["a blank id", { id: "" }],
    ["a negative ttl", { ttlSeconds: -1 }],
  ] as const) {
    it(`refuses ${name} before the provider is called`, async () => {
      const { client, sent } = clientOf();
      await assert.rejects(
        client.send({ ...MESSAGE, ...change } as PushMessage),
        (error) =>
          error instanceof PushError &&
          error.code === "invalid_message" &&
          !error.retryable
      );
      assert.deepEqual(sent, []);
    });
  }

  it("passes a PushError through and wraps anything else", async () => {
    const own = new PushError("rate_limited", "slow down", { retryable: true });
    await assert.rejects(
      clientOf({ send: () => Promise.reject(own) }).client.send(MESSAGE),
      (error) => error === own
    );
    const raw = new TypeError("boom");
    await assert.rejects(
      clientOf({ send: () => Promise.reject(raw) }).client.send(MESSAGE),
      (error) =>
        error instanceof PushError &&
        error.code === "provider_error" &&
        !error.retryable &&
        error.cause === raw
    );
  });
});

describe("definePush: receipts", () => {
  it("is empty for a provider with no receipts", async () => {
    assert.deepEqual(await clientOf().client.receipts(["r1"]), []);
  });

  it("asks nothing for an empty list", async () => {
    const { client } = clientOf({
      receipts: () => Promise.reject(new Error("called")),
    });
    assert.deepEqual(await client.receipts([]), []);
  });

  it("wraps what the provider throws", async () => {
    const { client } = clientOf({
      receipts: () => Promise.reject(new Error("boom")),
    });
    await assert.rejects(
      client.receipts(["r1"]),
      (error) => error instanceof PushError && error.code === "provider_error"
    );
  });
});
