// Repo-only: runs on `node:test` via `pnpm test:modules`. `@repo/env` resolves through
// `scripts/ts-resolve-hook.ts` to the base template's env sources.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createEnv, EnvValidationError } from "@repo/env";
import { emailPreset } from "../../email/files/src/env-preset.ts";
import { sesEnvPreset } from "./env.ts";

const env = createEnv({ extends: [emailPreset, sesEnvPreset] });

const BLANK = {
  SES_REGION: "",
  SES_ACCESS_KEY_ID: "",
  SES_SECRET_ACCESS_KEY: "",
};

/** The `KEY (module)` labels a failed gate names. */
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

describe("email-ses preset: keys required by the selected provider", () => {
  it("passes on console with every SES key blank", () => {
    assert.deepEqual(
      failures({ EMAIL_PROVIDER: "console", EMAIL_FROM: "", ...BLANK }),
      []
    );
  });

  it("names all three SES keys on ses with them blank", () => {
    assert.deepEqual(
      failures({
        EMAIL_PROVIDER: "ses",
        EMAIL_FROM: "app@example.com",
        ...BLANK,
      }),
      [
        "SES_ACCESS_KEY_ID (email-ses)",
        "SES_REGION (email-ses)",
        "SES_SECRET_ACCESS_KEY (email-ses)",
      ]
    );
  });

  it("passes on ses with every key set", () => {
    assert.deepEqual(
      failures({
        EMAIL_PROVIDER: "ses",
        EMAIL_FROM: "app@example.com",
        SES_REGION: "eu-west-1",
        SES_ACCESS_KEY_ID: "AKIAEXAMPLE",
        SES_SECRET_ACCESS_KEY: "secret",
      }),
      []
    );
  });

  it("rejects a SES_REGION that is not a region name", () => {
    assert.deepEqual(
      failures({
        EMAIL_PROVIDER: "ses",
        EMAIL_FROM: "app@example.com",
        SES_REGION: "us-east",
        SES_ACCESS_KEY_ID: "AKIAEXAMPLE",
        SES_SECRET_ACCESS_KEY: "secret",
      }),
      ["SES_REGION (email-ses)"]
    );
  });
});
