// Repo-only: the descriptor does not ship this file. `scripts/provider-env-keys.test.ts` checks
// when each key is required; a descriptor states no default, so that check stays here.

import assert from "node:assert/strict";
import { it } from "node:test";
import { createEnv } from "@repo/env";
import { bulksmsdhakaEnvPreset } from "./env.ts";

it("defaults BULKSMSDHAKA_API_URL to the hosted API when it is blank", () => {
  const parsed = createEnv({ extends: [bulksmsdhakaEnvPreset] })({
    BULKSMSDHAKA_API_URL: "",
  });
  assert.equal(parsed.BULKSMSDHAKA_API_URL, "https://bulksmsdhaka.net");
});
