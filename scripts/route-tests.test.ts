// Guards the route tests (#243, plan 0080 Phase 5). Every endpoint a module mounts is
// requested by a test some module ships, so a project with testing on has no route that
// answers untested.
//
// The endpoints come from `route-declarations.ts`, which reads the chain each `api.routes`
// row mounts. A test counts when its text holds the endpoint's path, with any value in
// place of a param. That proves a request to the path is written, not its method or what it
// checks: the review of a route test still looks for the success, 401, 403 and 400 cases.
//
// Run it with `pnpm test:scripts`.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { shippedFiles } from "../packages/cli/test/support/module-resolver.ts";
import type { ShippedFile } from "../packages/cli/test/support/module-resolver.ts";
import { fullPath, mountedChains, routeLinks } from "./route-declarations.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (path: string) => readFileSync(join(ROOT, path), "utf-8");

const files = shippedFiles();

interface Endpoint {
  file: string;
  method: string;
  module: string;
  path: string;
}

const endpoints: Endpoint[] = mountedChains(ROOT).flatMap((chain) =>
  routeLinks(read(chain.file), chain.exportName).map((link) => ({
    file: chain.file,
    method: link.method.toUpperCase(),
    module: chain.module,
    path: fullPath(chain.mount, link.path),
  }))
);

/**
 * Endpoints that shipped before this guard and have no test yet. Take a row out when its
 * test lands. A new endpoint ships with its test, so this list never grows.
 */
const PENDING = [
  "ecommerce: GET /shop/zones",
  "ecommerce: PATCH /shop/cart/items/:variantId",
  "ecommerce: DELETE /shop/cart/items/:variantId",
  "ecommerce: GET /admin/shop/products/search",
  "ecommerce: POST /admin/shop/products/:id/images",
  "ecommerce: DELETE /admin/shop/images/:id",
  "ecommerce: GET /admin/shop/categories",
  "ecommerce: POST /admin/shop/categories",
  "ecommerce: GET /admin/shop/orders/awaiting-call-count",
  "ecommerce: GET /admin/shop/customers",
  "ecommerce: GET /admin/shop/customers/lookup",
  "ecommerce: GET /admin/shop/customers/search",
  "ecommerce: PATCH /admin/shop/zones/:id",
  "ecommerce: DELETE /admin/shop/zones/:id",
];

/** Matches a string or template literal in a test that requests `path`. */
function requestOf(path: string): RegExp {
  const body = path
    .split("/")
    .map((part) => {
      if (part === "*") {
        return ".+";
      }
      return part.startsWith(":")
        ? "(?:\\$\\{[^}]+\\}|[^/\"'`?$]+)"
        : part.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
    })
    .join("/");
  return new RegExp(`["'\`]${body}(?:["'\`?]|\\$\\{)`);
}

/** The endpoints no shipped test requests, by module and path. */
function untested(shipped: ShippedFile[]): string[] {
  const tests = shipped
    .filter((file) => file.target.endsWith(".test.ts"))
    .map((file) => read(file.source));
  const reasons = new Set(
    shipped.filter((file) => file.entry.untested).map((file) => file.source)
  );
  return endpoints
    .filter(({ file }) => !reasons.has(file))
    .filter(({ path }) => !tests.some((text) => requestOf(path).test(text)))
    .map(({ method, module, path }) => `${module}: ${method} ${path}`);
}

describe("the route tests", () => {
  it("request every endpoint a module mounts", (t) => {
    const missing = untested(files);
    t.diagnostic(
      `${String(endpoints.length - missing.length)} of ${String(endpoints.length)} endpoints have a shipped test`
    );
    assert.deepEqual(missing, PENDING);
  });

  it("fail this guard when a descriptor drops one", () => {
    const dropped = files.filter(
      (file) => file.target !== "apps/api/src/routes/waitlist.test.ts"
    );
    assert.equal(dropped.length, files.length - 1);
    assert.deepEqual(
      untested(dropped).filter((endpoint) => !PENDING.includes(endpoint)),
      ["waitlist: POST /waitlist"]
    );
  });

  it("match a path with a value in place of each param, and nothing longer", () => {
    const pattern = requestOf("/things/:id/parts");
    const holding = (text: string) => text.replaceAll("$ID", `\${id}`);
    for (const text of [
      '"/things/absent/parts"',
      "`/things/$ID/parts`",
      "`/things/$ID/parts?limit=1`",
    ]) {
      assert.match(holding(text), pattern);
    }
    for (const text of ['"/things/parts"', "`/things/$ID/parts/$ID`"]) {
      assert.doesNotMatch(holding(text), pattern);
    }
  });
});
