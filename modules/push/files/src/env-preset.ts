import { definePreset } from "@repo/env";
import { z } from "@repo/env/zod";
import { pushEnvPresets } from "./env-preset.generated";

// The environment keys the push capability reads. Keep them in step with the `envVars` of
// this module's descriptor: `pnpm test:scripts` in the saasaloy repo compares the two.

/** The capability's preset, then every provider's, from `./env-preset.generated.ts`. */
export const pushPreset = definePreset({
  module: "@repo/push",
  extends: [...pushEnvPresets],
  server: {
    PUSH_PROVIDER: z
      .string()
      .min(1)
      .describe(
        "Which installed provider sends push notifications: console or expo. Always required."
      ),
  },
});

/** The preset a service's `env.ts` folds in. */
export function pushEnv() {
  return pushPreset;
}
