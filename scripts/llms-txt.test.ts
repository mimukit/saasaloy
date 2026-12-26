// Checks that every link in the root `llms.txt` resolves to a file in this repo (issue
// #228, plan 0074). `llms.txt` is the first file an agent reads when it wants to build a
// product with Saasaloy, so a dead link there sends the agent nowhere with no error.
//
// A link is either relative to the repo root or a GitHub URL into this repo
// (`https://github.com/mimukit/saasaloy/blob/main/<path>`), which the agent can fetch
// without a clone. Both forms must name a file that exists. The reader lives in
// `scripts/llms-txt.ts`, which the release preflight shares. Run it with
// `pnpm test:scripts`.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { links, repoPath } from "./llms-txt.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

/** The public site. `astro.config.mjs` holds the same origin as `site`. */
const SITE_URL = "https://saasaloy.com/";
const REPO_URL = "https://github.com/mimukit/saasaloy/";

describe("the link reader", () => {
  it("maps a GitHub blob URL to a repo path", () => {
    assert.equal(
      repoPath(`${REPO_URL}blob/main/docs/wiki/index.md#top`),
      "docs/wiki/index.md"
    );
  });

  it("keeps a relative path, and ignores an outside URL", () => {
    assert.equal(repoPath("./README.md"), "README.md");
    assert.equal(repoPath("https://example.com/x"), undefined);
  });

  it("finds every Markdown link", () => {
    assert.deepEqual(links("[a](x.md) and [b](https://y.test/z)"), [
      "x.md",
      "https://y.test/z",
    ]);
  });
});

describe("llms.txt", () => {
  const path = join(ROOT, "llms.txt");

  it("names the schemaVersion that `add --dry-run --json` prints (#389)", () => {
    const source = readFileSync(
      join(ROOT, "packages/cli/src/commands/add.ts"),
      "utf-8"
    );
    const version = /ADD_JSON_SCHEMA_VERSION = (\d+)/.exec(source)?.[1];
    assert.ok(version, "add.ts exports no ADD_JSON_SCHEMA_VERSION");
    assert.ok(
      readFileSync(path, "utf-8").includes(
        `\`${version}\` for \`add --dry-run\``
      )
    );
  });

  it("exists at the repo root", () => {
    assert.ok(existsSync(path), "llms.txt is missing");
  });

  it("links only to files that exist in this repo", () => {
    const hrefs = links(readFileSync(path, "utf-8"));
    assert.ok(hrefs.length > 0, "llms.txt has no links");
    const broken = hrefs.filter((href) => {
      // A link to the public site must name a route the site serves: a file under
      // apps/web/src/pages with that path and the `.ts` of an endpoint.
      if (href.startsWith(SITE_URL)) {
        const route = href.slice(SITE_URL.length).split("#")[0];
        return !existsSync(join(ROOT, "apps/web/src/pages", `${route}.ts`));
      }
      const target = repoPath(href);
      return target === undefined || !existsSync(join(ROOT, target));
    });
    assert.deepEqual(broken, []);
  });
});
