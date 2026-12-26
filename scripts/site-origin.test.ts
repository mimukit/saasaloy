// The template's site has one public origin, `PUBLIC_SITE_URL`. The canonical URLs always
// read it. The sitemap and robots.txt take it from Astro's `site`, so a literal there, or a
// static robots.txt, names another host as soon as a deploy sets only the key.
//
// The web app's own test covers the robots.txt text. This one holds the two files that no
// test can load without a scaffold.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

const web = join(
  import.meta.dirname,
  "../packages/cli/templates/base/apps/web"
);

describe("the template site's origin", () => {
  it("comes from PUBLIC_SITE_URL in astro.config.mjs", () => {
    const config = readFileSync(join(web, "astro.config.mjs"), "utf-8");
    assert.match(config, /^ {2}site: PUBLIC_SITE_URL,$/m);
  });

  it("reaches robots.txt through a route, not a static file", () => {
    assert.equal(existsSync(join(web, "public/robots.txt")), false);
    assert.equal(existsSync(join(web, "src/pages/robots.txt.ts")), true);
  });
});
