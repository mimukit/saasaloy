// Tests for the console push provider, through the real core. Repo-only: the descriptor does
// not list it. `pnpm test:modules` runs it.

import assert from "node:assert/strict";
import { afterEach, describe, it, mock } from "node:test";
import { definePush } from "../../push/files/src/define.ts";
import { consolePush } from "./console.ts";

function noop(): void {
  // The test reads the call, not the terminal.
}

const client = definePush({ providers: [consolePush()] }).create({
  PUSH_PROVIDER: "console",
});

describe("consolePush", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  it("logs the push, accepts every device and leaves no receipt to check", async () => {
    const log = mock.method(console, "log", noop);
    const tickets = await client.send({
      body: "Two of three went through.",
      data: { url: "/files" },
      id: "n1",
      title: "Your upload finished",
      to: ["ExponentPushToken[aaaaaaaaaaaaaa]", "ExponentPushToken[bbbbbb]"],
    });

    assert.deepEqual(tickets, [
      { accepted: true, token: "ExponentPushToken[aaaaaaaaaaaaaa]" },
      { accepted: true, token: "ExponentPushToken[bbbbbb]" },
    ]);
    const line = String(log.mock.calls[0]?.arguments[0]);
    assert.match(line, /Your upload finished\nTwo of three went through\./);
    assert.match(line, /"url":"\/files"/);
  });

  it("never logs a whole device token", async () => {
    const log = mock.method(console, "log", noop);
    await client.send({
      id: "n1",
      title: "Hi",
      to: ["ExponentPushToken[aaaaaaaaaaaaaa]"],
    });
    assert.doesNotMatch(
      String(log.mock.calls[0]?.arguments[0]),
      /aaaaaaaaaaaaaa/
    );
  });

  it("has no receipts", async () => {
    assert.deepEqual(await client.receipts(["r1"]), []);
  });
});
