import { definePreset } from "@repo/env";
import { z } from "@repo/env/zod";

// `RESEND_API_KEY` is required only while `EMAIL_PROVIDER` is `resend`, so a project can keep
// the provider installed and develop on `console` with the key blank.

export const resendEnvPreset = definePreset({
  module: "email-resend",
  server: {
    RESEND_API_KEY: z
      .string()
      .min(1)
      .optional()
      .describe(
        "Resend API key, the re_... one from the dashboard under API Keys, with sending access."
      ),
  },
  requiredWhen: { RESEND_API_KEY: { key: "EMAIL_PROVIDER", is: "resend" } },
});

export function resendEnv() {
  return resendEnvPreset;
}
