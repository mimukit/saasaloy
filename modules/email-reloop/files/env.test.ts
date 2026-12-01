// The email core's preset and this provider's preset, composed through the real `createEnv`.
// Repo-only: it runs on `node:test` via `pnpm test:modules`.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createEnv, EnvValidationError } from "@repo/env";
import { emailPreset } from "../../email/files/src/env-preset.ts";
import { reloopEnvPreset } from "./env.ts";

const env = createEnv({ extends: [emailPreset, reloopEnvPreset] });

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

describe("email-reloop preset: RELOOP_API_KEY follows EMAIL_PROVIDER", () => {
  it("passes on console with EMAIL_FROM and RELOOP_API_KEY blank", () => {
    assert.deepEqual(
      failures({
        EMAIL_PROVIDER: "console",
        EMAIL_FROM: "",
        RELOOP_API_KEY: "",
      }),
      []
    );
  });

  it("names both keys on reloop with both blank", () => {
    assert.deepEqual(
      failures({
        EMAIL_PROVIDER: "reloop",
        EMAIL_FROM: "",
        RELOOP_API_KEY: "",
      }).toSorted(),
      ["EMAIL_FROM (@repo/email)", "RELOOP_API_KEY (email-reloop)"]
    );
  });

  it("passes on reloop with both keys set and defaults RELOOP_API_URL", () => {
    assert.deepEqual(
      failures({
        EMAIL_PROVIDER: "reloop",
        EMAIL_FROM: "app@example.com",
        RELOOP_API_KEY: "rl_test",
      }),
      []
    );
    const parsed = env({
      EMAIL_PROVIDER: "reloop",
      EMAIL_FROM: "app@example.com",
      RELOOP_API_KEY: "rl_test",
    }) as { RELOOP_API_URL?: string };
    assert.equal(parsed.RELOOP_API_URL, "https://reloop.sh");
  });
});
