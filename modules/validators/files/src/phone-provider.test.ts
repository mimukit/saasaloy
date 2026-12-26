// Repo-only: it holds the regex `phone.vitest.ts` copies to the one the sms provider in
// another module checks, and only this repo has both modules on disk.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";

const read = (path: string) =>
  readFileSync(new URL(path, import.meta.url), "utf-8");

it("phone.vitest.ts copies the recipient regex sms-khudebarta checks", () => {
  const copied = /const PROVIDER_NUMBER = (\/.+\/);/.exec(
    read("phone.vitest.ts")
  )?.[1];
  assert.ok(copied, "phone.vitest.ts names no PROVIDER_NUMBER");
  assert.ok(
    read("../../../sms-khudebarta/files/khudebarta.ts").includes(
      `BANGLADESH_NUMBER = ${copied}`
    ),
    "khudebarta.ts changed its BANGLADESH_NUMBER regex; update PROVIDER_NUMBER and phone.ts"
  );
});
