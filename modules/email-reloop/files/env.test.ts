// Repo-only: the descriptor does not ship this file. `scripts/provider-env-keys.test.ts` checks
// when each key is required; a descriptor states no default, so that check stays here.

import assert from "node:assert/strict";
import { it } from "node:test";
import { createEnv } from "@repo/env";
import { reloopEnvPreset } from "./env.ts";

it("defaults RELOOP_API_URL to the hosted API when it is blank", () => {
  const parsed = createEnv({ extends: [reloopEnvPreset] })({
    RELOOP_API_URL: "",
  });
  assert.equal(parsed.RELOOP_API_URL, "https://reloop.sh");
});
