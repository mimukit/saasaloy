import { expect, test } from "vitest";
import { createEnv } from "@repo/env";
import { whiteinfobdEnvPreset } from "./whiteinfobd";

test("defaults WHITEINFOBD_API_URL to the hosted API when it is blank", () => {
  const parsed = createEnv({ extends: [whiteinfobdEnvPreset] })({
    WHITEINFOBD_API_URL: "",
  });

  expect(parsed.WHITEINFOBD_API_URL).toBe("https://sms.whiteinfobd.com");
});
