import { expect, test } from "vitest";
import { createEnv } from "@repo/env";
import { bulksmsdhakaEnvPreset } from "./bulksmsdhaka";

test("defaults BULKSMSDHAKA_API_URL to the hosted API when it is blank", () => {
  const parsed = createEnv({ extends: [bulksmsdhakaEnvPreset] })({
    BULKSMSDHAKA_API_URL: "",
  });

  expect(parsed.BULKSMSDHAKA_API_URL).toBe("https://bulksmsdhaka.net");
});
