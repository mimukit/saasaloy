# Research: the toolchain of the `mobile` module (Expo in a Saasaloy workspace)

Run 2026-12-11 on a Linux box with no Android SDK, no `/dev/kvm` and no Expo account. Plan: `docs/plans/0137-plan-mobile-app-modules-2026-12-11.md`, Phase 3. Issue [#437](https://github.com/mimukit/saasaloy/issues/437). Decision: [ADR 0075](../adr/0075-adr-the-mobile-app-runs-on-expo-58-nativewind-5-and-the-better-auth-expo-plugin-2026-12-11.md).

## Recommendation

Scaffold `apps/mobile` on Expo SDK 58 (`expo` 58.1.2, `react-native` 0.88.2, `react` 19.3.0) with Expo Router 58.0.35 and NativeWind 5.0.0-rc.2 on the base's Tailwind 4.3.3. Keep the base pnpm settings and add one scoped override, `"@expo/metro-config>lightningcss": "1.30.1"`. Import `brand.css` straight into the app's CSS entry; no token file is needed. Add a `@repo/auth/expo` subpath with `createExpoClient`, and put the server `expo()` plugin on the client instance through a plugin that also trusts the app scheme.

Every question below passed except the EAS `development` build, which needs an Expo account this box does not have.

## Setup

- A throwaway project, `.dev/spike-mobile`, made by this repo's CLI: `pnpm --filter saasaloy build`, `node packages/cli/dist/index.js init .dev/spike-mobile --no-install --testing=tests-after`, then `./saasaloy add api auth app --with database-postgres --yes` through `scripts/saasaloy-shim.sh`.
- `apps/mobile` written by hand in that project, then `pnpm install` at the project root (pnpm 12.3.4, Node 24.24.0).
- Versions came from `bundledNativeModules.json` in the `expo@58.1.2` tarball (`npm pack expo@58.1.2`), and from `npm view` for each range.

| Package | SDK 58 entry | Pinned |
|---|---|---|
| react | 19.3.0 | 19.3.0 |
| react-native | 0.88.2 | 0.88.2 |
| expo-router | ~58.0.35 | 58.0.35 |
| expo-secure-store | ~58.0.4 | 58.0.4 |
| react-native-screens | ~4.31.0 | 4.31.0 |
| react-native-safe-area-context | ~5.11.1 | 5.11.1 |
| expo-dev-client | ~58.0.22 | 58.0.22 |
| nativewind | not listed | 5.0.0-rc.2 (npm `rc`; `latest` 4.2.7 is Tailwind 3 only) |
| react-native-css | not listed | 4.0.0-rc.1 (the exact peer of nativewind 5.0.0-rc.2) |

`react-native@0.88.2` has the peer `react ^19.3.0`, which the base already pins.

## a. Metro in the pnpm workspace

Metro bundles from the isolated pnpm layout with the base `pnpm-workspace.yaml` unchanged in shape: no `nodeLinker: hoisted`, no `publicHoistPattern`, and no `watchFolders` or `resolver` keys. Expo's `getDefaultConfig` detects the workspace root by itself. The whole config is three lines:

```js
import { getDefaultConfig } from "expo/metro-config";
import { withNativewind } from "nativewind/metro";

export default withNativewind(getDefaultConfig(import.meta.dirname));
```

The first export reached `Android Bundling failed 9990ms ... expo-router/entry.js (1822 modules)`: Metro had resolved all 1822 modules through pnpm symlinks, and the failure was in the CSS step (section c).

The file is `metro.config.mjs`. A CommonJS `metro.config.js` fails `oxlint` `unicorn/prefer-module` on `require`, `module` and `__dirname`; the ESM file loads in Expo 58 and passes.

## b. One React in the Android bundle

SDK 58 lists React 19.3.0, the version `apps/web` and `apps/app` already use, so no per-workspace pin is needed.

```
$ pnpm why react | grep '^react@'
react@19.3.0
$ pnpm why react-native | grep '^react-native@'
react-native@0.88.2
$ pnpm exec expo export --platform android --no-bytecode --no-minify --output-dir <dir>
$ grep -o 'exports.version = "[0-9.]*"\|reconcilerVersion: "[0-9.]*"' <bundle>.js | sort | uniq -c
      1 exports.version = "19.3.0"
      1 reconcilerVersion: "19.3.0"
```

One React module and one renderer. The same bundle has no match for `drizzle-orm` or `cloudflare:workers`, so `AppType` stays a type-only import.

## c. NativeWind on Tailwind 4 with the brand tokens

NativeWind 5 compiles through `react-native-css`, which runs lightningcss over Tailwind's output. With the default resolution the export failed:

```
 ERROR  Error: failed to deserialize; expected an object-like struct named Specifier, found ()
    at .../lightningcss@1.33.0/node_modules/lightningcss/node/index.js:56:14
    at compile (.../react-native-css/dist/commonjs/compiler/compiler.js:123:7)
```

`react-native-css/dist/commonjs/compiler/lightningcss-loader.js` resolves lightningcss from `@expo/metro-config`, whose range `^1.30.1` resolved to 1.33.0, and not from the app. A compile of the Tailwind output, one top-level rule at a time, found that every rule with `var()` fails:

```
== 1.31.1 -> lightningcss@1.31.1
all false
FAIL top: .rounded-lg {   border-radius: var(--radius-lg); }
== 1.30.1 -> lightningcss@1.30.1
all true
```

1.32.0 and 1.33.0 fail the same way. The fix is one scoped override in `pnpm-workspace.yaml`. A global override would also move Vite 8.3.1 (`^1.33.0`) and `@tailwindcss/node` 4.3.3 (pins 1.32.0).

```yaml
overrides:
  "@expo/metro-config>lightningcss": "1.30.1"
```

With the override, `global.css` imports the brand file directly:

```css
@import "../../packages/ui/src/styles/brand.css";
@import "nativewind/theme";
```

react-native-css converts the oklch values to hex at build time with `colorjs.io`. The bundle holds both palettes:

```
["primary", [["#171717"]   (light, :root, from oklch(0.205 0 0))
["primary", "#e5e5e5"]     (dark, .dark, from oklch(0.922 0 0))
```

So the plan's fallback, a generated token file, is not needed. Two costs remain:

- `brand.css` puts dark tokens under the `.dark` class. react-native-css makes `.dark` a named container, so the root view sets `className="dark"` when `useColorScheme()` returns `dark`. The hex values are in the bundle; the switch on a device is a Phase 5 check.
- `brand.css` imports `globals.css`, whose `@source` globs scan the web components in `packages/ui`. The native stylesheet carries those classes too: the Hermes bundle is 4.6 MB against 4.5 MB with Tailwind's bare layers.

## d. Lint, format, type check, tests and turbo tasks

All four `pnpm lint` passes, `tsc` and vitest run over `apps/mobile` with the base configs:

```
$ pnpm lint                          -> exit 0 ("All matched files use Prettier code style!")
$ (cd apps/mobile && tsc --noEmit)   -> exit 0
$ pnpm exec vitest run apps/mobile   -> Test Files 1 passed (1), Tests 2 passed (2)
$ pnpm exec turbo run typecheck build --filter=@repo/mobile
  Tasks: 3 successful, 3 total
$ pnpm exec turbo run clean --filter=@repo/mobile -> Tasks: 1 successful
```

Scripts: `build` (`expo export --platform android`), `clean` (`rimraf -g dist .expo "*.tsbuildinfo"`, `rimraf` 6.1.3), `dev` (`expo start`), `typecheck` (`tsc --noEmit`). The base `turbo.json` tasks fit as they are. The `build` task's `env` list needs `EXPO_PUBLIC_*` so a changed value misses the cache. `turbo run build --filter=@repo/mobile` also builds `@repo/api` first, because `apps/mobile` lists `@repo/api` for `AppType`.

`expo start --port 8081` served `packager-status:running` and an Android development bundle (HTTP 200, 10375742 bytes). The process was stopped after the check.

Type-check details:

- `tsconfig.json` extends `expo/tsconfig.base` and sets `"types": ["@cloudflare/workers-types", "expo/types", "node"]`. `expo/types` declares `*.css`; without it TypeScript 7 reports `TS2882` on `import "../global.css"`.
- `AppType` makes tsc read `apps/api` and `packages/db`, which calls Vite's `import.meta.glob`. `apps/app` solves this with `vite/client` types. In `apps/mobile`, pnpm 12.3.4 linked a `vite` devDependency to a missing `vite@8.3.1` directory, even after `pnpm install --force`, so the app declares `ImportMeta.glob` in one `.d.ts` file.
- `expo install --check` asks for `typescript ~6.0.3`. The base pins 7.0.2 and tsc passes, so `"expo": { "install": { "exclude": ["typescript"] } }` goes into the app's `package.json`.
- `expo start` rewrote `tsconfig.json` once (it reformatted arrays and dropped a missing `expo-env.d.ts` from `include`). The scaffold ships the file in the shape Expo leaves alone.

## e. The Better Auth Expo plugin and the audience scope

How the auth module behaves (from `modules/auth/files/src/auth.ts` and `server.ts`):

- The client instance has `basePath: "/auth"` and the cookie prefix `client`, or `<AUTH_COOKIE_PREFIX>-client` in a linked worktree on http.
- `trustedOrigins` is the `CORS_ORIGINS` list and nothing else.
- `x-auth-audience` picks which of the caller's cookies the api gates read. No header means `client` (ADR 0050).

What the Expo plugins do (from `@better-auth/expo` 1.7.7 `dist/index.js` and `dist/client.js`):

- `expoClient` stores Set-Cookie values in `expo-secure-store`, sends them back as a `cookie` header, sends `expo-origin: <scheme>://`, and sets `credentials: "omit"`.
- It keeps only cookies whose names start with `cookiePrefix`. The default is `better-auth`, and an empty string falls back to it, so the app must pass `client`.
- The server `expo()` copies `expo-origin` into `origin` when a request has no `Origin`. It adds `exp://` to `trustedOrigins` only when `process.env.NODE_ENV === "development"`.

Better Auth merges `trustedOrigins` from each plugin's `init` (`runPluginInit` in `better-auth/dist/context/helpers.mjs`), so one plugin can wrap `expo()` and add the app scheme. A Node run of a Better Auth 1.7.7 instance with `basePath: "/auth"` and `cookiePrefix: "client"`, signing up with a stale `cookie` header as the app does:

```
no scheme in trustedOrigins, expo-origin spikemobile:// -> 403   (Invalid origin: spikemobile://)
scheme via plugin init,       expo-origin spikemobile:// -> 200 client.session_token
scheme via plugin init,       no expo-origin               -> 403
get-session with replayed Cookie header -> 200 user a0...
```

The app sends:

- `cookie`: the stored client cookie, on auth calls (the plugin adds it) and on api calls (the `hc` client adds it).
- `expo-origin: <scheme>://`, on auth calls (the plugin adds it).
- No `x-auth-audience`. The api reads the client session by default, and the app has no admin session.

With `mobilePlugin("spikemobile")` in `auth.plugins`, `tsc` passes in `packages/auth`, `apps/api` and `apps/app`, and `vite build` of `apps/api` exits 0.

## f. `@repo/auth/client` in React Native

`createClient(baseURL)` bundles in React Native: `@repo/auth/expo` imports `authClientPlugins` from the same file, and the export succeeds. It cannot serve the app, though. It takes no plugin argument, so it never gets `expoClient`. Without that plugin no cookie is stored, and a sign-in with a stored cookie and no `expo-origin` gets 403 (above).

A `@repo/auth/expo` subpath is needed. It exports `createExpoClient(baseURL, { scheme, cookiePrefix, storage })`, which spreads `authClientPlugins` and appends `expoClient`. `@better-auth/expo` goes into `packages/auth`, by ADR 0020, at the same exact version as `better-auth`. `@better-auth/expo` 1.7.30 has the peer `better-auth ^1.7.30`, and the auth module pins 1.7.7, so the two move together.

pnpm gives the `packages/auth` copy of `@better-auth/expo` the same Expo peers as `apps/mobile`: one `@better-auth+expo@1.7.7` directory, one `expo-secure-store@58.0.4`, one `react-native@0.88.2`. The `better-auth` copy is shared too (`dedupePeerDependents: true`).

## g. `expo export --platform android`

```
$ cd apps/mobile && pnpm exec expo export --platform android
Android Bundled 8972ms node_modules/.pnpm/expo-router@58.0.35_.../node_modules/expo-router/entry.js (1860 modules)

› android bundles (1):
_expo/static/js/android/entry-<hash>.hbc (4.6MB)

› Files (1):
metadata.json (1.8KB)

Exported: dist
```

Exit 0. It needs no account and no Android SDK.

## h. EAS `development` build

Not run. This box has no `EXPO_TOKEN` and no Expo account, and the run may not log in. The profile the owner runs, in `apps/mobile/eas.json` (eas-cli 28.2.0 is current on npm):

```json
{
  "cli": { "version": ">= 28.2.0", "appVersionSource": "remote" },
  "build": {
    "base": { "node": "24.15.0", "pnpm": "12.3.4" },
    "development": {
      "extends": "base",
      "developmentClient": true,
      "distribution": "internal",
      "channel": "development",
      "env": { "APP_VARIANT": "development" },
      "android": { "buildType": "apk" }
    }
  }
}
```

```
cd apps/mobile
pnpm dlx eas-cli@28.2.0 build --profile development --platform android
```

The build needs `expo-dev-client` 58.0.22 in the app; the spike export passes with it installed.

## Open items

- The EAS `development` build (Phase 2 accounts first).
- The `.dark` switch on a device (Phase 5).
- NativeWind 5 and react-native-css 4 are release candidates. Phase 6's Expo SDK group should watch both, and the lightningcss override goes once react-native-css accepts 1.31 or later.
