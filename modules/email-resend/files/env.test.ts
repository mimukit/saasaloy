// Repo-only: the descriptor ships `resend.ts` and `env.ts`, and this file runs on `node:test`
// via `pnpm test:modules`. `@repo/env` resolves through `scripts/ts-resolve-hook.ts`.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createEnv, EnvValidationError } from "@repo/env";
import { emailPreset } from "../../email/files/src/env-preset.ts";
import { resendEnvPreset } from "./env.ts";

const env = createEnv({ extends: [emailPreset, resendEnvPreset] });

/** The `KEY (module)` labels a failed gate names, in its order. */
function failures(source: Record<string, string>): string[] {
  try {
    env(source);
  } catch (error) {
    assert.ok(error instanceof EnvValidationError);
    return error.issues.map((issue) => `${issue.key} (${issue.module})`);
  }
  return [];
}

describe("email-resend preset: key required by the selected provider", () => {
  it("passes on console with EMAIL_FROM and RESEND_API_KEY blank", () => {
    assert.deepEqual(
      failures({
        EMAIL_PROVIDER: "console",
        EMAIL_FROM: "",
        RESEND_API_KEY: "",
      }),
      []
    );
  });

  it("names both keys on resend with both blank", () => {
    assert.deepEqual(
      failures({
        EMAIL_PROVIDER: "resend",
        EMAIL_FROM: "",
        RESEND_API_KEY: "",
      }).toSorted(),
      ["EMAIL_FROM (@repo/email)", "RESEND_API_KEY (email-resend)"]
    );
  });

  it("names EMAIL_FROM only on plunk with both blank", () => {
    assert.deepEqual(
      failures({ EMAIL_PROVIDER: "plunk", EMAIL_FROM: "", RESEND_API_KEY: "" }),
      ["EMAIL_FROM (@repo/email)"]
    );
  });

  it("passes on resend with both keys set", () => {
    assert.deepEqual(
      failures({
        EMAIL_PROVIDER: "resend",
        EMAIL_FROM: "app@example.com",
        RESEND_API_KEY: "re_test",
      }),
      []
    );
  });
});
