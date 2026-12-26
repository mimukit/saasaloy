// Tests for the pure parts of `scripts/verify-a11y-admin.ts`: which pages a run covers and
// which findings fail it. The browser run needs a seeded playground, so it is a by-hand and
// nightly job. Run these with `pnpm test:scripts`.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  ACCEPTED,
  judge,
  parentOf,
  readRoutes,
  report,
  routeFor,
} from "./verify-a11y-admin.ts";
import type { Violation } from "./verify-a11y-admin.ts";

const ROUTES = [
  "/",
  "/login",
  "/users",
  "/cms/$collection/$entryId",
  "/cms/$collection/new",
  "/cms/$collection",
];

const found: Violation = {
  help: "Buttons must have discernible text",
  html: '<button data-slot="select-trigger">',
  impact: "critical",
  route: "/payments",
  rule: "button-name",
  state: "page",
  target: "#method",
  view: "360px dark",
  why: "no text",
};

describe("readRoutes", () => {
  it("reads every page of the shipped admin's route tree", () => {
    const source = readFileSync(
      join(import.meta.dirname, "../modules/admin/files/src/routeTree.gen.ts"),
      "utf-8"
    );
    const routes = readRoutes(source);
    for (const route of ["/", "/login", "/users", "/activity", "/members"]) {
      assert.ok(routes.includes(route), `${route} is missing`);
    }
  });

  it("reads nothing from a file with no route tree", () => {
    assert.deepEqual(readRoutes("export {};"), []);
  });
});

describe("routeFor", () => {
  it("prefers a fixed segment over a param", () => {
    assert.equal(routeFor(ROUTES, "/cms/blog/new"), "/cms/$collection/new");
    assert.equal(routeFor(ROUTES, "/cms/blog/42"), "/cms/$collection/$entryId");
  });

  it("finds no route for an unknown path", () => {
    assert.equal(routeFor(ROUTES, "/nothing"), undefined);
  });
});

describe("parentOf", () => {
  it("finds the page that lists a record", () => {
    assert.equal(
      parentOf(ROUTES, "/cms/$collection/$entryId"),
      "/cms/$collection"
    );
  });

  it("falls back to the dashboard, whose nav links to a section", () => {
    assert.equal(parentOf(ROUTES, "/cms/$collection"), "/");
  });
});

describe("judge", () => {
  it("fails on serious and critical findings only", () => {
    const { failing, lesser } = judge(
      [
        found,
        { ...found, impact: "serious" },
        { ...found, impact: "moderate" },
      ],
      []
    );
    assert.deepEqual(
      failing.map(({ impact }) => impact),
      ["critical", "serious"]
    );
    assert.equal(lesser.length, 1);
  });

  it("lets an accepted element through on its own page and rule only", () => {
    const entry = {
      element: "select-trigger",
      reason: "a test",
      route: "/payments",
      rule: "button-name",
    };
    const elsewhere = { ...found, route: "/users" };
    const otherRule = { ...found, rule: "label" };
    const { failing, unused } = judge([found, elsewhere, otherRule], [entry]);
    assert.deepEqual(failing, [elsewhere, otherRule]);
    assert.deepEqual(unused, []);
  });

  it("keeps an entry for one theme out of the other", () => {
    const entry = {
      element: "select-trigger",
      reason: "a test",
      route: "/payments",
      rule: "button-name",
      theme: "dark" as const,
    };
    const light = { ...found, view: "360px light" };
    assert.deepEqual(judge([found, light], [entry]).failing, [light]);
  });

  it("reports an accepted entry that matches nothing", () => {
    const entry = { element: "x", reason: "a test", route: "/", rule: "label" };
    assert.deepEqual(judge([], [entry]).unused, [entry]);
  });

  it("holds a reason for every accepted entry", () => {
    for (const { element, reason, route } of ACCEPTED) {
      assert.ok(element.length > 0 && reason.length > 40, route);
    }
  });
});

// The scan reads these two marks out of the shell's markup. Without them an error screen
// passes as a page.
describe("the shell's markup", () => {
  const shell = (file: string) =>
    readFileSync(
      join(import.meta.dirname, "../modules/shell/files/ui/blocks/shell", file),
      "utf-8"
    );

  it("shows the code of an error screen in a mono line", () => {
    assert.match(
      shell("error-state.tsx"),
      /<EmptyHeader>[\s\S]*<p className="[^"]*font-mono[^"]*">\s*\{code\}/
    );
  });

  it("names the close button of a detail panel", () => {
    assert.match(
      shell("detail-panel.tsx"),
      /aria-label=\{`Close \$\{title\}`\}/
    );
  });
});

describe("report", () => {
  it("prints the page, the rule and the element once for all its views", () => {
    const text = report([found, { ...found, view: "1280px light" }]).join("\n");
    assert.match(text, /button-name \(critical\)/);
    assert.equal(text.split("/payments: <button").length, 2);
    assert.match(text, /360px dark at #method/);
    assert.match(text, /1280px light at #method/);
  });
});
