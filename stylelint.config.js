import ultracite from "ultracite/stylelint";

// Ultracite's Stylelint config, which already allows the Tailwind v4 at-rules, with the
// colour notation rules set to match shadcn's output.
export default {
  ...ultracite,

  // Stylelint has no .gitignore support and its default ignore list is
  // `node_modules` only. `pnpm lint:css` globs `**/*.css`, so build output has to
  // be named here — including `.dev/`, the scaffolded playground, whose built
  // `_astro/*.css` is Tailwind's minified output and produces ~600 findings.
  // (The glob skips dot-directories today, which hides `.dev/`; do not rely on that.)
  //
  // `coverage/**` is here for the same reason: `pnpm test` runs vitest with
  // `--coverage`, and any reporter that emits HTML drops third-party stylesheets
  // under `packages/cli/coverage/`. The config asks for `lcovonly`, so nothing is
  // written there today — this entry keeps `pnpm lint` green if someone adds the
  // `html` reporter for a local read.
  ignoreFiles: [
    "**/node_modules/**",
    "**/dist/**",
    "**/build/**",
    "**/coverage/**",
    "**/.astro/**",
    "**/.turbo/**",
    "**/.wrangler/**",
    ".dev/**",
  ],
  rules: {
    ...ultracite.rules,

    // The colour tokens in `brand.css` come from shadcn verbatim, in oklch's
    // decimal form (`oklch(0.985 0 0)`). Rewriting 62 of them to `oklch(98.5% 0deg)`
    // is equivalent CSS that would then have to be re-applied by hand after every
    // upstream sync, and `scripts/verify-preset.ts` asserts on that block. Match
    // the source of truth instead.
    "hue-degree-notation": "number",
    "lightness-notation": "number",
  },
};
