import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { definePush } from "../define";
import { consolePush } from "./console";

const TOKEN = "ExponentPushToken[aaaaaaaaaaaaaa]";

const client = definePush({ providers: [consolePush()] }).create({
  PUSH_PROVIDER: "console",
});

function noop(): void {
  // The test reads the call, not the terminal.
}

describe(consolePush, () => {
  let logged: unknown[][] = [];

  beforeEach(() => {
    const spy = vi.spyOn(console, "log").mockImplementation(noop);
    logged = spy.mock.calls;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("logs the push, accepts every device and leaves no receipt to check", async () => {
    const tickets = await client.send({
      body: "Two of three went through.",
      data: { url: "/files" },
      id: "n1",
      title: "Your upload finished",
      to: [TOKEN, "ExponentPushToken[bbbbbb]"],
    });

    expect(tickets).toStrictEqual([
      { accepted: true, token: TOKEN },
      { accepted: true, token: "ExponentPushToken[bbbbbb]" },
    ]);

    const line = String(logged[0]?.[0]);

    expect(line).toContain("Your upload finished\nTwo of three went through.");
    expect(line).toContain('"url":"/files"');
  });

  it("never logs a whole device token", async () => {
    await client.send({ id: "n1", title: "Hi", to: [TOKEN] });
    const line = String(logged[0]?.[0]);

    expect(line).toContain("Hi");
    expect(line).not.toContain("aaaaaaaaaaaaaa");
  });

  it("has no receipts", async () => {
    await expect(client.receipts(["r1"])).resolves.toStrictEqual([]);
  });
});
