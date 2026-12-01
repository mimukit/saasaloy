import { definePreset } from "@repo/env";
import { z } from "@repo/env/zod";

// `RELOOP_API_KEY` is required only while `EMAIL_PROVIDER` is `reloop`, so a project can keep
// the provider installed and develop on `console` with the key blank.

export const reloopEnvPreset = definePreset({
  module: "email-reloop",
  server: {
    RELOOP_API_KEY: z
      .string()
      .min(1)
      .optional()
      .describe("Reloop API key, the rl_... one from the Reloop dashboard."),
    RELOOP_API_URL: z
      .url()
      .default("https://reloop.sh")
      .describe(
        "Origin of the Reloop instance, without a path. Only a self-hosted instance needs to set it."
      ),
  },
  requiredWhen: { RELOOP_API_KEY: { key: "EMAIL_PROVIDER", is: "reloop" } },
});

export function reloopEnv() {
  return reloopEnvPreset;
}
