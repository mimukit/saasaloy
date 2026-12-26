import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const SRC = fileURLToPath(new URL("../", import.meta.url));

// The first import, because a component that evaluates before the preamble throws.
const PREAMBLE_FIRST =
  /^(?:\s*\/\/[^\n]*\n|\s*\n)*import "@vitejs\/plugin-react\/preamble";/;

const mounters = readdirSync(SRC, { recursive: true, encoding: "utf-8" })
  .filter((path) => /\.(?:ts|tsx|astro)$/.test(path))
  .filter((path) => !path.endsWith(".test.ts"))
  .map((path) => join(SRC, path))
  .filter((path) =>
    /\b(?:createRoot|hydrateRoot)\(/.test(readFileSync(path, "utf-8"))
  );

describe("react preamble", () => {
  it("finds the module that mounts the docs islands", () => {
    assert.ok(
      mounters.some((path) => path.endsWith("docs-blocks-client.ts")),
      "no file under src/ calls createRoot, so this test checks nothing"
    );
  });

  for (const path of mounters) {
    it(`${relative(SRC, path)} imports the preamble first`, () => {
      assert.match(
        readFileSync(path, "utf-8"),
        PREAMBLE_FIRST,
        'A file that mounts React without a client:* directive starts with `import "@vitejs/plugin-react/preamble";`, or its components throw under `astro dev`.'
      );
    });
  }
});
