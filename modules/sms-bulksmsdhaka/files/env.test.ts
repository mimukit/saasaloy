// Gate tests for the conditional sms-bulksmsdhaka key: the sms core's preset and this provider's
// preset, composed through the real `createEnv` the way `apps/api/src/env.ts` folds them in.
// Repo-only: the descriptor does not ship this file. `@repo/env` resolves through
// `scripts/ts-resolve-hook.ts` to the base template's env sources.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createEnv, EnvValidationError } from "@repo/env";
import { smsPreset } from "../../sms/files/src/env-preset.ts";
import { bulksmsdhakaEnvPreset } from "./env.ts";

const env = createEnv({ extends: [smsPreset, bulksmsdhakaEnvPreset] });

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

describe("sms-bulksmsdhaka preset: key required only while SMS_PROVIDER selects bulksmsdhaka", () => {
  it("passes on console with the bulksmsdhaka key blank", () => {
    assert.deepEqual(
      failures({ BULKSMSDHAKA_API_KEY: "", SMS_PROVIDER: "console" }),
      []
    );
  });

  it("names the blank bulksmsdhaka key on bulksmsdhaka", () => {
    assert.deepEqual(
      failures({ BULKSMSDHAKA_API_KEY: "", SMS_PROVIDER: "bulksmsdhaka" }),
      ["BULKSMSDHAKA_API_KEY (sms-bulksmsdhaka)"]
    );
  });

  it("passes on bulksmsdhaka with the key set, and defaults the API URL", () => {
    const parsed = env({
      BULKSMSDHAKA_API_KEY: "key",
      SMS_PROVIDER: "bulksmsdhaka",
    }) as Record<string, unknown>;
    assert.equal(parsed.BULKSMSDHAKA_API_URL, "https://bulksmsdhaka.net");
  });
});
