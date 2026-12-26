// The development Postgres has a literal password, so its port must stay on the loopback
// address. Docker publishes a port with no address on every interface (#389).

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";

it("compose.yaml publishes each port on 127.0.0.1 only", () => {
  const source = readFileSync(
    new URL("../modules/database-postgres/files/compose.yaml", import.meta.url),
    "utf-8"
  );
  const ports = [...source.matchAll(/^\s+- "([^"]*:\d+)"$/gm)].map((m) => m[1]);
  assert.deepEqual(ports, ["127.0.0.1:5432:5432"]);
});
