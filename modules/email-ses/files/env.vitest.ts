import { expect, test } from "vitest";
import { createEnv, EnvValidationError } from "@repo/env";
import { sesEnvPreset } from "./ses";

const env = createEnv({ extends: [sesEnvPreset] });
const KEYS = {
  EMAIL_PROVIDER: "ses",
  SES_ACCESS_KEY_ID: "AKIAEXAMPLE",
  SES_SECRET_ACCESS_KEY: "secret",
};

test("accepts a SES_REGION outside the US", () => {
  expect(() => env({ ...KEYS, SES_REGION: "eu-west-1" })).not.toThrow();
});

test("rejects a SES_REGION that is not a region name", () => {
  expect(() => env({ ...KEYS, SES_REGION: "us-east" })).toThrow(
    expect.toSatisfy((error) => {
      expect.assert(error instanceof EnvValidationError);
      expect(error.issues.map((issue) => issue.key)).toStrictEqual([
        "SES_REGION",
      ]);

      return true;
    })
  );
});
