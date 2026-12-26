// Guards the first rule of AGENTS.md's architecture section: a capability core is
// vendor-blind. A core is the module whose descriptor declares the `<cap>.providers` table,
// and its package is `modules/<cap>/files`. It may depend only on other workspaces, and the
// code outside `src/providers/` imports no vendor SDK, no `cloudflare:*` module and no
// `@cloudflare/*` package, and names no Workers binding type. A provider file lands in
// `src/providers/` and is exempt: owning the vendor is its job.
//
// The one exception is a shared spec a core implements against, imported as types only, as
// `ai` does with `@ai-sdk/provider`. `scripts/ai-spec-imports.test.ts` checks the rest of
// that rule across the shipped files.
//
// Run it with `pnpm test:scripts`.

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  sourceFiles,
  sourceImports,
  withoutComments,
} from "./source-imports.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const MODULES = join(ROOT, "modules");

/** npm packages a core may list and import, as types only, with the reason. */
const TYPE_ONLY_SPECS: Readonly<Record<string, string>> = {
  "@ai-sdk/provider":
    "`ai` implements the `LanguageModelV4` spec; no vendor code ships in it (plan 0128)",
};

/** Ambient types `@cloudflare/workers-types` declares for a Workers binding or handler. */
const WORKERS_TYPES =
  /\b(?:KVNamespace|R2Bucket|R2Object|D1Database|DurableObjectNamespace|DurableObjectState|Fetcher|MessageBatch|ExecutionContext|ScheduledController|Hyperdrive|SendEmail|AnalyticsEngineDataset)\b|\bQueue\s*</;

/**
 * A core's provider contract suite registers its cases with Vitest, the runner every
 * project's root holds (plan 0080). It ships only while testing is on, and no runtime file
 * may import it, so the core still loads nothing at runtime.
 */
const CONTRACT_SUITE = /(?:^|\/)src\/testing\/[^/]+\.ts$/;

interface Manifest {
  dependencies?: Record<string, string>;
}

/** The modules whose descriptor declares their own `<name>.providers` table. */
function cores(): string[] {
  return readdirSync(MODULES).filter((name) => {
    const path = join(MODULES, name, "registry-item.json");
    if (!existsSync(path)) {
      return false;
    }
    const descriptor = JSON.parse(readFileSync(path, "utf-8")) as {
      tables?: { id?: string }[];
    };
    return (descriptor.tables ?? []).some(
      (table) => table.id === `${name}.providers`
    );
  });
}

function specOf(specifier: string): string | undefined {
  return Object.keys(TYPE_ONLY_SPECS).find(
    (spec) => specifier === spec || specifier.startsWith(`${spec}/`)
  );
}

function dependencyProblems(core: string, manifest: Manifest): string[] {
  return Object.entries(manifest.dependencies ?? {})
    .filter(
      ([name, version]) =>
        !version.startsWith("workspace:") && specOf(name) === undefined
    )
    .map(
      ([name]) =>
        `modules/${core}/files/package.json: the core lists "${name}" in dependencies; a core has zero runtime dependencies, so move "${name}" to the provider module that needs it (its descriptor's dependencies)`
    );
}

/** One problem per import or Workers type the core's non-provider file may not hold. */
function sourceProblems(path: string, text: string): string[] {
  const test = /\.test\.[cm]?[jt]sx?$/.test(path);
  const problems: string[] = [];
  for (const found of sourceImports(text)) {
    const { specifier } = found;
    if (!test && /^\.\.?\/(?:.*\/)?testing\//.test(specifier)) {
      problems.push(
        `${path}:${found.where}: the contract suite in src/testing/ ships only while testing is on; import it from a test file`
      );
      continue;
    }
    if (specifier.startsWith(".") || specifier.startsWith("@repo/")) {
      continue;
    }
    if (test && specifier.startsWith("node:")) {
      continue;
    }
    if (specifier === "vitest" && CONTRACT_SUITE.test(path)) {
      continue;
    }
    if (specOf(specifier) !== undefined) {
      if (!found.typeOnly) {
        problems.push(
          `${path}:${found.where}: import "${specifier}" with \`import type\`; the core may not load it at runtime`
        );
      }
      continue;
    }
    const workers =
      specifier.startsWith("cloudflare:") ||
      specifier.startsWith("@cloudflare/");
    problems.push(
      `${path}:${found.where}: ${
        workers ? "a Workers module" : "a vendor or npm package"
      } in the core; move the code that needs "${specifier}" into a provider under src/providers/`
    );
  }
  for (const [index, line] of withoutComments(text).split("\n").entries()) {
    const name = WORKERS_TYPES.exec(line)?.[0];
    if (name !== undefined) {
      problems.push(
        `${path}:${index + 1}: names the Workers type "${name.replace(/\s*<$/, "")}"; the core takes \`env\` whole and only a provider under src/providers/ knows a binding`
      );
    }
  }
  return problems;
}

describe("sourceProblems", () => {
  it("accepts relative, workspace and type-only spec imports", () => {
    assert.deepEqual(
      sourceProblems(
        "src/a.ts",
        [
          `import { x } from "./x.ts";`,
          `import { createEnv } from "@repo/env";`,
          `import type { LanguageModelV4 } from "@ai-sdk/provider";`,
          `// KVNamespace is named in a comment only`,
        ].join("\n")
      ),
      []
    );
  });

  it("lets a test file import node builtins and nothing else", () => {
    assert.deepEqual(
      sourceProblems("src/a.test.ts", `import { it } from "node:test";`),
      []
    );
    assert.equal(
      sourceProblems("src/a.ts", `import { it } from "node:test";`).length,
      1
    );
  });

  it("lets a contract suite under src/testing/ import vitest, and no other file", () => {
    const text = `import { it } from "vitest";`;
    assert.deepEqual(sourceProblems("src/testing/contract.ts", text), []);
    assert.equal(sourceProblems("src/define.ts", text).length, 1);
    assert.equal(
      sourceProblems("src/testing/contract.ts", `import Stripe from "stripe";`)
        .length,
      1
    );
  });

  it("rejects a runtime file that imports the contract suite", () => {
    assert.equal(
      sourceProblems("src/a.ts", `import { x } from "./testing/contract";`)
        .length,
      1
    );
  });

  it("rejects a vendor SDK, a Workers module, a value spec import and a binding type", () => {
    const problems = sourceProblems(
      "src/a.ts",
      [
        `import Stripe from "stripe";`,
        `import { env } from "cloudflare:workers";`,
        `import type { KVNamespace } from "@cloudflare/workers-types";`,
        `import { APICallError } from "@ai-sdk/provider";`,
        `export function f(kv: KVNamespace) {}`,
      ].join("\n")
    );
    assert.equal(problems.length, 6);
    assert.match(problems[0] ?? "", /vendor or npm package/);
    assert.match(problems[1] ?? "", /Workers module/);
    assert.match(problems[3] ?? "", /import type/);
  });
});

describe("dependencyProblems", () => {
  it("allows workspace packages and the type-only spec, and nothing else", () => {
    assert.deepEqual(
      dependencyProblems("ai", {
        dependencies: {
          "@repo/env": "workspace:*",
          "@ai-sdk/provider": "4.0.39",
        },
      }),
      []
    );
    assert.equal(
      dependencyProblems("kv", { dependencies: { "@upstash/redis": "1.0.0" } })
        .length,
      1
    );
  });
});

describe("every capability core", () => {
  const found = cores();

  it("finds the cores", () => {
    for (const core of ["ai", "email", "kv", "logger", "queue", "storage"]) {
      assert.ok(
        found.includes(core),
        `modules/${core} was not found as a core`
      );
    }
  });

  it("depends only on other workspaces", () => {
    const problems = found.flatMap((core) =>
      dependencyProblems(
        core,
        JSON.parse(
          readFileSync(join(MODULES, core, "files", "package.json"), "utf-8")
        ) as Manifest
      )
    );
    assert.deepEqual(problems, []);
  });

  it("imports no vendor and names no Workers type outside src/providers/", () => {
    const problems = found.flatMap((core) => {
      const src = join(MODULES, core, "files", "src");
      const providers = join(src, "providers") + sep;
      return (
        sourceFiles(src)
          .filter((file) => !file.startsWith(providers))
          // A shipped test imports Vitest, which the project's root installs.
          .filter((file) => !file.endsWith(".vitest.ts"))
          .flatMap((file) =>
            sourceProblems(relative(ROOT, file), readFileSync(file, "utf-8"))
          )
      );
    });
    assert.deepEqual(problems, []);
  });
});
