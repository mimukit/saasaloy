// Tests for the vendor-blind half of packages/push: provider selection, the message check,
// the clipping, the defaults and the error shape.

import { describe, expect, it } from "vitest";
import {
  DEFAULT_TTL_SECONDS,
  definePush,
  MAX_BODY_LENGTH,
  MAX_TITLE_LENGTH,
} from "./define";
import { PushError } from "./provider";
import type {
  PushMessage,
  PushProvider,
  ResolvedPushMessage,
} from "./provider";

const MESSAGE: PushMessage = { id: "n1", title: "Hello", to: ["token-1"] };

function setup(provider: Partial<PushProvider> = {}) {
  const sent: ResolvedPushMessage[] = [];
  const registry = definePush({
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
  });
  return { client: registry.create({ PUSH_PROVIDER: "stub" }), registry, sent };
}

describe("definePush: provider selection", () => {
  it("throws when PUSH_PROVIDER is unset", () => {
    expect(() => setup().registry.create({})).toThrow(
      /PUSH_PROVIDER is not set/
    );
  });

  it("throws on an unknown name, and lists the registered ones", () => {
    expect(() => setup().registry.create({ PUSH_PROVIDER: "expo" })).toThrow(
      /"expo", which is not registered\. Registered providers: stub/
    );
  });
});

describe("definePush: send", () => {
  it("fills in the defaults", async () => {
    const { client, sent } = setup();
    await client.send(MESSAGE);

    expect(sent).toStrictEqual([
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
    const { client, sent } = setup();
    await client.send({ ...MESSAGE, to: ["a", "b", "a"] });

    expect(sent[0]?.to).toStrictEqual(["a", "b"]);
  });

  it("clips a long title and body without splitting a character", async () => {
    const { client, sent } = setup();
    await client.send({
      ...MESSAGE,
      body: "😀".repeat(MAX_BODY_LENGTH + 1),
      title: "ক".repeat(MAX_TITLE_LENGTH + 1),
    });
    const { body = "", title = "" } = sent[0] ?? {};

    expect([...title]).toHaveLength(MAX_TITLE_LENGTH);
    expect(body).toBe(`${"😀".repeat(MAX_BODY_LENGTH - 1)}…`);
    // Both, at their longest, leave room for the data under the 4 KiB of FCM and APNs.
    expect(new TextEncoder().encode(title + body).length).toBeLessThan(3000);
  });

  it("drops a blank body", async () => {
    const { client, sent } = setup();
    await client.send({ ...MESSAGE, body: "  " });

    expect(sent[0]).not.toHaveProperty("body");
  });

  it.each<[string, Partial<PushMessage>]>([
    ["no device", { to: [] }],
    ["a blank token", { to: ["a", " "] }],
    ["a blank title", { title: " " }],
    ["a blank id", { id: "" }],
    ["a negative ttl", { ttlSeconds: -1 }],
  ])("refuses %s before the provider is called", async (_name, change) => {
    const { client, sent } = setup();

    await expect(client.send({ ...MESSAGE, ...change })).rejects.toMatchObject({
      code: "invalid_message",
      name: "PushError",
      retryable: false,
    });
    expect(sent).toStrictEqual([]);
  });

  it("passes a PushError through", async () => {
    const error = new PushError("rate_limited", "slow down", {
      retryable: true,
    });
    const { client } = setup({ send: () => Promise.reject(error) });

    await expect(client.send(MESSAGE)).rejects.toBe(error);
  });

  it("wraps anything else the provider throws", async () => {
    const cause = new TypeError("boom");
    const { client } = setup({ send: () => Promise.reject(cause) });

    await expect(client.send(MESSAGE)).rejects.toMatchObject({
      cause,
      code: "provider_error",
      name: "PushError",
      retryable: false,
    });
  });
});

describe("definePush: receipts", () => {
  it("is empty for a provider with no receipts", async () => {
    await expect(setup().client.receipts(["r1"])).resolves.toStrictEqual([]);
  });

  it("asks nothing for an empty list", async () => {
    const { client } = setup({
      receipts: () => Promise.reject(new Error("called")),
    });

    await expect(client.receipts([])).resolves.toStrictEqual([]);
  });

  it("wraps what the provider throws", async () => {
    const { client } = setup({
      receipts: () => Promise.reject(new Error("boom")),
    });

    await expect(client.receipts(["r1"])).rejects.toMatchObject({
      code: "provider_error",
      name: "PushError",
    });
  });
});
