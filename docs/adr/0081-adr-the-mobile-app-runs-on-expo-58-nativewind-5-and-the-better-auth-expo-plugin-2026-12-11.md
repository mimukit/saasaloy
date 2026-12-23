# 0081: The mobile app runs on Expo 58, NativeWind 5 and the Better Auth Expo plugin

Plan 0137 adds a `mobile` module that scaffolds `apps/mobile`, a native app for clients, next to `apps/web` and `apps/app`. Before the module is written, its toolchain has to fit the base: pnpm's isolated layout, React 19.3.0, Tailwind 4.3.3, the base lint and test configs, and the two auth instances of ADR 0050. The Phase 3 spike on 2026-12-11 tested each point in a `.dev` project. Its commands and output are in [research 0020](../research/0021-research-mobile-toolchain-2026-12-11.md). Issue [#437](https://github.com/mimukit/saasaloy/issues/437).

## Status

accepted. Extends [ADR 0020](0020-adr-capability-owns-its-vendor-packages-2026-07-24.md) to the Expo client of Better Auth, and keeps [ADR 0050](0050-adr-client-and-admin-sessions-are-two-auth-instances-2026-10-23.md) unchanged. Phase 6 of plan 0137 adds the Expo SDK group to [ADR 0016](0016-adr-in-script-cooldown-gate-for-invisible-manifests-2026-07-24.md).

## The shape

- **Expo SDK 58, exact pins from the SDK list.** `expo` 58.1.2, `react-native` 0.88.2, `react` 19.3.0, `expo-router` 58.0.35, `expo-secure-store` 58.0.4, `expo-dev-client` 58.0.22, and the other Expo packages at the versions `bundledNativeModules.json` lists. SDK 58 uses the same React as the base, so the workspace has one React and the Android bundle has one React module. No `react-dom`, because the app has no web target.
- **Base pnpm settings plus one scoped override.** Metro resolves through the isolated layout with no `nodeLinker`, `publicHoistPattern`, `watchFolders` or `resolver` change. The base template's `pnpm-workspace.yaml` carries `"@expo/metro-config>lightningcss": "1.30.1"` under `overrides`. react-native-css loads lightningcss through `@expo/metro-config`, and every later lightningcss release fails on each `var()`. The override is in the base and not in the module, because no patch kind writes `pnpm-workspace.yaml`. It is scoped to the `@expo/metro-config` parent, so a project without the `mobile` module installs no package it applies to.
- **`metro.config.mjs`, three lines.** `withNativewind(getDefaultConfig(import.meta.dirname))`. ESM, so the base oxlint rules pass. No `babel.config.js`.
- **NativeWind 5 on Tailwind 4.** `nativewind` 5.0.0-rc.2 with `react-native-css` 4.0.0-rc.1, `tailwindcss` and `@tailwindcss/postcss` 4.3.3, and a `postcss.config.mjs`. NativeWind 4 accepts only Tailwind 3. The CSS entry `global.css` imports `packages/ui/src/styles/brand.css` and `nativewind/theme`. react-native-css converts the oklch tokens to hex at build time, so no generated token file exists. The root view sets the `dark` class from `useColorScheme()`, because `brand.css` keys its dark tokens to `.dark`.
- **`@repo/auth/expo` is the app's auth client.** `packages/auth` exports `createExpoClient(baseURL, { scheme, cookiePrefix, storage })`. It spreads `authClientPlugins` and adds `expoClient` from `@better-auth/expo/client`. `@better-auth/expo` is a dependency of `packages/auth` at the same exact version as `better-auth`. The app passes `expo-secure-store` as the storage and `client` as the cookie prefix, because the plugin keeps only cookies with that prefix. A linked worktree's api names its cookie `<AUTH_COOKIE_PREFIX>-client`, and no key carries that prefix into the bundle: `pnpm dev:ports` writes only for services with a dev port, and the app has none. So the app signs in against the main checkout's api, and an owner who needs a worktree's api passes its prefix by hand.
- **One `auth.plugins` row on the client instance.** It wraps the server `expo()` plugin and adds `<scheme>://` to `trustedOrigins` through the plugin's `init`. `expo()` turns the app's `expo-origin` header into `origin`, and Better Auth's origin check then needs the scheme. The admin instance gets no row, because the app has no admin screens.
- **The app sends a cookie and no audience.** Auth calls and api calls carry the stored session cookie as a `cookie` header. The typed `hc<AppType>` client adds it through an async `headers` function. No `x-auth-audience` header, so the api reads the client session.
- **Four scripts.** `build` is `expo export --platform android`, so `pnpm build` and CI prove the bundle. `clean` is `rimraf -g dist .expo "*.tsbuildinfo"`. `dev` is `expo start`. `typecheck` is `tsc --noEmit`. The base `turbo.json` tasks fit. The base `build` task's `env` list carries `EXPO_PUBLIC_*` and `APP_VARIANT`, so a change to either key rebuilds the bundle.
- **The base checks cover the app.** oxlint, Stylelint, Prettier and the root vitest run read `apps/mobile` with no config change. `tsconfig.json` extends `expo/tsconfig.base` and adds `expo/types`, `node` and `@cloudflare/workers-types` for the `AppType` graph. TypeScript stays at the base's 7.0.2, and `expo.install.exclude` lists it.

## Considered Options

- **NativeWind 4.2.7 (`latest`).** Rejected. It needs Tailwind 3, and the base pins Tailwind 4.3.3 in `packages/ui`.
- **A generated token file for `packages/ui` and the app.** Rejected. `brand.css` compiles for native as it is. A split `tokens.css` stays an option if the web-only classes that `globals.css` scans start to cost bundle size; today they add about 0.1 MB.
- **`nodeLinker: hoisted` or a `publicHoistPattern` for React Native.** Rejected. Metro bundles from the isolated layout, and a hoisted layout would change how every other workspace resolves.
- **A global `lightningcss` override.** Rejected. Vite 8.3.1 needs `^1.33.0` and Tailwind 4.3.3 pins 1.32.0.
- **`createClient` from `@repo/auth/client` in the app.** Rejected. It takes no plugin, so it cannot add `expoClient`, and a native app without that plugin stores no cookie.
- **The app imports `better-auth` and `@better-auth/expo` itself.** Rejected by ADR 0020: only `packages/auth` imports Better Auth packages.
- **The app scheme in `CORS_ORIGINS`.** Rejected. `CORS_ORIGINS` lists per-deployment browser origins, and the scheme is app identity that the `mobile` config section holds.
- **`@better-auth/expo` 1.7.30, the latest.** Rejected for now. It needs `better-auth ^1.7.30`, and the auth module pins 1.7.7. The two move together in one update.

## Consequences

- The base template, not `saasaloy add mobile`, carries the root changes: the scoped override in `pnpm-workspace.yaml`, `EXPO_PUBLIC_*` and `APP_VARIANT` in the `build` env of `turbo.json`, and `.expo/`, `apps/mobile/android/` and `apps/mobile/ios/` in `.gitignore` and `.prettierignore`. No patch kind writes `pnpm-workspace.yaml`, `turbo.json` or an ignore file. Each change does nothing in a project without `apps/mobile`: no package matches the override, no workspace reads the keys, and no path matches the ignore entries. The base `.gitignore` already lists the e2e module's `playwright-report/` in the same way. A project made before this change gets the entries by hand, as the `saasaloy-mobile` skill says.
- Phase 7 adds two more base entries for `mobile-eas`, which pins `eas-cli` in `apps/mobile`: `dtrace-provider: false` and `protobufjs: false` under `allowBuilds` in `pnpm-workspace.yaml`. pnpm 12 fails an install on a dependency build script that the list does not name, and eas-cli pulls in both. Neither script is needed: dtrace-provider's native probe is optional to bunyan, and the protobufjs script only prints a version warning. A project without eas-cli installs neither package.
- `modules/auth` gains the `./expo` export entry and the `@better-auth/expo` dependency, which the `mobile` module fills or merges. A `better-auth` bump bumps `@better-auth/expo` with it.
- NativeWind 5 and react-native-css 4 are release candidates. The override goes when react-native-css accepts lightningcss 1.31 or later, and Phase 6's Expo SDK group tracks both packages.
- Expo Go is not a supported client. `expo()` trusts `exp://` only when `NODE_ENV` is `development`, which Workers do not set. A project tests on an EAS `development` build that uses the app scheme.
- The EAS `development` build is not proven yet: it needs the owner's Expo account. The owner runs `pnpm dlx eas-cli@28.2.0 build --profile development --platform android` in `apps/mobile`.

## Amendment 2026-12-23: shadcn-named components and one design contract

The owner asked for one style across the web and mobile apps. The mobile primitives in `apps/mobile/src/components/ui/` are now copies of React Native Reusables' `nativewind` components (`Button`, `Card`, `Input`, `Label`, `Skeleton`, `Text`), owned by the project under the MIT notice beside them. They keep the shadcn names and variants that `packages/ui` uses. The `destructive` button takes the web button's classes, a red tint with red text, in place of Reusables' solid fill. `class-variance-authority`, `clsx` and `tailwind-merge` are pinned to the versions `packages/ui` pins, and `@rn-primitives/label` and `@rn-primitives/slot` are pinned at 1.5.2.

Reusables builds that registry for NativeWind 4 and Tailwind 3, and this app runs NativeWind 5 and Tailwind 4. A spike on 2026-12-23 proved that the copies typecheck, lint and bundle for Android (`expo export --platform android` exit 0). It did not prove how they render, because the box has no emulator. That check joins the phone acceptance in the QA plan.

The module ships `apps/mobile/DESIGN.md`. It records the tokens of `packages/ui/src/styles/brand.css`, which `apps/mobile/global.css` imports, and fingerprints that file, so a token change makes both the web and the mobile contract stale. `scripts/mobile-tokens.test.ts` fails on a colour literal or a palette class in the mobile source.

Considered: writing the primitives by hand to the shadcn API (no new dependency, but a second set of class strings to keep level with the web), and a cross-platform kit such as Tamagui (one component set for both apps, but it replaces the shadcn layer the web apps use).

## References

Plan: [`0137-plan-mobile-app-modules-2026-12-11.md`](../plans/0137-plan-mobile-app-modules-2026-12-11.md). Research: [`0021-research-mobile-toolchain-2026-12-11.md`](../research/0021-research-mobile-toolchain-2026-12-11.md). Prior: [ADR 0016](0016-adr-in-script-cooldown-gate-for-invisible-manifests-2026-07-24.md), [ADR 0020](0020-adr-capability-owns-its-vendor-packages-2026-07-24.md), [ADR 0050](0050-adr-client-and-admin-sessions-are-two-auth-instances-2026-10-23.md). Code: `modules/auth/files/src/client.ts`, `modules/auth/files/src/auth.ts`, `modules/app/files/src/lib/api.ts`.
