// Tests for the usage reader, ported from PrimeShopr's `usage.test.ts`.

import { describe, expect, it } from "vitest";
import { turnUsage, usageFields } from "./turn";

describe(usageFields, () => {
  it("splits the input into cached and uncached tokens", () => {
    expect(
      usageFields(
        {
          inputTokens: 8000,
          inputTokenDetails: {
            noCacheTokens: 2000,
            cacheReadTokens: 6000,
            cacheWriteTokens: 0,
          },
          outputTokens: 300,
          outputTokenDetails: { textTokens: 100, reasoningTokens: 200 },
          totalTokens: 8300,
        },
        ["get_order", "propose_action"],
        3
      )
    ).toStrictEqual({
      steps: 3,
      tools: "get_order, propose_action",
      inputTokens: 8000,
      cachedInputTokens: 6000,
      uncachedInputTokens: 2000,
      outputTokens: 300,
      reasoningTokens: 200,
      totalTokens: 8300,
      cachePercent: 75,
    });
  });

  it("counts a missing number as 0", () => {
    const fields = usageFields(
      {
        inputTokens: undefined,
        inputTokenDetails: {
          noCacheTokens: undefined,
          cacheReadTokens: undefined,
          cacheWriteTokens: undefined,
        },
        outputTokens: undefined,
        outputTokenDetails: {
          textTokens: undefined,
          reasoningTokens: undefined,
        },
        totalTokens: undefined,
      },
      [],
      1
    );

    expect(fields.inputTokens).toBe(0);
    expect(fields.totalTokens).toBe(0);
    expect(fields.cachePercent).toBe(0);
  });
});

describe(turnUsage, () => {
  it("reads the usage, the tools of every step in order, and the step count", () => {
    const usage = {
      inputTokens: 1000,
      inputTokenDetails: {
        noCacheTokens: 100,
        cacheReadTokens: 900,
        cacheWriteTokens: 0,
      },
      outputTokens: 50,
      outputTokenDetails: { textTokens: 40, reasoningTokens: 10 },
      totalTokens: 1050,
    };

    expect(
      turnUsage({
        usage,
        steps: [
          { toolCalls: [{ toolName: "get_order" }, { toolName: "run_sql" }] },
          { toolCalls: [{ toolName: "propose_action" }] },
          { toolCalls: [] },
        ],
      })
    ).toStrictEqual({
      steps: 3,
      tools: "get_order, run_sql, propose_action",
      inputTokens: 1000,
      cachedInputTokens: 900,
      uncachedInputTokens: 100,
      outputTokens: 50,
      reasoningTokens: 10,
      totalTokens: 1050,
      cachePercent: 90,
    });
  });
});
