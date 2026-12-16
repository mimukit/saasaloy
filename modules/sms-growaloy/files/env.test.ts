// Gate tests for the conditional sms-growaloy key: the sms core's preset and this provider's
// preset, composed through the real `createEnv` the way `apps/api/src/env.ts` folds them in.
// Repo-only: the descriptor does not ship this file. `@repo/env` resolves through
// `scripts/ts-resolve-hook.ts` to the base template's env sources.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createEnv, EnvValidationError } from "@repo/env";
import { smsPreset } from "../../sms/files/src/env-preset.ts";
import { growaloyEnvPreset } from "./env.ts";

const env = createEnv({ extends: [smsPreset, growaloyEnvPreset] });

/** The `KEY (module)` labels a failed gate names, sorted. */
function failures(source: Record<string, string>): string[] {
  try {
    env(source);
  } catch (error) {
    assert.ok(error instanceof EnvValidationError);
    return error.issues
      .map((issue) => `${issue.key} (${issue.module})`)
      .toSorted();
  }
  return [];
}

describe("sms-growaloy preset: key required only while SMS_PROVIDER selects growaloy", () => {
  it("passes on console with the growaloy key blank", () => {
    assert.deepEqual(
      failures({ GROWALOY_API_KEY: "", SMS_PROVIDER: "console" }),
      []
    );
  });

  it("names the blank growaloy key on growaloy", () => {
    assert.deepEqual(
      failures({ GROWALOY_API_KEY: "", SMS_PROVIDER: "growaloy" }),
      ["GROWALOY_API_KEY (sms-growaloy)"]
    );
  });

  it("passes on growaloy with the key set, and defaults the API URL", () => {
    const parsed = env({
      GROWALOY_API_KEY: "key",
      SMS_PROVIDER: "growaloy",
    }) as Record<string, unknown>;
    assert.equal(parsed.GROWALOY_API_URL, "https://api.growaloy.com");
  });
});
