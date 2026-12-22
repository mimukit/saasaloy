import { definePreset } from "@repo/env";
import { z } from "@repo/env/zod";

/** The environment keys the Growaloy sms provider reads. */
export const growaloyEnvPreset = definePreset({
  module: "sms-growaloy",
  server: {
    GROWALOY_API_KEY: z
      .string()
      .min(1)
      .optional()
      .describe(
        "Growaloy API key with the messages:write and messages:read scopes, from Settings > API keys. Sent as a Bearer header."
      ),
    GROWALOY_API_URL: z
      .url()
      .default("https://api.growaloy.com")
      .describe(
        "Base URL of the Growaloy API, host only. Only a test host needs it."
      ),
  },
  // Required only while SMS_PROVIDER is growaloy, so a project can keep this provider
  // installed and run on another one with the key blank.
  requiredWhen: {
    GROWALOY_API_KEY: { key: "SMS_PROVIDER", is: "growaloy" },
  },
});

export function growaloyEnv() {
  return growaloyEnvPreset;
}
