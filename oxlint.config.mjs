import { defineConfig } from "oxlint";
import astro from "ultracite/oxlint/astro";
import core from "ultracite/oxlint/core";
import react from "ultracite/oxlint/react";
import tanstack from "ultracite/oxlint/tanstack";
import vitest from "ultracite/oxlint/vitest";

import template from "./packages/cli/templates/base/oxlint.config.mjs";

// oxlint config for the tool repo. Run it as `oxlint -c oxlint.config.mjs` — the
// flag is not optional. oxlint only auto-discovers `.oxlintrc.json`, and a JSON
// config cannot `extends` Ultracite's presets: `extends` takes file paths, JSON
// only, while the presets are `.mjs` modules. The JS config format is marked
// experimental by oxlint and requires Node.js, which we already require (>= 24).
// The fallback if it ever breaks is a generated JSON snapshot of the composed
// rules — a frozen copy that drifts from Ultracite silently — so keep this path
// working rather than freezing it. See ADR 0025.
//
// `pnpm lint` runs this config TWICE, and the split is by invocation because
// `--type-aware` is a global CLI switch with no config key and no per-override
// control. See package.json and the Astro note below.

// ---------------------------------------------------------------------------
// Preset composition
// ---------------------------------------------------------------------------
// DO NOT replace this with object spread. `{ ...core, ...react }` overwrites
// `plugins` with react's three entries and silently drops core's eight
// (eslint, typescript, unicorn, oxc, import, jsdoc, node, promise). The config
// still loads and still reports *some* violations, so it looks like it works —
// the exact silent-success failure this repo adopted a linter to delete. Arrays
// are unioned; `env` and `rules` are merged key-by-key, later preset wins.
//
// Assert it after any change here: plant `new Array(1)` in a `.ts` file and
// confirm `unicorn/no-new-array` fires. If it doesn't, the merge is broken.
function mergePresets(...presets) {
  const merged = {
    env: {},
    ignorePatterns: [],
    overrides: [],
    plugins: [],
    rules: {},
  };
  for (const preset of presets) {
    Object.assign(merged.env, preset.env);
    Object.assign(merged.rules, preset.rules);
    merged.ignorePatterns.push(...(preset.ignorePatterns ?? []));
    merged.overrides.push(...(preset.overrides ?? []));
    merged.plugins.push(...(preset.plugins ?? []));
  }
  merged.ignorePatterns = [...new Set(merged.ignorePatterns)];
  merged.plugins = [...new Set(merged.plugins)];
  return merged;
}

// `astro` contributes an empty `rules` object in ultracite 8.4 — composed
// anyway because it is forward-compatible and costs nothing. Real `.astro`
// coverage comes from oxlint's native parser, not from this preset.
const ultracite = mergePresets(core, astro, react, tanstack, vitest);

// ---------------------------------------------------------------------------
// Suppressions
// ---------------------------------------------------------------------------
// Ultracite turns on ~470 rules, including whole families oxlint itself files
// under `style`, `pedantic` and `restriction`. This repo had never been linted,
// so first contact produced ~670 findings. Everything oxlint could fix safely was
// fixed (`oxlint --fix`); what stays off is listed here with its reason, per the
// linter-adoption plan's "fix it or suppress it explicitly" rule.
//
// Nothing switched off here is one of ESLint's Possible Problems, and nothing here
// is switched off globally when a narrower home exists: `no-control-regex` is
// suppressed at its two call sites with `oxlint-disable-next-line`, and
// `typescript/return-await` is retuned to `in-try-catch` below rather than dropped.
// Deleting an entry in this block should produce churn, not bugs — if that ever
// stops being true of one of them, it belongs somewhere else, not here.
//
// Re-litigating one of these is welcome. Do it by fixing the code the rule
// objects to, not by quietly widening the block.
const suppressed = {
  // --- Declaration shape ---------------------------------------------------
  // Ultracite prefers `const f = () => {}`. This repo consistently uses hoisted
  // `function` declarations and puts helpers *below* their callers so each file
  // reads top-down. Those two choices are the same choice; `no-use-before-define`
  // only fires because the hoisting is deliberate.
  "func-style": "off",
  "no-use-before-define": "off",
  "react/function-component-definition": "off",

  // --- Comment placement ---------------------------------------------------
  // Trailing explanatory comments are house style throughout the CLI and the
  // shipped modules, and several carry the only record of a subtle decision.
  "no-inline-comments": "off",

  // --- Sequential async is deliberate --------------------------------------
  // The CLI writes files, prompts, and hits the registry in a fixed order; the
  // maintainer scripts honour npm rate limits. `Promise.all` is not a drop-in
  // here, and `async` is kept on some functions for interface consistency.
  // `promise/always-return` (on since Ultracite 8) wants every `.then` callback to
  // return; the fire-and-forget chains here use the callback for its side effect.
  "no-await-in-loop": "off",
  "promise/always-return": "off",
  "promise/avoid-new": "off",
  "promise/param-names": "off",
  "promise/prefer-await-to-callbacks": "off",
  "promise/prefer-await-to-then": "off",
  "promise/prefer-catch": "off",
  "require-await": "off",
  "typescript/promise-function-async": "off",
  "unicorn/no-await-expression-member": "off",

  // --- Regular expressions -------------------------------------------------
  // Adding `u` changes escape semantics, and named capture groups mean rewriting
  // every index-based match access. Both are mechanical-looking edits with real
  // behaviour risk across ~70 sites in the applier's patch engine.
  //
  // `no-control-regex` is deliberately NOT here. It is a Possible Problems rule, it
  // fires in exactly two places (the `stripAnsi` ANSI pattern in
  // packages/cli/src/lib/tui.ts and its copy in scripts/update-deps.ts), and both
  // carry an `oxlint-disable-next-line` with the reason at the line. Everywhere
  // else — including the modules we ship — it stays on.
  "prefer-named-capture-group": "off",
  "require-unicode-regexp": "off",
  "typescript/prefer-regexp-exec": "off",

  // --- Key and import ordering ---------------------------------------------
  // `sort-keys` ran with `--fix` during the adoption sweep, so most object literals
  // in the repo are already alphabetical and stay that way. Turning it back on today
  // reports ~37 sites its fixer would not touch, and those are the ones where the
  // order carries meaning: the error-code table in modules/email-cloudflare, the
  // `files`/`env`/`rules` shape of the override blocks in this very file and the
  // template's, lint-staged's glob-to-command map, the URL-segment order in
  // registry.ts's parsed spec, and the descriptor fixtures in applier.test.ts that
  // mirror a registry item on disk. Alphabetising those is churn against readability.
  // Do not re-order anything back — the rule is off for what it *still* reports.
  //
  // `unicorn/import-style` wants default imports for `node:path` and friends,
  // against the named-import style used in every file.
  "sort-keys": "off",
  "unicorn/import-style": "off",

  // --- Increment operator --------------------------------------------------
  // `no-plusplus` fires 13 times, mostly inside the LCS diff in
  // packages/cli/src/lib/diff.ts. Note that `oxlint --fix-suggestions` "fixes"
  // `a[i++]` to `a[i += 1]`, which is a different program — the tests do not
  // catch it. Never run that flag here; `lint:fix` is `--fix` only.
  "no-plusplus": "off",

  // --- Type-strictness tier ------------------------------------------------
  // typescript-eslint's strict-type-checked tier. It fires on the JSON.parse
  // boundary (where ajv, not the type system, is what actually validates — see
  // packages/cli/src/lib/schema.ts), on ts-morph's `any`-typed AST, and on
  // idiomatic truthiness tests. Turning these into real fixes is a typing
  // project of its own, not a lint config change.
  "typescript/no-dynamic-delete": "off",
  "typescript/no-non-null-assertion": "off",
  "typescript/no-unsafe-assignment": "off",
  "typescript/no-unsafe-call": "off",
  "typescript/no-unsafe-member-access": "off",
  "typescript/no-unsafe-type-assertion": "off",
  "typescript/strict-boolean-expressions": "off",

  // --- Accessibility shape, not accessibility ------------------------------
  // Both of these fire on markup that is already accessible. `prefer-tag-over-role`
  // wants `<output>` for `role="status"` and `<fieldset>` for `role="group"` — a
  // change to shipped markup with different layout defaults, which is a UI decision
  // and not a lint fix. `label-has-associated-control` fires on the `Label`
  // primitive in the design system, where the control is supplied by the call site.
  "jsx-a11y/label-has-associated-control": "off",
  "jsx-a11y/prefer-tag-over-role": "off",

  // --- Thresholds and remaining style --------------------------------------
  // Arbitrary numeric limits and shape preferences with no defect behind them.
  "class-methods-use-this": "off",
  complexity: "off",
  "max-classes-per-file": "off",
  "no-nested-ternary": "off",
  "prefer-destructuring": "off",
  "typescript/method-signature-style": "off",
  "typescript/parameter-properties": "off",
  "unicorn/no-nested-ternary": "off",
  // On since ultracite 7.12. It wants a helper hoisted out of the scope it sits in, away
  // from its one caller: a `describe` block's fixture builder, a factory's closure.
  // The template config turns it off for the same reason.
  "unicorn/consistent-function-scoping": "off",
};

// The repo's rule map, named so the module-test override below can put it back.
const rules = {
  ...ultracite.rules,
  ...suppressed,
  // Ultracite enables `default-case`, `consistent-return` AND the strict form of
  // `switch-exhaustiveness-check`, which cannot all be satisfied at once: dropping
  // the `default` clause to satisfy the third trips the first two. Treating a
  // `default` as exhaustive reconciles them without turning any of the three off.
  "typescript/switch-exhaustiveness-check": [
    "error",
    { considerDefaultExhaustiveForUnions: true },
  ],
  // Ultracite's core preset ships `no-console: "off"`. Console output is a
  // deliberate feature in exactly three places (exempted in `overrides`) and a
  // defect everywhere else — above all in the assets we ship to users. #66's
  // logger guard was dropped and pointed at this line.
  "no-console": "error",
  // Ultracite ships this as `["error", "always"]`, a stack-trace style preference
  // that fired 11 times. The rule's `in-try-catch` mode is the correctness half —
  // it catches a returned, un-awaited promise escaping the enclosing `catch`, where
  // the handler never runs. That mode reports zero findings here, so the bug class
  // stays guarded for free instead of being switched off with the style tier.
  "typescript/return-await": ["error", "in-try-catch"],
  // A chain that ends in `.finally()` after its `.catch()` handles the rejection.
  "promise/catch-or-return": ["error", { allowFinally: true }],
};

// The template config's own path overrides, re-rooted at the template directory. Its
// globs are relative to a scaffolded project (`packages/ui/src/components/**`), and the
// same files sit under packages/cli/templates/base/ here.
const TEMPLATE_DIR = "packages/cli/templates/base";
const templateOverrides = template.overrides.map((override) => ({
  ...override,
  files: override.files.map((glob) => `${TEMPLATE_DIR}/${glob}`),
}));

export default defineConfig({
  ...ultracite,

  rules,

  overrides: [
    // Ultracite's own override blocks first, so ours can correct them. `core`
    // relaxes two rules for test files; `vitest` adds the vitest plugin over the
    // same globs; `tanstack` relaxes filename-case under `routes/`.
    ...ultracite.overrides,

    // --- Shipped files take the template's rules ---------------------------
    // Module payloads and the base template land in a scaffolded project, and that
    // project lints them with packages/cli/templates/base/oxlint.config.mjs, not with
    // this file. The `suppressed` block above is wider than the template's, so a payload
    // that passed here used to fail a user's first commit (issue #152). This override
    // puts the template's rule map back on those files. It sits first, so the per-path
    // overrides below can still exempt one file. An exemption for a payload path must
    // have a matching override in the template config, or the scaffold still fails.
    //
    // The template config resolves `ultracite` from this repo's node_modules, so the
    // repo pins the template's `oxlint` and `ultracite` versions. The PIN_RULES table in
    // scripts/verify-pins.ts holds them together.
    {
      files: ["modules/*/files/**", `${TEMPLATE_DIR}/**`],
      rules: template.rules,
    },
    // The template's own exemptions, so a base file sees exactly what it sees after
    // `saasaloy init`.
    ...templateOverrides,

    // --- The public site ---------------------------------------------------
    // apps/web is Saasaloy's own landing page, copied from the base template's apps/web
    // and packages/ui (plan 0091). It never ships to a project, but its code started as
    // template code, so it takes the template's rule map and the two template exemptions
    // its files still match: Node globals for the config files, and the vendored
    // primitives' label rule. Browser globals for everything under src/.
    {
      files: ["apps/web/**"],
      rules: template.rules,
    },
    {
      files: ["apps/web/*.config.{js,mjs,ts}"],
      env: { node: true },
    },
    {
      files: ["apps/web/src/**"],
      env: { browser: true, node: false },
    },
    // The site gate's scripts (gate:a11y, gate:lighthouse) run on Node, and they report
    // to the terminal, so they print. Code they hand to the page runs in the browser.
    {
      files: ["apps/web/scripts/**"],
      env: { node: true, browser: true },
      rules: { "no-console": "off" },
    },
    {
      files: ["apps/web/src/components/**"],
      rules: { "jsx-a11y/label-has-associated-control": "off" },
    },
    // The illustrations draw SVG text through their own `Label` helper. Ultracite 8 sets
    // `labelComponents: ["Label"]`, so the rule reads that helper as a form label.
    {
      files: ["apps/web/src/illustrations/**"],
      rules: { "jsx-a11y/label-has-associated-control": "off" },
    },
    // A module's tests never ship: no descriptor lists a `.test.ts` file. They stay
    // repo code and take the repo's rules back. oxlint has no negated glob to skip
    // them above, and this block resets every rule, so Ultracite's test-file blocks
    // run again after it.
    {
      files: ["modules/*/files/**/*.{test,vitest}.ts"],
      rules,
    },
    ...ultracite.overrides,
    // A module's Vitest file does ship. It is `<name>.vitest.ts` here, so `pnpm
    // test:modules` (`node --test` over `*.test.ts`) skips it, and its descriptor renames
    // it to `<name>.test.ts` in the project. Ultracite's test-file globs
    // (`**/*.{test,spec,…}`) miss the `.vitest.ts` name, so without this block the
    // scaffold's Vitest rules reached these files only after `saasaloy add` (issue #266).
    // The blocks are Ultracite's own test-file overrides, re-targeted rather than listed
    // by hand, so a preset bump cannot open the gap again. They take none of the
    // node:test exemptions below: the file runs on Vitest in the project.
    //
    // Assert it after any change here: plant `expect(await Promise.resolve(1)).toBe(1)`
    // in modules/auth/files/api/routes/auth.vitest.ts and confirm
    // `vitest/prefer-expect-resolves` fires.
    ...ultracite.overrides
      .filter((override) =>
        override.files.some((glob) => glob.startsWith("**/*.{test,spec"))
      )
      .map((override) => ({
        ...override,
        files: ["modules/*/files/**/*.vitest.ts"],
      })),

    // --- Node surfaces -----------------------------------------------------
    // The CLI's own source and the maintainer scripts. `ultracite/oxlint/core`
    // sets `env: { browser: true }` and nothing else, so Node globals have to be
    // added rather than un-applied. These two paths are also exactly what the
    // type-aware `pnpm lint` pass targets — see `lint:types` in package.json.
    // `import/no-cycle` matches the template's rule, which the overrides above already
    // apply to the shipped files.
    {
      files: ["packages/cli/src/**", "scripts/**"],
      env: { browser: false, node: true },
      rules: { "import/no-cycle": ["error", { ignoreTypes: true }] },
    },

    // --- Cloudflare Workers surfaces ---------------------------------------
    // Module code that runs on workerd: fetch/Response/caches are global and
    // `process` is not. Type-aware linting never reaches these — they are shipped
    // assets whose `@repo/tsconfig` reference resolves only after scaffolding.
    {
      files: [
        "modules/api/files/**",
        "modules/auth/files/**",
        "modules/database/files/**",
        "modules/email*/files/**",
        "modules/kv*/files/**",
        "modules/logger*/files/**",
        "modules/queue*/files/**",
      ],
      env: { node: false, serviceworker: true, worker: true },
    },

    // --- React surfaces ----------------------------------------------------
    // The shipped design system and the waitlist module's client components:
    // browser globals plus React 19. Type-aware off, same reason as above.
    {
      files: [
        "modules/waitlist/files/web/**",
        "packages/cli/templates/base/packages/ui/**",
      ],
      env: { browser: true, node: false },
    },

    // --- Astro -------------------------------------------------------------
    // oxlint parses `.astro` natively — no parser wiring, no plugin chain. Both
    // the `---` frontmatter and client `<script>` blocks are linted.
    //
    // KEEP `.astro` OUT OF THE TYPE-AWARE PASS. `apps/web/tsconfig.json` includes
    // the build-generated `.astro/types.d.ts`, so type-aware linting here would
    // need `astro sync` before every `pnpm lint`, including on a fresh clone.
    // Today that falls out for free: `.astro` exists only in shipped assets,
    // which the type-aware invocation never reaches. Do not "fix" it by widening
    // `lint:types` to cover them.
    {
      files: ["**/*.astro"],
      env: { astro: true, browser: true },
    },

    // --- Component filenames -----------------------------------------------
    // React and Astro components are PascalCase by their own conventions;
    // unicorn wants kebab-case for everything.
    {
      files: ["**/*.astro", "**/*.tsx"],
      rules: { "unicorn/filename-case": "off" },
    },

    // --- Test-file shape ---------------------------------------------------
    // Assertion counts and a mandatory top-level `describe` are house style, and
    // this repo's suites are organised by exported function instead. The globs
    // and `plugins` here mirror Ultracite's vitest block on purpose: an override
    // that reconfigures a plugin's rule has to re-declare the plugin, or the
    // entry is silently ignored.
    {
      files: [
        "**/*.{test,spec}.{ts,tsx,js,jsx}",
        "**/__tests__/**/*.{ts,tsx,js,jsx}",
      ],
      plugins: ["vitest"],
      rules: {
        // A test that asserts on help output has to swap `console.log` for a capture
        // and swap it back. That is the assertion, not stray debug output, and the
        // rule cannot tell the two apart.
        "no-console": "off",
        "vitest/max-expects": "off",
        "vitest/require-top-level-describe": "off",
      },
    },

    // --- Module payload tests run on node:test, not vitest -----------------
    // `pnpm test:modules` runs `modules/*/files/**/*.test.ts` under `node --test`,
    // because vite cannot transform a payload file: it loads a tsconfig for every
    // file, and a payload's `tsconfig.json` extends `@repo/tsconfig/base.json`,
    // which resolves only inside a scaffolded project. See CONTRIBUTING.md.
    //
    // So these two rules are pointing the file at a runner it cannot use. Nothing
    // else in Ultracite's vitest block is turned off: the assertion-shape rules
    // above still apply, and they read `describe`/`it` the same either way. This
    // is an override glob rather than an inline directive because the CLI copies
    // files out of `modules/*/files/`, and a directive in one of them would land
    // in a user's project.
    {
      files: ["modules/*/files/**/*.{test,vitest}.ts"],
      plugins: ["vitest"],
      rules: {
        "no-console": "off",
        "vitest/no-import-node-test": "off",
        "vitest/prefer-importing-vitest-globals": "off",
        // Same reason: `it.each` is vitest's, and `node:test`'s `it` has no `.each`, so
        // a table-driven case here is written as a plain loop on purpose.
        "vitest/prefer-each": "off",
        // `safeUrl`'s job is to refuse `javascript:alert(...)`, so the test that proves
        // it has to write that URL out. Splitting the literal to dodge the rule would
        // hide the one string the assertion is about. Off for these files only; it stays
        // on for every payload file we ship.
        "no-script-url": "off",
      },
    },

    // --- Base template tests run on node:test too --------------------------
    // `packages/env` ships its own tests, and a scaffolded project runs them with
    // `node --test` — the base carries no test runner to install, which is the whole
    // reason the capability's tests are written against `node:test`. `pnpm test:base`
    // runs the same files here. Same two rules off as the payload tests above, and for
    // the same reason: they point the file at a runner it cannot use.
    //
    // An override glob rather than an inline directive, because `saasaloy init` copies
    // these files into a user's project, where the directive would land too.
    {
      files: ["packages/cli/templates/base/packages/*/src/**/*.test.ts"],
      plugins: ["vitest"],
      rules: {
        "vitest/no-import-node-test": "off",
        "vitest/prefer-importing-vitest-globals": "off",
        "vitest/prefer-each": "off",
      },
    },

    // --- Storage provider tests reject with a vendor's error object --------
    // A storage provider's job is to map a vendor failure onto one of six codes, so
    // the test hands its fake binding the exact `Error` R2 throws — carrying `code`
    // or `status` — and asserts what comes back out. The rejection reason is held in
    // a table variable rather than written inline, which is the one shape
    // `prefer-promise-reject-errors` cannot see through without type information,
    // and `lint:types` does not reach a payload file (its tsconfig resolves only
    // inside a scaffolded project). Every reason in that table is an `Error`; the
    // tuple type says so.
    {
      files: ["modules/storage-*/files/**/*.{test,vitest}.ts"],
      rules: { "prefer-promise-reject-errors": "off" },
    },

    // --- Maintainer script tests also run on node:test ---------------------
    // `pnpm test:scripts` runs `scripts/**/*.test.ts` under `node --test`, because
    // `scripts/` has no build step at all: Node 24 strips the types and runs the file
    // (ADR/#54). Same two vitest rules off as the payload tests above, for the same
    // reason — they point the file at a runner it cannot use.
    //
    // `no-floating-promises` is the one addition. These files are the first node:test
    // suites inside the type-aware pass (`lint:types` covers `packages/cli/src` and
    // `scripts`), and node:test's `describe`/`it` return a promise the runner itself
    // awaits. Prefixing twenty call sites with `void` would say nothing the runner
    // does not already guarantee.
    {
      files: ["scripts/**/*.test.ts"],
      plugins: ["vitest"],
      rules: {
        "typescript/no-floating-promises": "off",
        "vitest/no-import-node-test": "off",
        "vitest/prefer-importing-vitest-globals": "off",
        // Same reason: `it.each` is vitest's, and `node:test`'s `it` has no `.each`, so
        // a table-driven case here is written as a plain loop on purpose.
        "vitest/prefer-each": "off",
      },
    },

    // --- The public site's tests run on node:test too ----------------------
    // `apps/web` runs `src/**/*.test.ts` and `scripts/**/*.test.ts` with `node --test`
    // through its own `test` script, the same runner as `scripts/`, so it installs no test framework for one
    // pure function (plan 0091, Tests row). Same two vitest rules off, for the same
    // reason: they point the file at a runner it cannot use.
    {
      files: ["apps/web/{src,scripts}/**/*.test.ts"],
      plugins: ["vitest"],
      rules: {
        "vitest/no-import-node-test": "off",
        "vitest/prefer-importing-vitest-globals": "off",
        "vitest/prefer-each": "off",
      },
    },

    // --- no-console exemptions ---------------------------------------------
    // Terminal UX is the product here: @clack/prompts + picocolors write to the
    // console by design (ADR 0009). Note this is the help surface only — `index.ts`
    // bootstraps, `cli.ts` prints the top-level help and the unknown-command error,
    // and `lib/usage.ts` prints one command's `--help`. Help is plain stdout on
    // purpose: it has to survive a pipe into a pager, which a clack rail does not.
    // Every other file under packages/cli/src goes through lib/logger.ts.
    {
      files: [
        "packages/cli/src/index.ts",
        "packages/cli/src/cli.ts",
        "packages/cli/src/lib/usage.ts",
      ],
      rules: { "no-console": "off" },
    },
    // Maintainer tooling — these scripts *are* their output.
    {
      files: ["scripts/**"],
      rules: { "no-console": "off" },
    },
    // The console providers (email-console, sms-console, …): writing the message
    // to stdout is the whole implementation. Ditto any future logger-console
    // provider — `modules/logger*/` does not exist yet, so that glob is
    // forward-looking on purpose (see #66).
    {
      files: [
        "modules/*-console/files/**",
        "modules/logger*/files/**",
        // The queue module's example job: its whole body is one log line, which is
        // what makes it a readable worked example of `ctx.step`.
        "modules/queue/files/src/jobs/**",
      ],
      rules: { "no-console": "off" },
    },
    // A queue provider's Worker exports — the batch consumer and the cron tick — run
    // outside a request, so there is no `c.get("log")` to reach for, and the capability
    // core has zero runtime dependencies, so it cannot import `@repo/logger` either
    // (ADR 0020, ADR 0033). The lines here are the gate warning and the dead-letter
    // failures, both of which Workers Logs indexes from `console` directly.
    {
      files: ["modules/queue-*/files/**"],
      rules: { "no-console": "off" },
    },
    // The `e2e` module's payload is a Playwright workspace, and the vitest preset's file
    // glob (`**/*.{test,spec,…}`) claims its specs. Those files call a `test` and an
    // `expect` from `@playwright/test`, so every vitest rule reading them reports on an API
    // that is not there. Derived from the preset rather than listed by hand, so a preset
    // bump cannot reopen the gap. The scaffolded project's own config carries the same
    // override for `packages/e2e/**`; see `packages/cli/templates/base/oxlint.config.mjs`.
    //
    // `prepare.ts` and `global-teardown.ts` are node scripts: they report to stdout and
    // exit with a status the `e2e` script reads.
    //
    // `modules/*/files/e2e/**` is the same workspace: a module such as `auth-phone` ships its
    // own flow and helpers into it under `@e2e/`.
    //
    // KEEP THIS LAST. oxlint lets the last matching override win.
    {
      files: ["modules/e2e/files/**", "modules/*/files/e2e/**"],
      plugins: ["vitest"],
      rules: {
        ...Object.fromEntries(
          (vitest.overrides ?? []).flatMap((override) =>
            Object.keys(override.rules ?? {}).map((rule) => [rule, "off"])
          )
        ),
        "no-console": "off",
        "unicorn/no-process-exit": "off",
      },
    },
  ],
});
