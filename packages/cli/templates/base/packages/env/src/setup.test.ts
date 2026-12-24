import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { readEnvFile } from "./env-file.ts";
import { SERVICES } from "./services.ts";
import type { Service } from "./services.ts";
import { setupServices, writeExampleDefaults } from "./setup.ts";
import { EnvError, local } from "./sources.ts";
import type { EnvSource } from "./sources.ts";

// Every write lands in a temp directory, and the value source is a fake. Nothing here
// opens a connection or touches a file outside `roots`.

/** Idempotent, because `saasaloy add api` adds the same row to the `env.services` table. */
function addService(service: Service): Service {
  const existing = SERVICES.find((row) => row.name === service.name);
  if (existing) {
    return existing;
  }
  SERVICES.push(service);
  return service;
}

const api = addService({
  name: "api",
  file: "apps/api/.env",
  environment: "dev",
  omit: [],
});
const ops = addService({
  name: "ops",
  file: "ops/.env",
  environment: "prod",
  omit: ["DATABASE_URL"],
});

const roots: string[] = [];

after(() => {
  for (const root of roots) {
    rmSync(root, { recursive: true, force: true });
  }
});

const EXAMPLE = [
  "# @services api",
  "",
  "# what A is",
  "A=local",
  "",
  "# Blank on purpose",
  "B=",
  "",
  "# the branch database",
  "DATABASE_URL=",
  "",
].join("\n");

function makeRoot(example = EXAMPLE): string {
  const root = mkdtempSync(path.join(tmpdir(), "env-setup-"));
  roots.push(root);
  mkdirSync(path.join(root, "packages/env"), { recursive: true });
  writeFileSync(path.join(root, "packages/env/.env.example"), example);
  return root;
}

function fakeSource(values: Record<string, string>): EnvSource {
  return {
    name: "fake",
    load: async () => await Promise.resolve(new Map(Object.entries(values))),
  };
}

function unreachable(): EnvSource {
  return {
    name: "fake",
    load: async () => {
      await Promise.resolve();
      throw new EnvError("The value source did not answer.", {
        code: "unreachable",
      });
    },
  };
}

const processEnv: Record<string, string | undefined> = {};

describe("setupServices", () => {
  it("writes a service's file from the example and the source", async () => {
    const root = makeRoot();
    const report = await setupServices({
      root,
      environment: "dev",
      services: [api],
      source: fakeSource({ A: "from-source", DATABASE_URL: "postgres://x" }),
      processEnv,
    });
    assert.equal(report.kind, "written");
    assert.deepEqual(
      report.services.map((service) => ({
        file: service.file,
        created: service.created,
      })),
      [{ file: "apps/api/.env", created: true }]
    );
    const written = readFileSync(path.join(root, "apps/api/.env"), "utf-8");
    assert.match(written, /# what A is\nA=from-source/);
    assert.match(written, /B=\n/);
  });

  describe("a # @generate-local key", () => {
    const SECRET_EXAMPLE = [
      "# @services api worker",
      "",
      "# @generate-local",
      "# signs the links",
      "LINK_SECRET=",
      "",
    ].join("\n");
    const worker = addService({
      name: "worker",
      file: "apps/worker/.env",
      environment: "dev",
      omit: [],
    });
    const secretIn = (root: string, file: string): string =>
      readEnvFile(path.join(root, file)).values.get("LINK_SECRET") ?? "";
    const run = async (
      root: string,
      services: Service[],
      values: Record<string, string> = {}
    ) =>
      await setupServices({
        root,
        environment: "dev",
        services,
        source: fakeSource(values),
        processEnv,
      });

    it("gets one random value that every service shares and a second run keeps", async () => {
      const root = makeRoot(SECRET_EXAMPLE);
      const report = await run(root, [api, worker]);
      assert.equal(report.kind, "written");
      assert.deepEqual(
        report.services.map((service) => service.generatedKeys),
        [["LINK_SECRET"], ["LINK_SECRET"]]
      );
      const first = secretIn(root, "apps/api/.env");
      assert.equal(Buffer.from(first, "base64").length, 32);
      assert.equal(secretIn(root, "apps/worker/.env"), first);

      const again = await run(root, [api, worker]);
      assert.equal(again.kind, "written");
      assert.deepEqual(again.services[0]?.generatedKeys, []);
      assert.equal(secretIn(root, "apps/api/.env"), first);
      assert.notEqual(first, "");

      const other = makeRoot(SECRET_EXAMPLE);
      await run(other, [api]);
      assert.notEqual(secretIn(other, "apps/api/.env"), first);
    });

    it("takes the value another service's file already holds", async () => {
      const root = makeRoot(SECRET_EXAMPLE);
      await run(root, [worker]);
      const held = secretIn(root, "apps/worker/.env");
      await run(root, [api, worker]);
      assert.equal(secretIn(root, "apps/api/.env"), held);
    });

    it("leaves a value the source holds alone", async () => {
      const root = makeRoot(SECRET_EXAMPLE);
      const report = await run(root, [api], { LINK_SECRET: "typed" });
      assert.equal(report.kind, "written");
      assert.deepEqual(report.services[0]?.generatedKeys, []);
      assert.equal(secretIn(root, "apps/api/.env"), "typed");
    });

    it("is never generated for production, which fails naming the key", async () => {
      const root = makeRoot(SECRET_EXAMPLE.replace("api worker", "ops"));
      await assert.rejects(
        setupServices({
          root,
          environment: "prod",
          services: [ops],
          source: fakeSource({}),
          processEnv,
        }),
        /ops has no value for LINK_SECRET/
      );
      assert.equal(existsSync(path.join(root, "ops/.env")), false);
    });

    it("stays blank under --example", () => {
      const root = makeRoot(SECRET_EXAMPLE);
      writeExampleDefaults({ root, services: [api] });
      assert.equal(secretIn(root, "apps/api/.env"), "");
    });
  });

  it("keeps a checkout-owned key this checkout already set", async () => {
    const root = makeRoot();
    mkdirSync(path.join(root, "apps/api"), { recursive: true });
    writeFileSync(
      path.join(root, "apps/api/.env"),
      "A=old\nB=\nDATABASE_URL=postgres://branch\n"
    );
    await setupServices({
      root,
      environment: "dev",
      services: [api],
      source: fakeSource({
        A: "from-source",
        DATABASE_URL: "postgres://shared",
      }),
      processEnv,
    });
    const { values } = readEnvFile(path.join(root, "apps/api/.env"));
    assert.equal(values.get("DATABASE_URL"), "postgres://branch");
    assert.equal(values.get("A"), "from-source");
  });

  it("carries a leftover .dev.vars across and deletes it", async () => {
    const root = makeRoot();
    mkdirSync(path.join(root, "apps/api"), { recursive: true });
    writeFileSync(
      path.join(root, "apps/api/.dev.vars"),
      "A=typed-by-hand\nDATABASE_URL=postgres://branch\n"
    );
    const report = await setupServices({
      root,
      environment: "dev",
      services: [api],
      source: fakeSource({ DATABASE_URL: "postgres://shared" }),
      processEnv,
    });
    assert.equal(
      report.kind === "written" && report.services[0]?.migrated,
      true
    );
    assert.equal(existsSync(path.join(root, "apps/api/.dev.vars")), false);
    const { values } = readEnvFile(path.join(root, "apps/api/.env"));
    assert.equal(values.get("A"), "typed-by-hand");
    assert.equal(values.get("DATABASE_URL"), "postgres://branch");
  });

  // #390: a vendor key is required only while its provider is selected.
  it("allows a blank conditional key while its condition is false, and names it while true", async () => {
    const root = makeRoot(
      [
        "# @services api",
        "EMAIL_PROVIDER=",
        "# @required-when EMAIL_PROVIDER!=console",
        "EMAIL_FROM=",
        "# @required-when EMAIL_PROVIDER=plunk",
        "PLUNK_API_KEY=",
        "",
      ].join("\n")
    );
    const setup = async (provider: string) =>
      await setupServices({
        root,
        environment: "dev",
        services: [api],
        source: fakeSource({ EMAIL_PROVIDER: provider }),
        processEnv,
      });
    await assert.rejects(
      setup("plunk"),
      /api has no value for EMAIL_FROM \(required: EMAIL_PROVIDER!=console\), PLUNK_API_KEY \(required: EMAIL_PROVIDER=plunk\)\./
    );
    assert.equal(existsSync(path.join(root, "apps/api/.env")), false);
    const report = await setup("console");
    assert.equal(report.kind, "written");
    const { values } = readEnvFile(path.join(root, "apps/api/.env"));
    assert.equal(values.get("PLUNK_API_KEY"), "");
  });

  it("names every key with no value and writes nothing", async () => {
    const root = makeRoot();
    await assert.rejects(
      setupServices({
        root,
        environment: "dev",
        services: [api],
        source: fakeSource({}),
        processEnv,
      }),
      /has no value for A, DATABASE_URL/
    );
    assert.equal(existsSync(path.join(root, "apps/api/.env")), false);
  });

  it("writes the example's defaults with the local source and no packages/env/.env", async () => {
    const root = makeRoot(
      ["# @services api", "A=local", "", "# Blank on purpose", "B=", ""].join(
        "\n"
      )
    );
    const report = await setupServices({
      root,
      environment: "dev",
      services: [api],
      source: local,
      processEnv,
    });
    assert.equal(report.kind, "written");
    const { values } = readEnvFile(path.join(root, "apps/api/.env"));
    assert.equal(values.get("A"), "local");
    assert.equal(values.get("B"), "");
  });

  it("names a key with no default when packages/env/.env is missing", async () => {
    const root = makeRoot();
    await assert.rejects(
      setupServices({
        root,
        environment: "dev",
        services: [api],
        source: local,
        processEnv,
      }),
      /api has no value for DATABASE_URL\./
    );
    assert.equal(existsSync(path.join(root, "apps/api/.env")), false);
  });

  it("refuses to write production values under apps/", async () => {
    const root = makeRoot();
    await assert.rejects(
      setupServices({
        root,
        environment: "prod",
        services: [api],
        source: fakeSource({ A: "x", DATABASE_URL: "y" }),
        processEnv,
      }),
      /Refusing to write production values/
    );
  });

  it("writes nothing for a service with no file", async () => {
    const root = makeRoot();
    const report = await setupServices({
      root,
      environment: "prod",
      services: [{ name: "deploy", environment: "prod", omit: [] }],
      source: fakeSource({ A: "x" }),
      processEnv,
    });
    assert.deepEqual(report, { kind: "written", services: [] });
  });

  it("omits a key the service must never carry", async () => {
    const root = makeRoot("# @services ops\nA=local\nDATABASE_URL=\n");
    await setupServices({
      root,
      environment: "prod",
      services: [ops],
      source: fakeSource({ A: "x", DATABASE_URL: "secret" }),
      processEnv,
    });
    const { values } = readEnvFile(path.join(root, "ops/.env"));
    assert.equal(values.get("DATABASE_URL"), "");
  });

  it("keeps a complete file when the source does not answer", async () => {
    const root = makeRoot();
    mkdirSync(path.join(root, "apps/api"), { recursive: true });
    writeFileSync(
      path.join(root, "apps/api/.env"),
      "A=kept\nB=\nDATABASE_URL=postgres://branch\n"
    );
    const report = await setupServices({
      root,
      environment: "dev",
      services: [api],
      source: unreachable(),
      processEnv,
    });
    assert.equal(report.kind, "kept");
    assert.equal(
      readEnvFile(path.join(root, "apps/api/.env")).values.get("A"),
      "kept"
    );
  });

  it("fails when the source does not answer and a file is incomplete", async () => {
    const root = makeRoot();
    await assert.rejects(
      setupServices({
        root,
        environment: "dev",
        services: [api],
        source: unreachable(),
        processEnv,
      }),
      /nothing safe to keep/
    );
  });
});

describe("writeExampleDefaults", () => {
  it("writes the example's defaults and leaves a key with no default blank", () => {
    const root = makeRoot();
    const report = writeExampleDefaults({ root, services: [api] });
    assert.deepEqual(
      report.map((service) => [service.file, service.created]),
      [["apps/api/.env", true]]
    );
    const { values } = readEnvFile(path.join(root, "apps/api/.env"));
    assert.equal(values.get("A"), "local");
    assert.equal(values.get("B"), "");
    assert.equal(values.get("DATABASE_URL"), "");
  });

  it("ignores packages/env/.env and the values already on disk", () => {
    const root = makeRoot();
    writeFileSync(path.join(root, "packages/env/.env"), "A=from-the-source\n");
    mkdirSync(path.join(root, "apps/api"), { recursive: true });
    writeFileSync(
      path.join(root, "apps/api/.env"),
      "A=old\nDATABASE_URL=postgres://branch\n"
    );
    const [service] = writeExampleDefaults({ root, services: [api] });
    assert.equal(service?.created, false);
    const { values } = readEnvFile(path.join(root, "apps/api/.env"));
    assert.equal(values.get("A"), "local");
    assert.equal(values.get("DATABASE_URL"), "");
  });

  it("omits a key the service must never carry", () => {
    const root = makeRoot("# @services ops\nA=local\nDATABASE_URL=secret\n");
    writeExampleDefaults({ root, services: [ops] });
    const { values } = readEnvFile(path.join(root, "ops/.env"));
    assert.equal(values.get("A"), "local");
    assert.equal(values.get("DATABASE_URL"), "");
  });
});
