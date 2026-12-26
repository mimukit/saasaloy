// Tests for the vendor-blind core: provider selection, the four-step model id lookup and
// the wrap of a failed normalizer.

import { describe, expect, it } from "vitest";
import type { LanguageModelV4 } from "@ai-sdk/provider";
import { config } from "@repo/config";
import { defineAi, featureModelKey } from "./define";
import { AiError } from "./provider";
import type { AiEnv, AiProvider } from "./provider";

/** A provider whose model only records the id it was built for. */
function fake(overrides: Partial<AiProvider> = {}): AiProvider {
  return {
    languageModel(_env: AiEnv, modelId: string): LanguageModelV4 {
      return { modelId } as unknown as LanguageModelV4;
    },
    name: "fake",
    normalizeError(error: unknown): AiError {
      return new AiError("rate_limited", "slow down", {
        cause: error,
        retryable: true,
        status: 429,
      });
    },
    ...overrides,
  };
}

const MODELS = { copilot: "config/copilot" };

function client(env: AiEnv, provider: AiProvider = fake()) {
  return defineAi({
    defaultModel: "config/default",
    models: MODELS,
    providers: [provider],
  }).create(env);
}

describe("provider selection", () => {
  it("throws when AI_PROVIDER is unset, and names the registered providers", () => {
    expect(() => client({})).toThrow(/AI_PROVIDER is not set\. .*fake/);
  });

  it("throws when AI_PROVIDER names a provider that is not registered", () => {
    expect(() => client({ AI_PROVIDER: "openai" })).toThrow(
      /AI_PROVIDER is "openai", which is not registered/
    );
  });

  it("selects the named provider", () => {
    expect(client({ AI_PROVIDER: "fake" }).provider).toBe("fake");
  });
});

describe("model(feature)", () => {
  const all: AiEnv = {
    AI_MODEL: "env/all",
    AI_PROVIDER: "fake",
    COPILOT_MODEL: "env/copilot",
  };

  function idOf(env: AiEnv, feature = "copilot"): string {
    const model = client(env).model(feature) as unknown as { modelId: string };
    return model.modelId;
  }

  it("takes the feature's own env key first", () => {
    expect(idOf(all)).toBe("env/copilot");
  });

  it("takes config.ai.models next", () => {
    expect(idOf({ ...all, COPILOT_MODEL: "" })).toBe("config/copilot");
  });

  it("takes AI_MODEL next", () => {
    expect(idOf(all, "search")).toBe("env/all");
  });

  it("takes config.ai.defaultModel last", () => {
    expect(idOf({ AI_PROVIDER: "fake" }, "search")).toBe("config/default");
  });

  it("throws not_configured when no id resolves", () => {
    const empty = defineAi({
      defaultModel: "",
      models: {},
      providers: [fake()],
    }).create({ AI_PROVIDER: "fake" });

    expect(() => empty.model("copilot")).toThrow(
      expect.toSatisfy(
        (error: unknown) =>
          error instanceof AiError &&
          error.code === "not_configured" &&
          error.message.includes("COPILOT_MODEL")
      )
    );
  });

  it("reads the shipped config section when the registry sets none", () => {
    const shipped = defineAi({ providers: [fake()] }).create({
      AI_PROVIDER: "fake",
    });

    expect(shipped.modelId("search")).toBe(config.ai.defaultModel);
    expect(config.ai.defaultModel).toMatch(/^[a-z]+\/[\w.-]+$/);
  });

  it("does not read an inherited key as a feature's model", () => {
    expect(idOf({ AI_PROVIDER: "fake" }, "toString")).toBe("config/default");
  });
});

describe(featureModelKey, () => {
  it("upper-snake-cases the feature name", () => {
    expect(featureModelKey("copilot")).toBe("COPILOT_MODEL");
    expect(featureModelKey("supportChat")).toBe("SUPPORT_CHAT_MODEL");
    expect(featureModelKey("support-chat")).toBe("SUPPORT_CHAT_MODEL");
  });

  it("refuses a name that cannot be an env key", () => {
    expect(() => featureModelKey("1st")).toThrow(/must start with a letter/);
    expect(() => featureModelKey("a b")).toThrow(/must start with a letter/);
  });
});

describe("normalizeError", () => {
  it("returns the provider's AiError", () => {
    const error = client({ AI_PROVIDER: "fake" }).normalizeError(
      new Error("429")
    );

    expect(error.code).toBe("rate_limited");
    expect(error.retryable).toBeTruthy();
    expect(error.status).toBe(429);
  });

  it("passes an AiError through without asking the provider", () => {
    const original = new AiError("not_configured", "no model");
    const provider = fake({
      normalizeError() {
        throw new Error("must not run");
      },
    });

    expect(
      client({ AI_PROVIDER: "fake" }, provider).normalizeError(original)
    ).toBe(original);
  });

  it("gives unknown when the provider's normalizer throws", () => {
    const original = new Error("socket hang up");
    const provider = fake({
      normalizeError() {
        throw new TypeError("cannot read status");
      },
    });
    const error = client({ AI_PROVIDER: "fake" }, provider).normalizeError(
      original
    );

    expect.assert(error instanceof AiError);
    expect(error.code).toBe("unknown");
    expect(error.retryable).toBeFalsy();
    expect(error.cause).toBe(original);
  });

  it("gives unknown when the provider's normalizer returns something else", () => {
    const original = new Error("boom");
    const provider = fake({
      normalizeError: () => ({ code: "auth" }) as unknown as AiError,
    });
    const error = client({ AI_PROVIDER: "fake" }, provider).normalizeError(
      original
    );

    expect(error.code).toBe("unknown");
    expect(error.cause).toBe(original);
  });
});
