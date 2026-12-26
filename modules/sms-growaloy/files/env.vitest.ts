import { expect, test } from "vitest";
import { createEnv } from "@repo/env";
import { growaloyEnvPreset } from "./growaloy";

test("defaults GROWALOY_API_URL to the hosted API when it is blank", () => {
  const parsed = createEnv({ extends: [growaloyEnvPreset] })({
    GROWALOY_API_URL: "",
  });

  expect(parsed.GROWALOY_API_URL).toBe("https://api.growaloy.com");
});
