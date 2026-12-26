import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  CONTAINER_SERVER,
  argumentError,
  databaseServer,
  expectedSpecs,
  JOURNEY_MODULES,
  offerManualMethods,
  placeWaitlistForm,
  sellPlanByHand,
  withDatabaseUrl,
  withLocalValues,
} from "./verify-e2e.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

describe("argumentError", () => {
  it("takes no argument, or --core", () => {
    assert.equal(argumentError([]), undefined);
    assert.equal(argumentError(["--core"]), undefined);
  });

  it("names an argument it does not take", () => {
    assert.equal(
      argumentError(["--drvier=postgres"]),
      "unknown argument(s) --drvier=postgres. This command takes --core only."
    );
  });
});

describe("placeWaitlistForm", () => {
  const page = [
    "---",
    'import Layout from "../layouts/Layout.astro";',
    "---",
    "  <main>",
    "    <Cta siteName={siteName} />",
    "  </main>",
  ].join("\n");

  it("adds the import and the island after the Cta", () => {
    const placed = placeWaitlistForm(page) ?? "";
    assert.match(
      placed,
      /import WaitlistForm from "@web\/components\/WaitlistForm";\nimport Layout/
    );
    assert.match(
      placed,
      /<Cta siteName=\{siteName\} \/>\n {4}<WaitlistForm client:load \/>/
    );
  });

  it("leaves a page that already holds the form alone", () => {
    const placed = placeWaitlistForm(page) ?? "";
    assert.equal(placeWaitlistForm(placed), placed);
  });

  it("returns undefined when an anchor is gone", () => {
    assert.equal(placeWaitlistForm(page.replace("<Cta", "<Footer")), undefined);
  });
});

describe("withDatabaseUrl", () => {
  it("replaces the line that is there", () => {
    assert.equal(
      withDatabaseUrl(
        "A=1\nDATABASE_URL=postgres://old/app\nB=2\n",
        "postgres://new/postgres"
      ),
      "A=1\nDATABASE_URL=postgres://new/postgres\nB=2\n"
    );
  });

  it("appends the key when the file has none", () => {
    assert.equal(
      withDatabaseUrl("A=1", "postgres://new/postgres"),
      "A=1\nDATABASE_URL=postgres://new/postgres\n"
    );
  });
});

describe("databaseServer", () => {
  it("falls back to the project's container when unset or empty", () => {
    assert.equal(databaseServer(), CONTAINER_SERVER);
    assert.equal(databaseServer(""), CONTAINER_SERVER);
  });

  it("takes the server the environment names", () => {
    assert.equal(
      databaseServer("postgres://ci/postgres"),
      "postgres://ci/postgres"
    );
  });
});

describe("withLocalValues", () => {
  it("fills each blank key it knows and leaves the other lines alone", () => {
    assert.equal(
      withLocalValues("A=1\nPAYMENT_PROVIDER=\nB=\nKV_PROVIDER=upstash\n", []),
      "A=1\nPAYMENT_PROVIDER=console\nB=\nKV_PROVIDER=upstash\n"
    );
  });

  it("lists the manual provider when it is installed", () => {
    assert.equal(
      withLocalValues("PAYMENT_PROVIDER=\n", ["payment-manual"]),
      "PAYMENT_PROVIDER=console,manual\n"
    );
  });
});

describe("offerManualMethods", () => {
  it("finds its anchors in the barrel payment ships", () => {
    const barrel = readFileSync(
      join(ROOT, "modules/payment/files/src/index.ts"),
      "utf-8"
    );
    assert.match(
      offerManualMethods(barrel) ?? "",
      /providers: \[manual\(\{ methods: \{ bkash: \{.*\}, cod: \{\} \} \}\), \.\.\.paymentProviders\]/
    );
    assert.equal(offerManualMethods("export {};"), undefined);
  });
});

describe("sellPlanByHand", () => {
  it("adds one plan at the end of the list subscription ships", () => {
    const shipped = readFileSync(
      join(ROOT, "modules/subscription/files/src/plans.ts"),
      "utf-8"
    );
    const wired = sellPlanByHand(shipped) ?? "";
    const at = wired.indexOf('  {\n    id: "by-hand"');
    const end = shipped.lastIndexOf("]);");
    assert.equal(wired.slice(0, at), shipped.slice(0, end));
    assert.match(
      wired.slice(at),
      /renewal: "payment",\n {4}trialDays: 3,\n {2}\},\n\]\);/
    );
    assert.equal(sellPlanByHand("export {};"), undefined);
  });
});

describe("the module set of a full run", () => {
  const shipped = readdirSync(join(ROOT, "modules"))
    .map((name) => join(ROOT, "modules", name))
    .flatMap((dir) =>
      ["files/e2e/specs", "files/specs"].map((folder) => join(dir, folder))
    )
    .filter((dir) => existsSync(dir))
    .flatMap((dir) =>
      readdirSync(dir)
        .filter((file) => file.endsWith(".spec.ts"))
        .map((file) => ({
          file,
          source: readFileSync(join(dir, file), "utf-8"),
        }))
    );

  /** The set with what each module in it depends on, which `add` brings in. */
  const installed = new Set<string>(["e2e"]);
  const visit = (name: string): void => {
    installed.add(name);
    const { dependsOn = [] } = JSON.parse(
      readFileSync(join(ROOT, "modules", name, "registry-item.json"), "utf-8")
    ) as { dependsOn?: string[] };
    for (const next of dependsOn.filter((item) => !installed.has(item))) {
      visit(next);
    }
  };
  for (const name of JOURNEY_MODULES) {
    visit(name);
  }

  it("holds every spec a module ships", () => {
    assert.deepEqual(
      expectedSpecs([...installed].filter((name) => name !== "e2e")).toSorted(),
      shipped.map(({ file }) => file).toSorted()
    );
  });

  it("holds every module a spec's tags name", () => {
    const tags = shipped.flatMap(({ source }) =>
      [...source.matchAll(/"@(?<tag>[a-z-]+)"/g)].map(
        (match) => match.groups?.tag ?? ""
      )
    );
    assert.deepEqual(
      [...new Set(tags)].filter((tag) => !installed.has(tag)),
      []
    );
  });

  it("gives each spec that opens a page an axe assertion", () => {
    assert.deepEqual(
      shipped
        .filter(
          ({ source }) =>
            source.includes(".goto(") &&
            !source.includes("await expectAccessible(")
        )
        .map(({ file }) => file),
      []
    );
  });
});
