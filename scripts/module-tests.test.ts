// Guards the tests a module ships and the tests that stay here (#243, plan 0080 Phase 4).
//
// - A logic file in a capability package has a shipped test that imports it, or an
//   `untested` reason, which this run prints.
// - A shipped test lands only in a project that holds every file it imports, and in a
//   workspace the project's Vitest run collects.
// - Every test file in the repo sits in a run. A test no script collects passes forever.
//
// Run it with `pnpm test:scripts`.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, matchesGlob, posix } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  readDescriptors,
  shippedFiles,
} from "../packages/cli/test/support/module-resolver.ts";
import type {
  Descriptor,
  ShippedFile,
} from "../packages/cli/test/support/module-resolver.ts";
import { PROJECT_ONLY } from "../packages/cli/test/support/project-only.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (path: string) => readFileSync(join(ROOT, path), "utf-8");

const descriptors = readDescriptors();
const files = shippedFiles(descriptors);

const isTest = (path: string) => path.endsWith(".test.ts");

/**
 * Files that declare rather than decide, and files another guard owns: `seed-slices`,
 * `table-names`, `env-presets` and `provider-env-keys` read the declarations, and the route
 * tests drive each repository on the test database.
 */
const DECLARATIONS = [
  "packages/config/src/sections/**",
  "packages/db/src/{schema,column-classes,repositories,seed/slices}/**",
  "packages/*/src/env/**",
  "packages/*/src/{env,env-preset,provider-env,index}.ts",
];

/**
 * The reasons for files a module scaffolds, by project path. The schema takes `untested` on
 * a `files[]` entry only. On a scaffold entry every released CLI would refuse the whole
 * descriptor, so the reason lives here.
 */
const SCAFFOLD_REASONS: Record<string, string> = {
  "packages/auth/src/scoped-adapter.ts":
    "The route tests drive it through the api on the test database.",
  "packages/auth/src/plugins/audience.ts":
    "The route tests drive it through the api on the test database.",
  "packages/auth/src/plugins/client-admin-guard.ts":
    "The route tests drive it through the api on the test database.",
  "packages/auth/src/plugins/rank-guard.ts":
    "The route tests drive it through the api on the test database.",
  "packages/auth/src/plugins/reset-password-mail.ts":
    "reset-password.test.ts drives it through the route.",
  "packages/auth/src/server.ts":
    "It holds no decision of its own: server.test.ts tests the core in authorize.ts, and the route tests drive the gate.",
  "packages/auth/src/user-caller.ts":
    "It holds no decision of its own: user-caller-rules.test.ts tests the rule, and the route tests drive the gate.",
  "packages/auth/src/client.ts":
    "It configures the vendor client with no logic of its own.",
  "packages/cms/src/extensions.ts":
    "renderer.test.ts renders documents through it.",
  "packages/db/src/seed/slice.ts":
    "completeness.test.ts loads every slice through it.",
  "packages/db/src/seed/apply.ts": "Every test database is seeded through it.",
  "packages/email/src/templates/welcome.ts":
    "It is an example template, and render.test.ts tests the escaping and the link check it calls.",
  "packages/feature-flags/src/flags/system.ts":
    "It declares the reserved flags, and define.test.ts and maintenance.test.ts test the rules over them.",
  "packages/file-uploads/src/job.ts":
    "It names the sweep job and its schedule, with no logic of its own.",
  "packages/kv/src/testing/contract.ts":
    "It is itself the test suite every kv provider runs.",
  "packages/queue/src/jobs/example.ts":
    "It is an example whose whole body is one log line.",
  "packages/sms/src/templates/verification-code.ts":
    "It fills one sentence, and segments.test.ts and mask-codes.test.ts test the rules over it.",
  "packages/subscription/src/subject.ts":
    "subscription.test.ts under apps/api drives it through the route.",
  "packages/subscription/src/enqueue.ts":
    "It holds one injected function, with no logic of its own.",
  "packages/validators/src/common.ts":
    "It declares Zod schemas with no rule of its own, and the route tests send each one bad input.",
};

const reasonFor = (file: ShippedFile) =>
  file.entry.untested ?? SCAFFOLD_REASONS[file.target];

const EXPORTS_CODE =
  /^export (?:async )?(?:function|class)\b|^export const \w+(?:: [^=]+)? = (?:async )?(?:\(|function|<)/m;

/** Whether this guard asks for a test: a `packages/*\/src` file that exports code. */
function isLogic(file: ShippedFile, source: string): boolean {
  return (
    matchesGlob(file.target, "packages/*/src/**/*.ts") &&
    !isTest(file.target) &&
    file.entry.when?.testing !== true &&
    !DECLARATIONS.some((glob) => matchesGlob(file.target, glob)) &&
    EXPORTS_CODE.test(source)
  );
}

/** The project paths a file's relative imports name, without their extension. */
function relativeImports(target: string, source: string): string[] {
  return [
    ...source.matchAll(/(?:from|import\()\s*"(?<path>\.\.?\/[^"]+)"/g),
  ].map((match) => posix.join(posix.dirname(target), match.groups?.path ?? ""));
}

const lands = (file: ShippedFile, path: string) =>
  [`${path}.ts`, `${path}.tsx`, `${path}/index.ts`].includes(file.target);

/** The logic files with neither a shipped test that imports them nor a reason. */
function untestedFiles(
  shipped: ShippedFile[],
  sourceOf: (file: ShippedFile) => string = (file) => read(file.source)
): string[] {
  const imported = new Set(
    shipped
      .filter((file) => isTest(file.target))
      .flatMap((file) => relativeImports(file.target, sourceOf(file)))
  );
  const tested = (file: ShippedFile) =>
    [...imported].some((path) => lands(file, path));
  return shipped
    .filter((file) => isLogic(file, sourceOf(file)))
    .filter((file) => !reasonFor(file) && !tested(file))
    .map((file) => `${file.module}: ${file.target}`);
}

/** Every module a project holds once `names` are installed. */
function closure(names: string[]): Set<string> {
  const found = new Set<string>();
  const visit = (name: string) => {
    const item: Descriptor | undefined = descriptors.find(
      (candidate) => candidate.name === name
    );
    if (!item || found.has(name)) {
      return;
    }
    found.add(name);
    const only = item.requiresOneOf?.length === 1 ? item.requiresOneOf : [];
    for (const next of [...(item.dependsOn ?? []), ...only]) {
      visit(next);
    }
  };
  for (const name of names) {
    visit(name);
  }
  return found;
}

const needs = (file: ShippedFile) => [
  file.module,
  ...(file.entry.when?.installed ?? []),
];

describe("a module's logic files", () => {
  it("each have a shipped test or a reason", (t) => {
    assert.deepEqual(untestedFiles(files), []);
    for (const file of files) {
      const reason = reasonFor(file);
      if (reason) {
        t.diagnostic(`${file.target}: ${reason}`);
      }
    }
    const targets = new Set(files.map((file) => file.target));
    assert.deepEqual(
      Object.keys(SCAFFOLD_REASONS).filter((target) => !targets.has(target)),
      [],
      "a reason names a file no module ships"
    );
  });

  it("fail this guard when a descriptor drops the test entry", () => {
    const dropped = files.filter(
      (file) => file.target !== "packages/kv/src/keys.test.ts"
    );
    assert.equal(dropped.length, files.length - 1);
    assert.deepEqual(untestedFiles(dropped), ["kv: packages/kv/src/keys.ts"]);
  });

  it("fail this guard when a new file ships alone", () => {
    const added: ShippedFile = {
      entry: { path: "files/src/new.ts", target: "src/new.ts" },
      module: "kv",
      source: "modules/kv/files/src/new.ts",
      target: "packages/kv/src/new.ts",
    };
    const sourceOf = (file: ShippedFile) =>
      file === added ? "export function next() {}\n" : read(file.source);
    assert.deepEqual(untestedFiles([...files, added], sourceOf), [
      "kv: packages/kv/src/new.ts",
    ]);
    const reasoned = { ...added, entry: { ...added.entry, untested: "why" } };
    assert.deepEqual(
      untestedFiles([...files, reasoned], () => ""),
      []
    );
  });
});

describe("a shipped test", () => {
  const tests = files.filter((file) => isTest(file.target));

  it("imports only what its module set installs", () => {
    // `keys.ts` ships only beside `api-keys-user`. A test without the same condition lands
    // in a project that has no `keys.ts`, and fails that project's `pnpm test`.
    const broken = tests.flatMap((file) => {
      const installed = closure(needs(file));
      return relativeImports(file.target, read(file.source)).flatMap((path) => {
        const owners = files.filter((candidate) => lands(candidate, path));
        const held =
          owners.length === 0 ||
          owners.some((owner) =>
            needs(owner).every((name) => installed.has(name))
          );
        return held ? [] : [`${file.source} imports ${path}`];
      });
    });
    assert.deepEqual(broken, []);
  });

  it("lands in a workspace the project's Vitest run collects", () => {
    // `packages/env` runs on node:test and `packages/e2e` on Playwright, so the base
    // template's `vitest.config.ts` leaves both out.
    const missed = tests
      .map((file) => file.target)
      .filter(
        (target) =>
          !/^(?:apps|packages)\//.test(target) ||
          /^packages\/(?:env|e2e)\//.test(target)
      );
    assert.deepEqual(missed, []);
  });

  it("is a Vitest file named .vitest.ts here", () => {
    const misnamed = tests
      .filter(
        (file) =>
          !file.source.endsWith(".vitest.ts") ||
          // A provider's contract test may only call the suite, which imports Vitest.
          !/from "(?:vitest|\.\.\/testing\/contract)"/.test(read(file.source))
      )
      .map((file) => file.source);
    assert.deepEqual(misnamed, []);
  });
});

/** Each script that runs tests, with the files it collects. */
const RUNS: Record<string, string[]> = {
  "apps/web test": ["apps/web/{src,scripts}/**/*.test.ts"],
  "saasaloy test": ["packages/cli/src/**/*.test.ts"],
  "saasaloy test:e2e": ["packages/cli/test/e2e/**/*.test.ts"],
  "saasaloy test:matrix": ["packages/cli/test/matrix/**/*.test.ts"],
  "saasaloy test:tooling": [
    "packages/cli/templates/base/packages/{tooling,config,ui}/src/**/*.test.ts",
    "packages/cli/templates/base/apps/web/src/**/*.test.ts",
    "packages/cli/test/base-ui/**/*.test.ts",
    "packages/cli/test/module-ui/**/*.test.tsx",
  ],
  "test:base": ["packages/cli/templates/base/packages/env/src/**/*.test.ts"],
  "test:modules": [
    "modules/*/files/**/*.test.ts",
    "modules/*/files/**/*.vitest.ts",
  ],
  // `contract-faults.test.ts` starts the second run and reads its report.
  "test:scripts": [
    "scripts/**/*.test.ts",
    "packages/cli/test/contracts/*.vitest.ts",
  ],
};

describe("every test file", () => {
  const tracked = execFileSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard"],
    { cwd: ROOT, encoding: "utf-8", maxBuffer: 64 * 1024 * 1024 }
  )
    .split("\n")
    .filter((path) => /\.(?:test|vitest)\.tsx?$/.test(path))
    // A fixture registry's payload is input to the CLI's own tests.
    .filter((path) => !path.startsWith("packages/cli/test/fixtures/"))
    .filter((path) => existsSync(join(ROOT, path)));

  it("sits in a run", () => {
    const globs = Object.values(RUNS).flat();
    assert.ok(tracked.length > 300, `found only ${String(tracked.length)}`);
    assert.deepEqual(
      tracked.filter((path) => !globs.some((glob) => matchesGlob(path, glob))),
      []
    );
  });

  it("that needs a project is shipped to one", () => {
    const shipped = new Set(files.map((file) => file.source));
    const held = tracked.filter((path) =>
      PROJECT_ONLY.some((glob) => matchesGlob(path, `modules/${glob}`))
    );
    assert.deepEqual(
      held.filter((path) => path.endsWith(".vitest.ts") && !shipped.has(path)),
      []
    );
  });

  it("matches each PROJECT_ONLY pattern at least once", () => {
    assert.deepEqual(
      PROJECT_ONLY.filter(
        (glob) => !tracked.some((path) => matchesGlob(path, `modules/${glob}`))
      ),
      []
    );
  });

  it("that stays in this repo is listed by no descriptor", () => {
    assert.deepEqual(
      files.filter((file) => isTest(file.source)).map((file) => file.source),
      []
    );
  });
});
