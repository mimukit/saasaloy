// Tests for the vendor-blind half of packages/sms: provider selection, the E.164 check on
// every recipient, the empty-body check and the wrapping of a raw provider throw.
// Provider selection follows the rule AGENTS.md states for every capability:
// `SMS_PROVIDER` is required, and an unset or unknown value throws at construction.

import { describe, expect, it } from "vitest";
import { defineSms } from "./define";
import { SmsError } from "./provider";
import type { ResolvedSmsMessage, SmsProvider } from "./provider";

/** A provider that records what it was handed and sends nothing. */
function recorder(name: string) {
  const sent: ResolvedSmsMessage[] = [];
  const provider: SmsProvider = {
    name,
    send(_env, message) {
      sent.push(message);
      return Promise.resolve({ messageId: `${name}-1` });
    },
  };
  return { provider, sent };
}

function clientFor(provider: SmsProvider) {
  return defineSms({ providers: [provider] }).create({
    SMS_PROVIDER: provider.name,
  });
}

function isInvalidMessage(error: unknown): boolean {
  return (
    error instanceof SmsError &&
    error.code === "invalid_message" &&
    error.retryable === false
  );
}

describe("defineSms: provider selection", () => {
  it("throws when SMS_PROVIDER is unset", () => {
    const registry = defineSms({ providers: [recorder("console").provider] });

    expect(() => registry.create({})).toThrow(/SMS_PROVIDER is not set/);
  });

  it("throws when SMS_PROVIDER names an unregistered provider, and lists the registered ones", () => {
    const registry = defineSms({ providers: [recorder("console").provider] });

    expect(() => registry.create({ SMS_PROVIDER: "twilio" })).toThrow(
      /SMS_PROVIDER is "twilio", which is not registered\. Registered providers: console\./
    );
  });

  it("names the install command when no provider is registered", () => {
    const registry = defineSms({ providers: [] });

    expect(() => registry.create({ SMS_PROVIDER: "console" })).toThrow(
      /saasaloy add sms-console/
    );
  });

  it("selects the named provider, not the first one", async () => {
    const first = recorder("console");
    const second = recorder("khudebarta");
    const client = defineSms({
      providers: [first.provider, second.provider],
    }).create({ SMS_PROVIDER: "khudebarta" });

    expect(client.provider).toBe("khudebarta");

    const result = await client.send({ to: "+14155550123", body: "Hi" });

    expect(result.messageId).toBe("khudebarta-1");
    expect(first.sent).toHaveLength(0);
    expect(second.sent).toHaveLength(1);
  });
});

describe("defineSms: recipient and body checks", () => {
  it("accepts an E.164 number and hands the provider a normalized message", async () => {
    const { provider, sent } = recorder("console");
    await clientFor(provider).send({ to: "+14155550123", body: "Hi" });

    expect(sent[0]?.to).toStrictEqual(["+14155550123"]);
    expect(sent[0]?.estimatedSegments).toBe(1);
  });

  for (const [label, number] of [
    ["a number with no +", "14155550123"],
    ["a country code that starts with 0", "+04155550123"],
    ["16 digits", "+1415555012345678"],
  ] as const) {
    it(`rejects ${label} as invalid_message, before the provider is called`, async () => {
      const { provider, sent } = recorder("console");

      await expect(
        clientFor(provider).send({ to: number, body: "Hi" })
      ).rejects.toThrow(expect.toSatisfy(isInvalidMessage));
      expect(sent).toHaveLength(0);
    });
  }

  it("rejects the whole send when one of several recipients is not E.164", async () => {
    const { provider, sent } = recorder("console");

    await expect(
      clientFor(provider).send({
        to: ["+14155550123", "555-0123"],
        body: "Hi",
      })
    ).rejects.toThrow(expect.toSatisfy(isInvalidMessage));
    expect(sent).toHaveLength(0);
  });

  it("rejects an empty recipient list as invalid_message", async () => {
    const { provider } = recorder("console");

    await expect(
      clientFor(provider).send({ to: [], body: "Hi" })
    ).rejects.toThrow(expect.toSatisfy(isInvalidMessage));
  });

  it("rejects an empty body as invalid_message", async () => {
    const { provider, sent } = recorder("console");

    await expect(
      clientFor(provider).send({ to: "+14155550123", body: "" })
    ).rejects.toThrow(expect.toSatisfy(isInvalidMessage));
    expect(sent).toHaveLength(0);
  });
});

describe("defineSms: idempotency key", () => {
  it("hands the provider the key unchanged, spaces included", async () => {
    const { provider, sent } = recorder("console");
    await clientFor(provider).send({
      to: "+14155550123",
      body: "Hi",
      idempotencyKey: " order-42-shipped ",
    });

    expect(sent[0]?.idempotencyKey).toBe(" order-42-shipped ");
  });

  it("leaves an absent key absent", async () => {
    const { provider, sent } = recorder("console");
    await clientFor(provider).send({ to: "+14155550123", body: "Hi" });

    expect("idempotencyKey" in (sent[0] ?? {})).toBe(false);
  });

  it("sets no length cap of its own", async () => {
    const { provider, sent } = recorder("console");
    const key = "k".repeat(500);
    await clientFor(provider).send({
      to: "+14155550123",
      body: "Hi",
      idempotencyKey: key,
    });

    expect(sent[0]?.idempotencyKey).toBe(key);
  });

  for (const [label, key] of [
    ["an empty key", ""],
    ["a whitespace-only key", " \t\n "],
  ] as const) {
    it(`rejects ${label} as invalid_message, before the provider is called`, async () => {
      const { provider, sent } = recorder("console");

      await expect(
        clientFor(provider).send({
          to: "+14155550123",
          body: "Hi",
          idempotencyKey: key,
        })
      ).rejects.toThrow(expect.toSatisfy(isInvalidMessage));
      expect(sent).toHaveLength(0);
    });
  }
});

describe("defineSms: a raw provider throw", () => {
  it("reaches the caller as provider_error with retryable false", async () => {
    const cause = new TypeError("fetch failed");
    const client = clientFor({
      name: "broken",
      send: () => Promise.reject(cause),
    });

    await expect(
      client.send({ to: "+14155550123", body: "Hi" })
    ).rejects.toThrow(
      expect.toSatisfy(
        (error: unknown) =>
          error instanceof SmsError &&
          error.code === "provider_error" &&
          error.retryable === false &&
          error.cause === cause
      )
    );
  });

  it("passes a well-formed SmsError through untouched", async () => {
    const original = new SmsError("rate_limited", "slow down", {
      retryable: true,
    });
    const client = clientFor({
      name: "limited",
      send: () => Promise.reject(original),
    });

    await expect(
      client.send({ to: "+14155550123", body: "Hi" })
    ).rejects.toThrow(expect.toSatisfy((error: unknown) => error === original));
  });
});

describe("defineSms: delivery status", () => {
  it("answers unknown (unsupported) when the provider has no lookup", async () => {
    const client = clientFor(recorder("console").provider);

    await expect(client.status("m-1")).resolves.toStrictEqual({
      status: "unknown",
      reason: "unsupported",
    });
  });

  it("passes the env and the id to the provider and returns its report unchanged", async () => {
    const asked: [unknown, string][] = [];
    const report = {
      status: "delivered" as const,
      text: "delivered",
      deliveredAt: new Date("2026-12-22T10:00:00Z"),
    };
    const client = clientFor({
      ...recorder("gateway").provider,
      status(env, messageId) {
        asked.push([env.SMS_PROVIDER, messageId]);
        return Promise.resolve(report);
      },
    });

    await expect(client.status("m-7")).resolves.toBe(report);
    expect(asked).toStrictEqual([["gateway", "m-7"]]);
  });

  it("answers unknown (request_failed) when the provider's lookup throws", async () => {
    const client = clientFor({
      ...recorder("bespoke").provider,
      status: () => Promise.reject(new TypeError("fetch failed")),
    });

    await expect(client.status("m-1")).resolves.toStrictEqual({
      status: "unknown",
      reason: "request_failed",
    });
  });
});
