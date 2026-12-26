import { describe, expect, it } from "vitest";
import { createEnv, EnvValidationError } from "@repo/env";
import { aiPreset } from "../env-preset";
import { gatewayEnvPreset } from "./gateway";

const env = createEnv({ extends: [aiPreset, gatewayEnvPreset] });

const FILLED = {
  AI_GATEWAY_API_KEY: "sk-test",
  AI_GATEWAY_HEADERS: "",
  AI_GATEWAY_URL: "https://openrouter.ai/api/v1",
  AI_PROVIDER: "gateway",
};

/** The `KEY (module)` labels a failed gate names, sorted. */
function failures(source: Record<string, string>): string[] {
  try {
    env(source);
  } catch (error) {
    expect.assert(error instanceof EnvValidationError);

    return error.issues
      .map((issue) => `${issue.key} (${issue.module})`)
      .toSorted();
  }
  return [];
}

describe("AI_GATEWAY_HEADERS format", () => {
  it("accepts AI_GATEWAY_HEADERS as a JSON object of strings", () => {
    expect(
      failures({
        ...FILLED,
        AI_GATEWAY_HEADERS: '{"cf-aig-gateway-id":"main"}',
      })
    ).toStrictEqual([]);
  });

  it("refuses AI_GATEWAY_HEADERS that is not a JSON object of strings", () => {
    for (const headers of [
      "[1]",
      '["main"]',
      '{"x-count":1}',
      "not json",
      '"main"',
    ]) {
      expect(
        failures({ ...FILLED, AI_GATEWAY_HEADERS: headers }),
        headers
      ).toStrictEqual(["AI_GATEWAY_HEADERS (ai-gateway)"]);
    }
  });
});
