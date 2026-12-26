// Tests for the console provider's default sender.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defineEmail } from "../define";
import { consoleEmail } from "./console";

const MESSAGE = { to: "user@example.com", subject: "Hi", html: "<p>Hi</p>" };

let logged: string[];

beforeEach(() => {
  logged = [];
  vi.spyOn(console, "log").mockImplementation((line: string) => {
    logged.push(line);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("consoleEmail: default sender", () => {
  it("logs a mail from dev@localhost when EMAIL_FROM is unset", async () => {
    await defineEmail({ providers: [consoleEmail()] })
      .create({ EMAIL_PROVIDER: "console" })
      .send(MESSAGE);

    expect(logged.join("\n")).toMatch(/^from: +dev@localhost$/m);
  });

  it("logs the sender consoleEmail({ from }) names instead", async () => {
    await defineEmail({ providers: [consoleEmail({ from: "app@test.local" })] })
      .create({ EMAIL_PROVIDER: "console" })
      .send(MESSAGE);

    expect(logged.join("\n")).toMatch(/^from: +app@test\.local$/m);
  });

  it("still logs EMAIL_FROM when it is set", async () => {
    await defineEmail({ providers: [consoleEmail()] })
      .create({ EMAIL_PROVIDER: "console", EMAIL_FROM: "app@example.com" })
      .send(MESSAGE);

    expect(logged.join("\n")).toMatch(/^from: +app@example\.com$/m);
  });
});

describe("consoleEmail: idempotency key", () => {
  it("logs every send, a repeated key included", async () => {
    const mail = defineEmail({ providers: [consoleEmail()] }).create({
      EMAIL_PROVIDER: "console",
    });
    const first = await mail.send({ ...MESSAGE, idempotencyKey: "order-7" });
    const second = await mail.send({ ...MESSAGE, idempotencyKey: "order-7" });

    expect(logged).toHaveLength(2);
    expect(first.messageId).not.toBe(second.messageId);
  });
});
