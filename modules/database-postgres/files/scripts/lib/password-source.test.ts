// Repo-only: it holds the values `password.ts` and its shipped test copy to the auth
// module's own source, and only this repo has both modules on disk.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { MIN_PASSWORD_LENGTH } from "./password.ts";

const read = (path: string) =>
  readFileSync(new URL(path, import.meta.url), "utf-8");

const AUTH = "../../../../auth/files/";

for (const name of ["DEV_PASSWORD", "DEV_PASSWORD_HASH"]) {
  it(`password.vitest.ts holds the seed's ${name}`, () => {
    const pattern = new RegExp(String.raw`const ${name} =\s*"([^"]+)";`);
    const seeded = pattern.exec(read(`${AUTH}db/seed/accounts.ts`))?.[1];
    assert.ok(seeded, `accounts.ts names no ${name}`);
    assert.equal(pattern.exec(read("password.vitest.ts"))?.[1], seeded);
  });
}

it("password.ts keeps the floor the auth module's sign-up applies", () => {
  assert.match(
    read(`${AUTH}src/auth.ts`),
    new RegExp(`const MIN_PASSWORD_LENGTH = ${String(MIN_PASSWORD_LENGTH)};`)
  );
});
