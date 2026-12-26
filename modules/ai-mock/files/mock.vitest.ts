// Tests for the mock provider: the echo in generate and stream, each script, and the
// error mapping.

import { describe, expect, it } from "vitest";
import type {
  LanguageModelV4CallOptions,
  LanguageModelV4Prompt,
  LanguageModelV4StreamPart,
} from "@ai-sdk/provider";
import { defineAi } from "../index";
import { AiError } from "../provider";
import { mock, normalizeError, parseDirective } from "./mock";
import type { MockScript } from "./mock";

function call(text: string, extra: Partial<LanguageModelV4CallOptions> = {}) {
  const prompt: LanguageModelV4Prompt = [
    { content: "You are a test.", role: "system" },
    { content: [{ text, type: "text" }], role: "user" },
  ];
  return { prompt, ...extra };
}

function model(script?: MockScript) {
  return mock(script ? { script } : {}).languageModel({}, "mock/test");
}

async function parts(text: string, script?: MockScript) {
  const { stream } = await model(script).doStream(call(text));
  const out: LanguageModelV4StreamPart[] = [];
  for await (const part of stream as unknown as AsyncIterable<LanguageModelV4StreamPart>) {
    out.push(part);
  }
  return out;
}

/** What a call rejected with. Fails the test when it resolves. */
async function rejection(promise: PromiseLike<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  return expect.unreachable("the call should fail");
}

function deltas(out: LanguageModelV4StreamPart[], type: string): string {
  return out
    .flatMap((part) =>
      part.type === type && "delta" in part ? [part.delta] : []
    )
    .join("");
}

describe("ai-mock echo", () => {
  it("generate returns the last user message as text", async () => {
    const result = await model().doGenerate(call("hello there friend"));

    expect(result.content).toStrictEqual([
      { text: "hello there friend", type: "text" },
    ]);
    expect(result.finishReason.unified).toBe("stop");
    expect(result.usage.outputTokens.total).toBe(3);
  });

  it("stream sends the echo as text-start, several text-delta parts, text-end, then finish", async () => {
    const out = await parts("hello there friend");
    const types = out.map((part) => part.type);

    expect(types).toStrictEqual([
      "stream-start",
      "response-metadata",
      "text-start",
      "text-delta",
      "text-delta",
      "text-delta",
      "text-end",
      "finish",
    ]);
    expect(deltas(out, "text-delta")).toBe("hello there friend");

    const finish = out.at(-1);

    expect.assert(finish?.type === "finish");
    expect(finish.usage.outputTokens.total).toBe(3);
    expect(finish.usage.inputTokens.total).toBe(7);
  });

  it("takes the /mock line out of the echo", async () => {
    const result = await model().doGenerate(call("/mock source\nwhat is new"));

    expect(result.content[0]).toStrictEqual({
      text: "what is new",
      type: "text",
    });
  });
});

describe("ai-mock scripts", () => {
  it("/mock reasoning sends reasoning parts before the text", async () => {
    const out = await parts("/mock reasoning\nthink about this");
    const types = out.map((part) => part.type);

    expect(types.indexOf("reasoning-start")).toBeLessThan(
      types.indexOf("text-start")
    );
    expect(types).toContain("reasoning-end");
    expect(deltas(out, "reasoning-delta")).toMatch(/3 words/);

    const generated = await model().doGenerate(call("/mock reasoning\nhi"));

    expect(generated.content[0]?.type).toBe("reasoning");
  });

  it("/mock tool calls the first offered tool with the JSON body as input", async () => {
    const options = call('/mock tool\n{"city":"Dhaka"}', {
      tools: [
        { inputSchema: { type: "object" }, name: "weather", type: "function" },
      ],
    });
    const result = await model().doGenerate(options);

    expect(result.finishReason.unified).toBe("tool-calls");
    expect(result.content).toStrictEqual([
      {
        input: '{"city":"Dhaka"}',
        toolCallId: "mock-call-2",
        toolName: "weather",
        type: "tool-call",
      },
    ]);

    const { stream } = await model().doStream(options);
    const out: LanguageModelV4StreamPart[] = [];
    for await (const part of stream as unknown as AsyncIterable<LanguageModelV4StreamPart>) {
      out.push(part);
    }

    expect(out.map((part) => part.type).slice(2)).toStrictEqual([
      "tool-input-start",
      "tool-input-delta",
      "tool-input-end",
      "tool-call",
      "finish",
    ]);
  });

  it("answers a tool result with text instead of calling the tool again", async () => {
    const prompt: LanguageModelV4Prompt = [
      { content: [{ text: "/mock tool weather", type: "text" }], role: "user" },
      {
        content: [
          {
            input: {},
            toolCallId: "c1",
            toolName: "weather",
            type: "tool-call",
          },
        ],
        role: "assistant",
      },
      {
        content: [
          {
            output: { type: "json", value: { temp: 31 } },
            toolCallId: "c1",
            toolName: "weather",
            type: "tool-result",
          },
        ],
        role: "tool",
      },
    ];
    const result = await model().doGenerate({ prompt });

    expect(result.finishReason.unified).toBe("stop");
    expect(result.content).toStrictEqual([
      { text: 'Tool result: weather returned {"temp":31}.', type: "text" },
    ]);
  });

  it("/mock source sends one URL source after the text", async () => {
    const out = await parts("/mock source\nread this");
    const types = out.map((part) => part.type);

    expect(types.indexOf("source")).toBeGreaterThan(types.indexOf("text-end"));

    const source = out.find((part) => part.type === "source");

    expect.assert(source?.type === "source" && source.sourceType === "url");
    expect(source.url).toBe("https://example.com/mock-source");
  });

  it("/mock error 429 throws an AI SDK APICallError that is retryable", async () => {
    for (const run of ["doGenerate", "doStream"] as const) {
      const error = await rejection(model()[run](call("/mock error 429")));

      expect.assert(error instanceof Error);

      const fields = error as unknown as Record<string | symbol, unknown>;

      expect(fields[Symbol.for("vercel.ai.error")]).toBeTruthy();
      expect(
        fields[Symbol.for("vercel.ai.error.AI_APICallError")]
      ).toBeTruthy();
      expect(fields.statusCode).toBe(429);
      expect(fields.isRetryable).toBeTruthy();
    }
  });

  it("a failure takes the status rule unless the line sets retryable or final", () => {
    expect(parseDirective("error 400")).toStrictEqual({ error: 400 });
    expect(parseDirective("error 500 final")).toStrictEqual({
      error: 500,
      retryable: false,
    });
    expect(parseDirective("error 400 retryable")).toStrictEqual({
      error: 400,
      retryable: true,
    });
    expect(parseDirective("tool lookup slow")).toStrictEqual({
      delayMs: 150,
      tool: "lookup",
    });
  });

  it("a programmatic script fails every call with the set retryable flag", async () => {
    const error = await rejection(
      model({ error: 503, retryable: false }).doGenerate(call("hi"))
    );
    const fields = error as Record<string, unknown>;

    expect(fields.statusCode).toBe(503);
    expect(fields.isRetryable).toBeFalsy();
  });
});

function failure(text: string): Promise<unknown> {
  return rejection(model().doGenerate(call(text)));
}

describe("ai-mock normalizeError", () => {
  it("maps a 429 onto rate_limited, retryable, with the vendor code", async () => {
    const mapped = normalizeError(await failure("/mock error 429"));

    expect.assert(mapped instanceof AiError);
    expect(mapped.code).toBe("rate_limited");
    expect(mapped.retryable).toBeTruthy();
    expect(mapped.status).toBe(429);
    expect(mapped.providerCode).toBe("rate_limit_exceeded");
  });

  it("reads the last error of the AI SDK's RetryError", async () => {
    const last = await failure("/mock error 503");
    const retry = Object.assign(new Error("Failed after 3 attempts"), {
      [Symbol.for("vercel.ai.error")]: true,
      [Symbol.for("vercel.ai.error.AI_RetryError")]: true,
      errors: [last, last, last],
      lastError: last,
      reason: "maxRetriesExceeded",
    });
    const mapped = normalizeError(retry);

    expect(mapped.code).toBe("unavailable");
    expect(mapped.retryable).toBeTruthy();
    expect(mapped.cause).toBe(retry);
  });

  it("maps each status onto its code", async () => {
    const expected: [number, string, boolean][] = [
      [400, "invalid_request", false],
      [401, "auth", false],
      [402, "quota", false],
      [403, "auth", false],
      [404, "not_found", false],
      [408, "timeout", true],
      [500, "unavailable", true],
      [504, "timeout", true],
    ];
    for (const [status, code, retryable] of expected) {
      const mapped = normalizeError(await failure(`/mock error ${status}`));

      expect([status, mapped.code, mapped.retryable]).toStrictEqual([
        status,
        code,
        retryable,
      ]);
    }
  });

  it("gives unknown for anything else", () => {
    const mapped = normalizeError(new TypeError("boom"));

    expect(mapped.code).toBe("unknown");
    expect(mapped.retryable).toBeFalsy();
  });
});

describe("ai-mock through the core", () => {
  it('createAi({ AI_PROVIDER: "mock" }).model("default") is a v4 model', () => {
    const ai = defineAi({ providers: [mock()] }).create({
      AI_PROVIDER: "mock",
    });
    const built = ai.model("default");

    expect(built.specificationVersion).toBe("v4");
    expect(built.provider).toBe("mock");
    expect(built.modelId).toBe(ai.modelId("default"));
  });
});
