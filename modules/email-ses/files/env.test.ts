// Repo-only: the descriptor does not ship this file. `scripts/provider-env-keys.test.ts` checks
// when each key is required; a descriptor states no value format, so that check stays here.

import assert from "node:assert/strict";
import { it } from "node:test";
import { createEnv, EnvValidationError } from "@repo/env";
import { sesEnvPreset } from "./env.ts";

const env = createEnv({ extends: [sesEnvPreset] });
const KEYS = {
  EMAIL_PROVIDER: "ses",
  SES_ACCESS_KEY_ID: "AKIAEXAMPLE",
  SES_SECRET_ACCESS_KEY: "secret",
};

it("accepts a SES_REGION outside the US", () => {
  assert.doesNotThrow(() => env({ ...KEYS, SES_REGION: "eu-west-1" }));
});

it("rejects a SES_REGION that is not a region name", () => {
  assert.throws(
    () => env({ ...KEYS, SES_REGION: "us-east" }),
    (error) => {
      assert.ok(error instanceof EnvValidationError);
      assert.deepEqual(
        error.issues.map((issue) => issue.key),
        ["SES_REGION"]
      );
      return true;
    }
  );
});
