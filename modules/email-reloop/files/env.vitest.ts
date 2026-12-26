import { expect, test } from "vitest";
import { createEnv } from "@repo/env";
import { reloopEnvPreset } from "./reloop";

test("defaults RELOOP_API_URL to the hosted API when it is blank", () => {
  const parsed = createEnv({ extends: [reloopEnvPreset] })({
    RELOOP_API_URL: "",
  });

  expect(parsed.RELOOP_API_URL).toBe("https://reloop.sh");
});
