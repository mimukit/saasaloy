import { defineConfig } from "vitest/config";

// Unit tests live beside the source they cover (src/**/*.test.ts) and run on the
// Node platform — the patch engine touches the filesystem-shaped APIs of magicast
// and jsonc-parser, not a browser DOM.
export default defineConfig({
  test: {
    // `pnpm test` passes `--coverage`, so these options decide what the number
    // means. Each threshold sits about two points under a measured run, so a PR
    // that lands untested code fails, and normal churn between runs does not.
    coverage: {
      // `templates/` and `schemas/` are shipped assets, not code this suite runs.
      include: ["src/**/*.ts"],
      provider: "v8",
      // `text` prints the table in the CI log; `lcovonly` leaves coverage/lcov.info
      // on disk for a reporting service to pick up later. Both land in coverage/,
      // which .gitignore already covers.
      //
      // `lcovonly`, not `lcov`: the latter also writes an HTML report whose bundled
      // stylesheets `pnpm lint:css` then walks and rejects, ~111 findings in
      // third-party CSS. Adding `html` for a local read means keeping the
      // `coverage/**` entries in stylelint.config.js and .prettierignore.
      reporter: ["text", "lcovonly"],
      thresholds: { branches: 79, functions: 91, lines: 88, statements: 88 },
    },
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
