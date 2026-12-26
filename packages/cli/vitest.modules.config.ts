import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { moduleResolver } from "./test/support/module-resolver.ts";
import { PROJECT_ONLY } from "./test/support/project-only.ts";

// Runs the Vitest tests a module ships, in place, with no scaffold and no network (#243).
// `pnpm test:modules` runs this config and then `node --test` over `modules/*/files/**/*.test.ts`,
// the tests that stay in this repo.
//
// A shipped test is `<name>.vitest.ts` here and `<name>.test.ts` in the project. Its imports
// are written for the project, and `moduleResolver` answers them with the file a project
// would hold at that path.

export default defineConfig({
  // Vite's default is a `node_modules` under `root`, and each script that lists `modules/`
  // would read that folder as a module.
  cacheDir: fileURLToPath(new URL("node_modules/.vite", import.meta.url)),
  // A payload's tsconfig extends `@repo/tsconfig`, which nothing links here. The transform
  // needs nothing from it to strip types, so it skips the lookup.
  oxc: { tsconfig: false },
  plugins: [moduleResolver()],
  root: fileURLToPath(new URL("../../modules", import.meta.url)),
  test: {
    environment: "node",
    exclude: PROJECT_ONLY,
    // The files a contract suite bundles a provider from. See the file.
    globalSetup: fileURLToPath(
      new URL("test/support/contract-project.ts", import.meta.url)
    ),
    include: ["*/files/**/*.vitest.ts"],
  },
});
