// Repo-only: the descriptor does not ship this file. `scripts/provider-env-keys.test.ts` reads
// the EMAIL_FROM condition from the descriptor, so the rule itself is stated here (#390).

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createEnv, EnvValidationError } from "@repo/env";
import { emailPreset } from "./env-preset.ts";

const env = createEnv({ extends: [emailPreset] });

describe("EMAIL_FROM follows EMAIL_PROVIDER", () => {
  it("may stay blank on console", () => {
    assert.doesNotThrow(() =>
      env({ EMAIL_PROVIDER: "console", EMAIL_FROM: "" })
    );
  });

  for (const provider of ["cloudflare", "plunk", "reloop", "resend", "ses"]) {
    it(`is required on ${provider}`, () => {
      assert.throws(
        () => env({ EMAIL_PROVIDER: provider, EMAIL_FROM: "" }),
        (error) => {
          assert.ok(error instanceof EnvValidationError);
          assert.deepEqual(
            error.issues.map((issue) => `${issue.key} (${issue.module})`),
            ["EMAIL_FROM (@repo/email)"]
          );
          return true;
        }
      );
    });
  }
});
