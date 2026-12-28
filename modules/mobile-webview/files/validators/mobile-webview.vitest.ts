import { describe, expect, it } from "vitest";
import { appMessage, pageMessage, requestCamera } from "./mobile-webview";

describe("page messages", () => {
  it("accepts a hello and a call", () => {
    expect(pageMessage.safeParse({ id: "1", type: "hello" }).success).toBe(
      true
    );
    expect(
      pageMessage.safeParse({
        id: "2",
        input: { prompt: "Scan" },
        name: "scanner.open",
        token: "t",
        type: "call",
      }).success
    ).toBe(true);
  });

  it("refuses a call with no token", () => {
    expect(
      pageMessage.safeParse({
        id: "2",
        input: {},
        name: "scanner.open",
        type: "call",
      }).success
    ).toBe(false);
  });

  it("refuses a type it does not know", () => {
    expect(pageMessage.safeParse({ id: "1", type: "eval" }).success).toBe(
      false
    );
  });
});

describe("app messages", () => {
  it("accepts a welcome, an answer and a failure", () => {
    const messages = [
      { handlers: ["camera.request"], id: "1", token: "t", type: "welcome" },
      { id: "2", output: { granted: true }, type: "answer" },
      { code: "failed", id: "3", message: "No.", type: "failure" },
    ];

    expect(
      messages.map((message) => appMessage.safeParse(message).success)
    ).toStrictEqual([true, true, true]);
  });

  it("refuses a failure with no code", () => {
    expect(
      appMessage.safeParse({ id: "3", message: "No.", type: "failure" }).success
    ).toBe(false);
  });
});

describe("the camera call", () => {
  it("answers with a boolean only", () => {
    expect(requestCamera.output.safeParse({ granted: true }).success).toBe(
      true
    );
    expect(requestCamera.output.safeParse({ granted: "yes" }).success).toBe(
      false
    );
  });
});
