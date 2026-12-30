// Guards ADR 0041: runtime code never reads `process.env`. A Worker has no `process.env`,
// so a read there is `undefined` at best and fails on the first request, after every gate
// has passed. The rule covers the code a project receives: the base template and every
// module's `files/`. Node tooling reads the global freely, and EXEMPT names it, each line
// with the reason it never reaches a Worker or a browser bundle.
//
// Run it with `pnpm test:scripts`.

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { withoutComments } from "./source-imports.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const CODE = /\.(?:[cm]?[jt]s|tsx|jsx|astro)$/;
const READ =
  /\bprocess\s*(?:\?\.|\.)\s*env\b|\bprocess\s*\[\s*["'`]env["'`]\s*\]/;

/** Paths, relative to the repo root, that run only under Node, with the reason. */
const EXEMPT: readonly { path: RegExp; reason: string }[] = [
  {
    path: /\.(?:test|vitest|spec)\.[cm]?[jt]sx?$/,
    reason: "a test runs under Node or Vitest",
  },
  {
    path: /\/(?:test|tests|scripts)\//,
    reason: "test helpers and node scripts",
  },
  {
    path: /\.config\.[cm]?[jt]s$/,
    reason:
      "build and tool config (drizzle, playwright, astro, vite) runs in Node",
  },
  {
    path: /^modules\/e2e\/files\//,
    reason: "the Playwright harness runs in Node against a served app",
  },
  {
    path: /^packages\/cli\/templates\/base\/packages\/tooling\//,
    reason:
      "`@repo/tooling` holds node CLIs (release, agent audit) that no app imports",
  },
  {
    path: /^packages\/cli\/templates\/base\/packages\/env\/src\/deploy\.ts$/,
    reason: "the `env-deploy` bin, node tooling that pushes values to Workers",
  },
  {
    path: /^modules\/database-postgres\/files\/src\/testing\.ts$/,
    reason:
      "the test-database helper that only Vitest suites import; it reads VITEST_POOL_ID",
  },
  {
    path: /^modules\/api\/files\/workers-testing\//,
    reason:
      "the workerd helper that only Vitest suites import; it starts Wrangler from Node and reads a live test's keys",
  },
  {
    path: /^modules\/command\/files\/ui\/containers\/command\/command-root\.tsx$/,
    reason:
      "browser code where Vite replaces `process.env.NODE_ENV` with a literal at build time",
  },
  {
    path: /^modules\/(?:mobile\/files\/src\/env|mobile-webview\/files\/mobile\/web-env)\.ts$/,
    reason:
      "app bundle code where Metro replaces each `process.env.EXPO_PUBLIC_*` member with a literal at bundle time",
  },
];

function codeFiles(dir: string): string[] {
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return ["node_modules", "dist", ".astro", ".wrangler"].includes(
        entry.name
      )
        ? []
        : codeFiles(path);
    }
    return CODE.test(entry.name) ? [path] : [];
  });
}

function exempt(path: string): boolean {
  return EXEMPT.some((rule) => rule.path.test(path));
}

/** `path:line` for each read of `process.env` outside a comment. */
function reads(path: string, text: string): string[] {
  return withoutComments(text)
    .split("\n")
    .flatMap((line, index) =>
      READ.test(line)
        ? [
            `${path}:${index + 1}: reads process.env; take the value from the \`env\` object the caller hands in (createEnv, c.env), or, if this file runs only in Node, add its path to EXEMPT in scripts/process-env.test.ts with the reason`,
          ]
        : []
    );
}

describe("reads", () => {
  it("finds a read and skips a comment", () => {
    assert.equal(reads("a.ts", "const a = process.env.X;").length, 1);
    assert.equal(reads("a.ts", 'const a = process["env"];').length, 1);
    assert.equal(
      reads("a.ts", "// never process.env\nconst a = env.X;").length,
      0
    );
  });

  it("exempts tests, scripts and config, and not runtime source", () => {
    assert.ok(exempt("modules/kv/files/src/keys.test.ts"));
    assert.ok(exempt("modules/cms/files/scripts/open-db.ts"));
    assert.ok(exempt("modules/database-postgres/files/drizzle.config.ts"));
    assert.ok(!exempt("modules/kv/files/src/keys.ts"));
    assert.ok(!exempt("modules/api/files/src/index.ts"));
  });
});

describe("runtime code a project receives", () => {
  const modules = join(ROOT, "modules");
  const files = [
    ...codeFiles(join(ROOT, "packages/cli/templates/base")),
    ...readdirSync(modules).flatMap((name) =>
      codeFiles(join(modules, name, "files"))
    ),
  ].map((file) => relative(ROOT, file));

  it("finds the template and module sources", () => {
    for (const path of [
      "packages/cli/templates/base/packages/env/src/define.ts",
      "modules/api/files/src/index.ts",
    ]) {
      assert.ok(files.includes(path), `${path} was not scanned`);
    }
  });

  it("never reads process.env", () => {
    const problems = files
      .filter((file) => !exempt(file))
      .flatMap((file) => reads(file, readFileSync(join(ROOT, file), "utf-8")));
    assert.deepEqual(problems, []);
  });

  it("keeps no EXEMPT entry that matches nothing", () => {
    const unused = EXEMPT.filter(
      (rule) => !files.some((file) => rule.path.test(file))
    );
    assert.deepEqual(
      unused.map((rule) => rule.path.source),
      [],
      "remove these EXEMPT entries from scripts/process-env.test.ts: their files are gone"
    );
  });
});
