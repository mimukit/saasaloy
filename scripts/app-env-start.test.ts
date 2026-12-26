// Guards the start check of the two SPAs (#295). `src/lib/auth.ts` defers an unset
// `PUBLIC_API_URL` to the first use, so a unit test can import it. That is safe only while
// `src/main.tsx` reads the environment before it builds the router: without the call, the
// app starts and shows the missing key as a screen error. Run it with `pnpm test:scripts`.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

const MODULES = join(import.meta.dirname, "../modules");

describe("an SPA reads its environment before it starts", () => {
  for (const [module, accessor] of [
    ["admin", "adminEnv"],
    ["app", "appEnv"],
  ] as const) {
    it(`${module} calls ${accessor}() before createRouter()`, () => {
      const source = readFileSync(
        join(MODULES, module, "files/src/main.tsx"),
        "utf-8"
      );
      const check = source.indexOf(`\n${accessor}();\n`);
      assert.notEqual(check, -1, `main.tsx does not call ${accessor}()`);
      assert.ok(check < source.indexOf("createRouter({"));
    });
  }
});
