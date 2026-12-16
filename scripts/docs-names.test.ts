// Tests for `scripts/docs-names.ts` (plan 0114, Phase 5). The first blocks run the check over
// the repo's own hand-written pages and agent instructions, which is how `pnpm test:scripts` catches a page that
// names a command, flag, module or env var the code no longer has. The second block pins
// each rule on small strings.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import {
  instructionFiles,
  instructionProblems,
  nameProblems,
  pathProblems,
  readPaths,
  wikiProblems,
} from "./docs-names.ts";
import type { Names, Paths } from "./docs-names.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

const NAMES: Names = {
  surface: {
    commands: new Map([
      ["add", new Set(["-y", "--yes", "--with"])],
      ["list", new Set<string>()],
    ]),
    globalFlags: new Set(["-h", "--help"]),
  },
  skills: new Set(["saasaloy-env"]),
  modules: new Set(["email", "email-plunk"]),
  tokens: new Set(["SAASALOY_DEBUG", "--migrate"]),
};

describe("the hand-written wiki pages", () => {
  it("name only commands, flags, modules and env vars that exist", () => {
    const found = [...wikiProblems(ROOT)].map(
      ([file, problems]) => `${file}: ${problems.join("; ")}`
    );
    assert.deepEqual(found, []);
  });
});

describe("the agent instruction files", () => {
  it("cover the root files, the repo skills, the template and the module skills", () => {
    const files = instructionFiles(ROOT);
    for (const file of [
      "AGENTS.md",
      "CONTRIBUTING.md",
      "llms.txt",
      ".agents/skills/create-module/SKILL.md",
      "packages/cli/templates/base/AGENTS.md",
      "packages/cli/templates/base/_agents/skills/saasaloy-config/SKILL.md",
      "modules/database/skills/saasaloy-database/SKILL.md",
    ]) {
      assert.ok(files.includes(file), file);
    }
  });

  it("name only commands, flags, modules, env vars and paths that exist", () => {
    const found = [...instructionProblems(ROOT)].map(
      ([file, problems]) => `${file}: ${problems.join("; ")}`
    );
    assert.deepEqual(found, []);
  });

  it("fail on a stale path injected into AGENTS.md", () => {
    const page = `${readFileSync(new URL("../AGENTS.md", import.meta.url), "utf-8")}\nDrop a table into \`packages/db/schema/\`.\n`;
    assert.deepEqual(pathProblems(page, readPaths(ROOT)), [
      'the path "packages/db/schema/" is in neither the repo nor a rendered project',
    ]);
  });
});

const PATHS: Paths = {
  repo: new Set(["scripts", "scripts/docs-names.ts", "modules", "modules/db"]),
  project: new Set([
    "apps",
    "apps/api",
    "apps/api/src",
    "apps/api/src/index.ts",
    "packages",
    "packages/db",
    "packages/db/src",
    "packages/db/src/schema",
  ]),
  aliases: new Map([
    ["@db", "packages/db/src"],
    ["@root", "."],
  ]),
  roots: new Set(["scripts", "modules", "apps", "packages"]),
};

describe("pathProblems", () => {
  it("accepts a repo path, a project path, an alias and a glob", () => {
    const page =
      "See `scripts/docs-names.ts`, `apps/api/src/index.ts`, `@db/schema/` and `modules/*/files/**`.";
    assert.deepEqual(pathProblems(page, PATHS), []);
  });

  it("accepts a file the owner adds in a folder that exists, and an env file", () => {
    assert.deepEqual(
      pathProblems("Add `apps/api/src/books.ts` and `apps/api/.env`.", PATHS),
      []
    );
  });

  it("flags a folder that does not exist, even below a real one", () => {
    assert.deepEqual(
      pathProblems(
        "Use `packages/db/schema/` and `apps/api/src/gone/x.ts`.",
        PATHS
      ),
      [
        'the path "packages/db/schema/" is in neither the repo nor a rendered project',
        'the path "apps/api/src/gone/x.ts" is in neither the repo nor a rendered project',
      ]
    );
  });

  it("flags an alias path that does not resolve", () => {
    assert.deepEqual(pathProblems("Import `@db/gone/x.ts`.", PATHS), [
      'the path "@db/gone/x.ts" is in neither the repo nor a rendered project',
    ]);
  });

  it("ignores a package name, a relative path, a placeholder and a command", () => {
    const page =
      "Import `@repo/config/define`, edit `src/project.ts`, see `packages/<cap>/x.ts`, run `pnpm -C apps/x build`.";
    assert.deepEqual(pathProblems(page, PATHS), []);
  });
});

describe("nameProblems", () => {
  it("accepts a real command, flag, module and env var", () => {
    const page = [
      "Run `saasaloy add email-plunk --yes`, then set `SAASALOY_DEBUG`.",
      "The `--migrate` flag and the `modules/email/` folder exist.",
    ].join("\n");
    assert.deepEqual(nameProblems(page, NAMES), []);
  });

  it("flags a command that is not in the CLI", () => {
    assert.deepEqual(nameProblems("Run `saasaloy sync`.", NAMES), [
      'the command "saasaloy sync" is not in the CLI',
    ]);
  });

  it("flags a flag the command does not take", () => {
    assert.deepEqual(nameProblems("Run `saasaloy list --yes`.", NAMES), [
      'the flag "--yes" is not a flag of "saasaloy list"',
    ]);
  });

  it("flags a bare flag that no code names", () => {
    assert.deepEqual(nameProblems("Pass `--gone`.", NAMES), [
      'the flag "--gone" is not a flag of any command',
    ]);
  });

  it("flags a module that is not in modules/", () => {
    assert.deepEqual(
      nameProblems(
        "Run `saasaloy add email shelf@main`, see `modules/ghost/files`.",
        NAMES
      ),
      [
        'the module "shelf" is not in modules/',
        'the module "ghost" is not in modules/',
      ]
    );
  });

  it("flags an env var that no shipped code holds", () => {
    assert.deepEqual(nameProblems("Set `MISSING_VAR`.", NAMES), [
      'the env var "MISSING_VAR" is in no shipped code',
    ]);
  });

  it("ignores a fenced sample and a placeholder", () => {
    const page = "```sh\nsaasaloy sync --gone\n```\n\nSee `saasaloy-<name>`.";
    assert.deepEqual(nameProblems(page, NAMES), []);
  });
});
