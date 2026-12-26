// The project on disk that a contract suite bundles a provider from (#245).
//
// `@repo/workers-testing` runs a provider in workerd, and its bundler reads files from disk:
// `packages/email/src/providers/resend.ts` has to find `../provider` beside it. In this repo
// those two files sit in two module folders, and the Vite plugin that joins them for a test
// does not reach the bundler. So this renders the provider capabilities once, with the CLI's
// own engine, into a folder under `node_modules`.
//
// `vitest.modules.config.ts` runs `setup` before the first test file, and
// `module-resolver.ts` gives this file to `@repo/workers-testing` in place of its `paths.ts`.

import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  readPayloadBase,
  readPayloadModules,
} from "../../src/engine/payload.js";
import { closure, render } from "../../src/engine/render.js";
import { readDescriptors, shippedFiles } from "./module-resolver.js";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const modulesDir = join(root, "modules");

/** Where `setup` put this run's project. Two runs at once each have one. */
const PROJECT_KEY = "SAASALOY_CONTRACT_PROJECT";
const project = () => process.env[PROJECT_KEY] ?? "";

/** The capabilities whose providers a suite can run in workerd. */
const CAPABILITIES = ["email", "kv", "payment", "push", "sms"];

export const API_CONFIG = join(project(), "apps/api/wrangler.jsonc");

let targets: Map<string, string> | undefined;

/** The rendered copy of a module's file. */
export function projectFile(url: URL): string {
  targets ??= new Map(shippedFiles().map((file) => [file.source, file.target]));
  const source = fileURLToPath(url).slice(root.length);
  const target = targets.get(source);
  // A file no module ships is a test's own: it is bundled from where it is.
  return target === undefined ? fileURLToPath(url) : join(project(), target);
}

/** Vitest's `globalSetup`. The workers it starts later inherit the environment. */
export async function setup(): Promise<() => Promise<void>> {
  const names = readDescriptors().map(({ name }) => name);
  const payload = {
    base: await readPayloadBase(join(root, "packages/cli/templates/base")),
    modules: await readPayloadModules(modulesDir, names),
    ref: "local",
    source: "local",
  };
  const requested = names.filter((name) =>
    CAPABILITIES.some((item) => name === item || name.startsWith(`${item}-`))
  );
  const { files } = render({
    options: { projectName: "contract", testingMode: "tests-after" },
    payload,
    requested: ["database-postgres", ...closure(payload, requested)],
  });

  // Under `node_modules`, so the bundler finds this repo's packages and git ignores it.
  const dir = await mkdtemp(
    join(root, "packages/cli/node_modules/.contract-project-")
  );
  process.env[PROJECT_KEY] = dir;
  const kept = [...files.values()].filter(({ path }) =>
    /^(?:packages|apps\/api)\//.test(path)
  );
  for (const folder of new Set(kept.map(({ path }) => dirname(path)))) {
    await mkdir(join(dir, folder), { recursive: true });
  }
  await Promise.all(
    kept.map(({ content, path }) => writeFile(join(dir, path), content))
  );
  // `import "@repo/kv"` from a provider: the link a project's `pnpm install` makes.
  const scope = join(dir, "node_modules/@repo");
  await mkdir(scope, { recursive: true });
  for (const name of readdirSync(join(dir, "packages"))) {
    await symlink(join(dir, "packages", name), join(scope, name), "dir");
  }
  return () => rm(dir, { force: true, recursive: true });
}
