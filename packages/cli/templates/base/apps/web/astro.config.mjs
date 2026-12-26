// @ts-check
import { fileURLToPath } from "node:url";
import cloudflare from "@astrojs/cloudflare";
import react from "@astrojs/react";
import { devPort } from "@repo/env/dev-port";
import { devGzip } from "@repo/tooling/vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";
import { loadEnv } from "vite";

// The dev port: `DEV_PORT` from apps/web/.env.local, which `pnpm dev:ports` writes, or
// 3000 when it is unset. Astro has no `mode` argument here, so NODE_ENV stands in for it.
const PORT = devPort(
  loadEnv(process.env.NODE_ENV ?? "development", process.cwd(), "DEV_PORT")
    .DEV_PORT,
  3000,
  "apps/web/.env.local"
);

// The public origin: `PUBLIC_SITE_URL`, the key the canonical URLs read through
// src/env.ts. Astro hands it to every page and endpoint as `site`, so sitemap.xml and
// robots.txt name the same host. An unset key stops the build in src/env.ts.
const { PUBLIC_SITE_URL } = loadEnv(
  process.env.NODE_ENV ?? "development",
  process.cwd(),
  "PUBLIC_SITE_URL"
);

// Only `astro dev` uses node_modules/.vite; every other command gets its own Vite cache.
// Each command keeps pre-bundled dependencies there, stamped with a hash of the config
// that made them. The hashes differ between commands, and Vite deletes a cache whose hash
// does not match. So `astro build`, or the `astro sync` that `pnpm typecheck` runs, beside
// a live `astro dev` deletes the dev server's deps_ssr folder, and the next module the dev
// server loads from it fails with "The file does not exist at .../deps_ssr/<dep>.js which
// is in the optimize deps directory". Test `command !== "dev"`, not `=== "build"`: a list
// of the other commands misses the next one Astro adds.
/** @returns {import("astro").AstroIntegration} the integration that moves the non-dev cache */
function separateBuildCache() {
  return {
    name: "separate-build-cache",
    hooks: {
      "astro:config:setup": ({ command, updateConfig }) => {
        if (command !== "dev") {
          updateConfig({ vite: { cacheDir: "node_modules/.vite-build" } });
        }
      },
    },
  };
}

// Every React component the dev server can render, for Vite's dependency scan. See the
// `optimizeDeps` notes in `vite` below.
const COMPONENT_ENTRIES = ["src/**/*.tsx", "../../packages/ui/src/**/*.tsx"];

// Static output — the marketing site is content-first, and every page here is
// prerendered at build time. `output: "static"` is written out rather than left to the
// default so the next person changing this file has to mean it.
//
// The Cloudflare adapter is registered anyway, and src/pages/500.astro is why. Astro
// only treats a 500 page as an error handler when an adapter is present; without one it
// is an ordinary page nothing ever routes to. The adapter also means the first page a
// module drops in with `prerender = false` runs on demand with no config change and
// inherits that same 500 screen.
//
// Registering it costs no Worker while everything is prerendered: the adapter builds in
// assets-only mode, emits no server entry, and moves the site to dist/client. That move
// is why wrangler.jsonc points `assets.directory` there — read its comment before you
// change either file.
//
// The React integration ships in the base template itself (not per-feature) — every
// downstream module (waitlist, admin, ui components) needs `.tsx` islands sooner or
// later, so it's set up once here rather than patched in repeatedly.
export default defineConfig({
  site: PUBLIC_SITE_URL,
  output: "static",
  // Sessions off. Left unset, the Cloudflare adapter reads this key, decides sessions are
  // wanted, and writes a `SESSION` KV namespace binding with no id into the config it
  // generates at dist/client/wrangler.json — which is the config `wrangler deploy` actually
  // reads (see wrangler.jsonc). A prerendered marketing site stores no session, so that
  // would be a namespace to provision for nothing. Note this is Astro's own `session`, not
  // an adapter option; passing it to `cloudflare()` below does nothing.
  session: false,
  // `imageService: "compile"` optimises images during the build and serves the results
  // as plain assets. The adapter's default would reach for Cloudflare's IMAGES binding
  // at runtime, which needs a Worker this site does not have.
  //
  // package.json pins @cloudflare/vite-plugin, which this file never imports. The
  // adapter takes it through a caret range, and each release of the plugin raises the
  // wrangler version it demands at startup, so an unpinned install pairs a new plugin
  // with our pinned wrangler and `astro dev` exits before it is ready. The direct pin
  // makes pnpm install the same plugin for the adapter. Move it and `wrangler` together:
  // they release as a pair, and apps/api (once added) pins the same two versions.
  adapter: cloudflare({ imageService: "compile" }),
  integrations: [react(), separateBuildCache()],
  // `PORT` above: a per-worktree port in a linked worktree, 3000 in the main checkout. A
  // bad `DEV_PORT` fails at startup, naming the file. The api's `CORS_ORIGINS` and the
  // page's `PUBLIC_API_URL` come from the same `pnpm dev:ports` run, so the port and the
  // origins move together. `strictPort` makes a busy port a loud failure instead of a
  // silent +1 that turns into a mystery CORS rejection.
  server: { port: PORT },
  vite: {
    // Tailwind 4 is a Vite plugin, not an Astro integration — `@astrojs/tailwind` is EOL
    // and never supported v4. The theme lives in packages/ui: the @source globs in
    // src/styles/globals.css, the tokens in src/styles/brand.css, and the landing
    // utilities in src/styles/web.css, which imports brand.css and which Layout.astro
    // imports via `@repo/ui/styles/web.css`.
    //
    // `devGzip()` compresses what the dev server sends (dev only). `restartOnLockfile()`
    // is left out: Astro keeps its own handlers on the Vite watcher, and a bare Vite
    // restart replaces the watcher under them. Restart `pnpm dev` after an install.
    plugins: [tailwindcss(), devGzip()],
    server: { strictPort: true },
    // Dev only: pre-bundle every dependency the React components import before the
    // first request. In dev the adapter renders inside workerd, and Vite's scan starts
    // from the pages, so it never walks into @repo/ui (a linked workspace, not an npm
    // package) or the islands a module drops in src/. Without these entries Vite finds
    // lucide-react, @base-ui/react and the rest mid-request, re-bundles, and reloads the
    // worker. The re-run components then import a fresh copy of react while
    // react-dom/server holds the old one, and every hook throws "Invalid hook call".
    // A glob, not an include list, so a component a module adds is covered with no edit
    // here.
    ssr: {
      // Vite types `ssr.optimizeDeps` without `entries`, but merges the whole object into
      // `environments.ssr.optimizeDeps`, which honours it. Type gap only.
      // @ts-expect-error -- `entries` reaches the ssr environment at runtime.
      optimizeDeps: { entries: COMPONENT_ENTRIES },
    },
    // The browser needs the same entries. Its scan reads an .astro page's <script> tags but
    // not the frontmatter that imports an island, so the islands' own dependencies arrive
    // mid-request. Vite re-bundles, renames the shared chunks, and deletes the ones the
    // page already asked for: "The file does not exist at .../deps/react-dom-<hash>.js
    // which is in the optimize deps directory", then a full reload.
    optimizeDeps: { entries: COMPONENT_ENTRIES },
    resolve: {
      // `@web` mirrors saasaloy.json's alias of the same name (apps/web/src) — that
      // alias only drives the CLI's file-placement when a module's files[] target
      // `@web/...`; this is what makes the dropped source's own `@web/...` imports
      // (e.g. a dropped page importing @web/components/*) actually resolve.
      alias: { "@web": fileURLToPath(new URL("src", import.meta.url)) },
    },
  },
});
