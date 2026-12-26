// Tests for provider selection in ./define.ts, the rule AGENTS.md states for every
// capability: `EMAIL_PROVIDER` is required, and an unset or unknown value throws at
// construction.

import { describe, expect, it } from "vitest";
import { defineEmail } from "./define";
import { EmailError } from "./provider";
import type { EmailProvider, ResolvedEmailMessage } from "./provider";

/** A provider that records what it was handed and sends nothing. */
function recorder(name: string) {
  const sent: ResolvedEmailMessage[] = [];
  const provider: EmailProvider = {
    name,
    send(_env, message) {
      sent.push(message);
      return Promise.resolve({ messageId: `${name}-1` });
    },
  };
  return { provider, sent };
}

describe("defineEmail: provider selection", () => {
  it("throws when EMAIL_PROVIDER is unset", () => {
    const registry = defineEmail({ providers: [recorder("console").provider] });

    expect(() => registry.create({})).toThrow(/EMAIL_PROVIDER is not set/);
  });

  it("throws when EMAIL_PROVIDER is empty", () => {
    const registry = defineEmail({ providers: [recorder("console").provider] });

    expect(() => registry.create({ EMAIL_PROVIDER: "" })).toThrow(
      /EMAIL_PROVIDER is not set/
    );
  });

  it("throws when EMAIL_PROVIDER names an unregistered provider, and lists the registered ones", () => {
    const registry = defineEmail({ providers: [recorder("console").provider] });

    expect(() => registry.create({ EMAIL_PROVIDER: "resend" })).toThrow(
      /EMAIL_PROVIDER is "resend", which is not registered\. Registered providers: console\./
    );
  });

  it("names the install command when no provider is registered", () => {
    const registry = defineEmail({ providers: [] });

    expect(() => registry.create({ EMAIL_PROVIDER: "console" })).toThrow(
      /saasaloy add email-console/
    );
  });

  it("selects the named provider, not the first one", async () => {
    const first = recorder("console");
    const second = recorder("plunk");
    const client = defineEmail({
      providers: [first.provider, second.provider],
    }).create({ EMAIL_PROVIDER: "plunk", EMAIL_FROM: "app@example.com" });

    expect(client.provider).toBe("plunk");

    const result = await client.send({
      to: "user@example.com",
      subject: "Hi",
      html: "<p>Hi</p>",
    });

    expect(result.messageId).toBe("plunk-1");
    expect(first.sent).toHaveLength(0);
    expect(second.sent).toHaveLength(1);
  });

  it("wraps a raw provider throw as a non-retryable provider_error", async () => {
    const client = defineEmail({
      providers: [
        {
          name: "broken",
          send: () => Promise.reject(new TypeError("fetch failed")),
        },
      ],
    }).create({ EMAIL_PROVIDER: "broken", EMAIL_FROM: "app@example.com" });

    await expect(
      client.send({ to: "user@example.com", subject: "Hi", html: "<p>Hi</p>" })
    ).rejects.toThrow(
      expect.toSatisfy(
        (error: unknown) =>
          error instanceof EmailError &&
          error.code === "provider_error" &&
          error.retryable === false
      )
    );
  });
});

describe("defineEmail: sender resolution", () => {
  const MESSAGE = { to: "user@example.com", subject: "Hi", html: "<p>Hi</p>" };

  /** A recorder that carries a `defaultFrom`, the way `consoleEmail()` does. */
  function withDefault(defaultFrom: string) {
    const { provider, sent } = recorder("console");
    return { provider: { ...provider, defaultFrom }, sent };
  }

  it("falls back to the provider's defaultFrom when EMAIL_FROM is unset", async () => {
    const { provider, sent } = withDefault("dev@localhost");
    await defineEmail({ providers: [provider] })
      .create({ EMAIL_PROVIDER: "console" })
      .send(MESSAGE);

    expect(sent[0]?.from).toBe("dev@localhost");
  });

  it("treats a blank EMAIL_FROM as unset", async () => {
    const { provider, sent } = withDefault("dev@localhost");
    await defineEmail({ providers: [provider] })
      .create({ EMAIL_PROVIDER: "console", EMAIL_FROM: "" })
      .send(MESSAGE);

    expect(sent[0]?.from).toBe("dev@localhost");
  });

  it("prefers EMAIL_FROM to defaultFrom, and the message's from to both", async () => {
    const { provider, sent } = withDefault("dev@localhost");
    const client = defineEmail({ providers: [provider] }).create({
      EMAIL_PROVIDER: "console",
      EMAIL_FROM: "app@example.com",
    });
    await client.send(MESSAGE);
    await client.send({ ...MESSAGE, from: "ops@example.com" });

    expect(sent.map((message) => message.from)).toStrictEqual([
      "app@example.com",
      "ops@example.com",
    ]);
  });

  it("throws invalid_message when no sender is named anywhere", async () => {
    const { provider, sent } = recorder("plunk");
    const client = defineEmail({ providers: [provider] }).create({
      EMAIL_PROVIDER: "plunk",
    });

    await expect(client.send(MESSAGE)).rejects.toThrow(
      expect.toSatisfy(
        (error: unknown) =>
          error instanceof EmailError &&
          error.code === "invalid_message" &&
          /set EMAIL_FROM/.test(error.message) &&
          /plunk provider has no default sender/.test(error.message)
      )
    );
    expect(sent).toHaveLength(0);
  });
});

describe("defineEmail: idempotency key", () => {
  const MESSAGE = { to: "user@example.com", subject: "Hi", html: "<p>Hi</p>" };

  function setup() {
    const { provider, sent } = recorder("resend");
    const client = defineEmail({ providers: [provider] }).create({
      EMAIL_PROVIDER: "resend",
      EMAIL_FROM: "app@example.com",
    });
    return { client, sent };
  }

  it("passes the caller's key to the provider unchanged", async () => {
    const { client, sent } = setup();
    await client.send({ ...MESSAGE, idempotencyKey: " order-7-shipped " });

    expect(sent[0]?.idempotencyKey).toBe(" order-7-shipped ");
  });

  it("adds no key when the caller gives none", async () => {
    const { client, sent } = setup();
    await client.send(MESSAGE);

    expect("idempotencyKey" in (sent[0] ?? {})).toBeFalsy();
  });

  for (const key of ["", "  \t"]) {
    it(`rejects the blank key ${JSON.stringify(key)} before the provider runs`, async () => {
      const { client, sent } = setup();

      await expect(
        client.send({ ...MESSAGE, idempotencyKey: key })
      ).rejects.toThrow(
        expect.toSatisfy(
          (error: unknown) =>
            error instanceof EmailError &&
            error.code === "invalid_message" &&
            error.retryable === false &&
            /Empty idempotencyKey/.test(error.message)
        )
      );
      expect(sent).toHaveLength(0);
    });
  }
});
