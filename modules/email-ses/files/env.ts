import { definePreset } from "@repo/env";
import { z } from "@repo/env/zod";

// The keys are required only while `EMAIL_PROVIDER` is `ses`, so a project can keep the provider
// installed and develop on `console` with all three blank.

export const sesEnvPreset = definePreset({
  module: "email-ses",
  server: {
    SES_REGION: z
      .string()
      .regex(
        /^[a-z]{2}(-[a-z]+)+-\d$/,
        "must be an AWS region name, such as us-east-1"
      )
      .optional()
      .describe(
        "The AWS region the SES identity is verified in, such as us-east-1."
      ),
    SES_ACCESS_KEY_ID: z
      .string()
      .min(1)
      .optional()
      .describe("Access key id of an IAM user allowed ses:SendEmail only."),
    SES_SECRET_ACCESS_KEY: z
      .string()
      .min(1)
      .optional()
      .describe("Secret access key paired with SES_ACCESS_KEY_ID."),
  },
  requiredWhen: {
    SES_REGION: { key: "EMAIL_PROVIDER", is: "ses" },
    SES_ACCESS_KEY_ID: { key: "EMAIL_PROVIDER", is: "ses" },
    SES_SECRET_ACCESS_KEY: { key: "EMAIL_PROVIDER", is: "ses" },
  },
});

export function sesEnv() {
  return sesEnvPreset;
}
