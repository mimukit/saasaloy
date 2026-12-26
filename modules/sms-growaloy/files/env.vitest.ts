// Repo-only: the descriptor does not ship this file. `scripts/provider-env-keys.test.ts` checks
// when each key is required; a descriptor states no default, so that check stays here.

import assert from "node:assert/strict";
import { it } from "node:test";
import { createEnv } from "@repo/env";
import { growaloyEnvPreset } from "./env.ts";

it("defaults GROWALOY_API_URL to the hosted API when it is blank", () => {
  const parsed = createEnv({ extends: [growaloyEnvPreset] })({
    GROWALOY_API_URL: "",
  });
  assert.equal(parsed.GROWALOY_API_URL, "https://api.growaloy.com");
});
