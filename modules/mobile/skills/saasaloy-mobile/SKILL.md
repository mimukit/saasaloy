---
name: saasaloy-mobile
description: Runbook for the mobile capability — the Expo and React Native app at apps/mobile for signed-in users on Android and iOS. Use when adding a screen or a tab to the mobile app (the mobile.nav table), signing in from the app (the @repo/auth/expo client, the secure-store session cookie, the expo() server plugin and the app scheme in trustedOrigins), calling the api from the app with the typed hc client and the Cookie header, changing the app's name, scheme or store ids (the mobile config section, app.config.ts and APP_VARIANT), raising the minimum build (MOBILE_MIN_BUILD, GET /mobile/version and the update-required screen), running the app on a phone over the tailnet, styling with NativeWind and the brand tokens, selling digital goods in the app (store billing), or removing the module.
---

# mobile — the Expo app

`mobile` is a **capability module** (`saasaloy:capability`). It depends on `api`, `auth` and `validators`, which `add` resolves and installs first. It does not depend on `app`, so a project can ship a phone app with no web app.

It scaffolds `apps/mobile`: an Expo Router app for the same people `apps/app` serves (the client audience, ADR 0050). One codebase builds Android and iOS. A person signs in or signs up on the api's `/auth`, lands on a Home tab and a Settings tab, and signs out from Settings. Styling is NativeWind on Tailwind 4, and `global.css` imports `packages/ui/src/styles/brand.css`, so the app wears the web's tokens in light and dark.

The toolchain is recorded in ADR 0081: Expo SDK 58, React Native 0.88, NativeWind 5 (a release candidate) with react-native-css, and Better Auth's Expo plugin.

## What it installs

| File | Lands at |
| --- | --- |
| The Expo app (`package.json`, `app.config.ts`, `metro.config.mjs`, `postcss.config.mjs`, `global.css`, `tsconfig.json`, `tsconfig.node.json`) | `apps/mobile/` |
| Routes: `_layout.tsx`, `sign-in.tsx`, `sign-up.tsx`, `(tabs)/_layout.tsx`, `(tabs)/index.tsx`, `(tabs)/settings.tsx` | `apps/mobile/src/app/` |
| The auth client, the session, the api client, the version gate | `apps/mobile/src/lib/` |
| The shadcn-named primitives (`Button`, `Card`, `Input`, `Label`, `Skeleton`, `Text`) | `apps/mobile/src/components/ui/` |
| Fields, card rows, the error banner, the update-required screen | `apps/mobile/src/components/` |
| The design contract | `apps/mobile/DESIGN.md` |
| The tab list and the `mobile.nav` table | `apps/mobile/src/navigation/nav.ts`, `nav.generated.ts` |
| The `mobile` config section | `packages/config/src/sections/mobile.ts` |
| `GET /mobile/version` | `apps/api/src/routes/mobile.ts` |
| The env presets for `MOBILE_MIN_BUILD` (api) and `EXPO_PUBLIC_API_URL` (app), one file written twice | `apps/api/src/env/mobile.ts`, `apps/mobile/src/env-preset.ts` |
| Tests for the session storage, the version gate, the variant and the initials, when testing is on | `apps/mobile/src/lib/*.test.ts` |
| The response shape of `/mobile/version` | `packages/validators/src/mobile.ts` |
| The Expo server plugin, as an `auth.plugins` row | `packages/auth/src/plugins/mobile.ts` |
| The Expo client, `@repo/auth/expo` | `packages/auth/src/expo.ts` |

It also adds `@better-auth/expo` to `packages/auth/package.json` (the auth package owns every Better Auth package, ADR 0020), a `mobile` row to the `env.services` table, and the rows for the route, the preset and the config section.

## Sign-in

`src/lib/auth.ts` builds the client with `createExpoClient` from `@repo/auth/expo`. It signs in on the client instance at `/auth`, the same accounts as `apps/app`.

A phone has no browser cookie jar. The Expo client stores the session cookie in `expo-secure-store` (the Android Keystore and the iOS Keychain), under keys that start with the app scheme, and sends it as a `Cookie` header on every auth call. It also sends `expo-origin: <scheme>://`.

On the api, `packages/auth/src/plugins/mobile.ts` adds Better Auth's `expo()` plugin to the client instance. `expo()` copies `expo-origin` into `origin`, and the plugin's `init()` adds `<scheme>://` to `trustedOrigins`, so the origin check passes. Without that origin every sign-in answers 403 `Invalid origin`.

The session is the same rolling Better Auth session as the web. `src/lib/session.tsx` holds it in a React context. The root layout shows the tabs while `status` is `signed-in` and the sign-in and sign-up screens while it is `anonymous`, with `Stack.Protected`. A screen calls `refresh()` after a sign-in and `signOut()` to leave. `signOut()` first runs the `beforeSignOut` of each [session extension](#session-extensions). `signOut()` clears the cookie on the device even when the api cannot be reached.

Two limits:

- The client keeps only cookies whose name starts with the `cookiePrefix` that `src/lib/auth.ts` passes, `client` (after `__Secure-`). In a linked worktree `pnpm dev:ports` sets `AUTH_COOKIE_PREFIX`, the cookie becomes `<prefix>-client.session_token`, and the app drops it. Point the phone at the api of the main checkout. To test against a worktree's api, pass `<prefix>-client` as `cookiePrefix` for that run, with the prefix from the worktree's `.devports.json`.
- Expo Go is not supported. It opens on `exp://`, which a Worker never trusts. Use a development build.

## Call the api

`src/lib/api.ts` exports `api`, the same typed `hc<AppType>` client `apps/app` uses. It reads the cookie with `auth.getCookie()` on each call and sends it as a `Cookie` header. It does not set `credentials: "include"`, because a native fetch has no cookie jar.

```ts
import { api } from "@mobile/lib/api";

const response = await api.health.$get();
if (response.ok) {
  const body = await response.json(); // typed from the route
}
```

A route a feature module adds to `api.routes` appears on `api` with no change here. The api's CORS list does not apply: a native request has no `Origin` header to check.

## Add a screen

A screen is a file under `apps/mobile/src/app/`. Expo Router maps the path to the route: `src/app/orders.tsx` is `/orders`, and `src/app/(tabs)/orders.tsx` is a screen inside the tab bar. Import from `@mobile/*` for files under `src/`.

To give a screen a tab, add a row to the tab list:

- A project's own tab: add `{ name, title, icon }` to `TABS` in `src/navigation/nav.ts`, after the `...mobileNav` spread and before Settings.
- A module's tab: add a `mobile.nav` row to the module's `entries`, and drop the screen at `@mobile/app/(tabs)/<name>.tsx` with `"when": { "installed": ["mobile"] }`, so a project without the app gets neither.

```jsonc
"files": [
  { "path": "files/mobile/orders.tsx", "target": "@mobile/app/(tabs)/orders.tsx",
    "when": { "installed": ["mobile"] } }
],
"entries": [
  { "table": "mobile.nav",
    "entry": { "name": "orders", "title": "Orders", "icon": "package" },
    "when": { "installed": ["mobile"] } }
]
```

`name` is the screen file's name under `(tabs)/`. `icon` is a Feather glyph name from `@expo/vector-icons` (the set lucide forked from); a name Feather does not have fails `pnpm typecheck`. Never edit `nav.generated.ts`: the CLI writes it on every run.

Read `apps/mobile/DESIGN.md` before you write mobile UI. The mobile app uses the web app's tokens from `packages/ui/src/styles/brand.css`, and its primitives in `src/components/ui/` carry the shadcn names and variants: `Button`, `Card` with its parts, `Input`, `Label`, `Skeleton` and `Text`. They are copied from React Native Reusables and owned by the project, with the license in `src/components/ui/NOTICE.md`. A new primitive is copied from Reusables into the same folder under its shadcn name. Never import a component from `@repo/ui`, because those components render HTML.

Build a screen from `Screen` (safe area and scroll), the `ui` primitives, and the app's own parts in `src/components/`: `TextField` (a `Label` over an `Input`), `CardRow`, `ErrorBanner`, and `Icon` for a glyph that takes a text colour class. Put a button's label inside it as a `Text`, so the label takes the variant's colour. A button that waits on a request is `disabled`, sets `aria-busy` and shows an `ActivityIndicator`. Paint with the brand's semantic classes (`bg-background`, `text-foreground`, `text-muted-foreground`, `border-border`, `bg-primary`, `text-destructive`), never a palette step or a colour literal, so dark mode follows the device.

## Session extensions

A module that needs to run beside the screens, not on one, adds a `mobile.sessionExtensions` row. It names a function that answers with a `SessionExtension` from `src/lib/session-extensions.ts`:

| Field | Use |
| --- | --- |
| `id` | The module's name. |
| `Component` | Mounted by the root layout in every session state, inside `SessionProvider`. It draws nothing and reads `useSession()`. |
| `beforeSignOut` | Runs while the session still exists, before the sign-out. The sign-out waits for it, so it must answer within a few seconds with no network. A failure never stops the sign-out. |

The CLI writes the rows into `src/lib/session-extensions.generated.ts`. Add one of your own to `SESSION_EXTENSIONS` in `src/lib/session-extensions.ts`, after the spread. `push` uses it to register the phone and to forget it at sign-out.

## Who owns the session

The app signs people in on its own screens. A module can take that over with one `mobile.sessionOwners` row, which names a function that answers with a `SessionOwner` from `src/lib/session-owner.ts`, or `null` to leave the session with the app. The root layout then mounts the owner's provider in place of `SessionProvider`, opens on the owner's screen, and closes the tabs, the sign-in and the sign-up screens. A tapped push goes to the owner's `openLink`, with the path, the notification and the recipient. Two owners stop the app at start. `mobile-webview` uses it when the web page holds the session.

A screen reads `useSession()` in both cases. Read `userId` for who is signed in: `session` is `null` while another module owns the session.

A screen file directly under `src/app/` is open to everyone, signed in or not. To close it, put it in one of the `Stack.Protected` groups of `src/app/_layout.tsx`, or read `status` in the screen.

## App identity

`packages/config/src/sections/mobile.ts` holds the identity, the same in every deployment of the project:

| Key | Use |
| --- | --- |
| `name` | The name under the launcher icon. |
| `slug` | The Expo project slug. |
| `scheme` | The URL scheme, such as `myapp://`. The api trusts `<scheme>://`. |
| `androidPackage` | The Google Play application id. |
| `iosBundleIdentifier` | The App Store bundle identifier. |

Override any of them in `packages/config/src/project.ts`. The scaffold writes `com.example.<project>`, which both stores refuse: set the real ids before the first store upload, because neither store lets an app change them afterwards.

`app.config.ts` reads the section and `APP_VARIANT`. `development` adds `.dev` to both ids and ` (Dev)` to the name, `preview` adds `.preview`, and unset is production. So the three builds install side by side on one phone. The scheme stays the same in every variant. Any other `APP_VARIANT` value fails the config with a message.

A module adds to the Expo config with a `mobile.expoConfig` row: a function that takes the config and answers with a new one. The CLI writes the rows into `apps/mobile/expo-config.generated.ts`, and `app.config.ts` applies them in order after its own values. `mobile-eas` adds the runtime version and the update URL this way, so no module edits `app.config.ts`.

## The version gate

The api answers `GET /mobile/version` with `{ minBuild }`, from `MOBILE_MIN_BUILD`. On launch, `VersionGate` asks once, compares the answer with the installed build number (`expo-application` `nativeBuildVersion`), and shows the update-required screen when the build is lower. On Android its button opens the Play Store listing.

The gate fails open. No answer from the api, or no build number (a development client), lets the app run.

Raise `MOBILE_MIN_BUILD` when a store release changes something old builds cannot handle, such as a removed route. An over-the-air update cannot lift a build past the gate, because the build number lives in the installed binary. Set the value at the value source and deploy the api; no app release is needed.

## Settings

| Key | Service | What it is |
| --- | --- | --- |
| `EXPO_PUBLIC_API_URL` | `mobile` | The api origin the app calls. Expo inlines it into the bundle at build time, so it is public. `saasaloy add` pre-fills `http://localhost:4000`; a phone needs the tailnet address. |
| `MOBILE_MIN_BUILD` | `api` | The lowest build the api serves. Blank or 0 lets every build through. |

`pnpm env:setup` writes `apps/mobile/.env`, which Expo reads when it starts or bundles. Restart `expo start` after a change: the value is baked into the bundle.

## Run it on a phone

This needs a development build of the app on the phone (a build with `APP_VARIANT=development` and `expo-dev-client`). A development build is a debug build, and an Android debug build allows cleartext HTTP, so the phone can reach the api over plain `http://` in dev. Preview and production builds are release builds and need `https://`.

1. Put this machine and the phone on the same tailnet. Find this machine's tailnet address with `tailscale ip -4`.
2. Run the api so it listens on that address: `pnpm dev` (the api dev server binds to all interfaces).
3. Set `EXPO_PUBLIC_API_URL=http://<tailnet-ip>:4000` at the value source, then run `pnpm env:setup`.
4. Start Metro on the tailnet address: `cd apps/mobile && REACT_NATIVE_PACKAGER_HOSTNAME=<tailnet-ip> pnpm dev`.
5. Open the development build on the phone and enter `http://<tailnet-ip>:8081`, or scan the QR code Metro prints.

If the phone cannot join the tailnet, run `pnpm exec expo start --tunnel` in `apps/mobile` instead. The tunnel carries Metro only: the api still needs an address the phone can reach.

`pnpm --filter @repo/mobile build` runs `expo export --platform android`, which proves the bundle builds with no device.

## Store billing for digital goods

Google Play and the App Store require their own in-app billing for digital goods and subscriptions sold inside the app: a plan, credits, a feature unlock. An app that takes that money through another processor is rejected or removed. The `payment-bkash`, `payment-sslcommerz` and other payment modules are for physical goods and services only (a delivery, a booking, a service in person). Do not open their checkout for a digital good from the app. A store billing provider is a later module; until then, sell digital goods on the web only.

## Root files the base template carries

The module writes no root file. The base template already holds what the app needs at the root, and each entry does nothing without `apps/mobile`:

- `pnpm-workspace.yaml`: the `"@expo/metro-config>lightningcss": "1.30.1"` override.
- `turbo.json`: `EXPO_PUBLIC_*` and `APP_VARIANT` in the `build` task's `env`, so a change to either rebuilds the bundle.
- `.gitignore` and `.prettierignore`: `.expo/`, `apps/mobile/android/` and `apps/mobile/ios/`.

A project made with an older CLI may lack them. Copy the entries from a new project, then run `pnpm install`.

## What `remove` leaves behind

`saasaloy remove mobile` deletes `apps/mobile`, the route, the preset, the config section, the auth plugin and the `@repo/auth/expo` client, and takes their table rows out of the generated files. It leaves:

- `@better-auth/expo` in `packages/auth/package.json`. Remove it by hand and run `pnpm install`.
- Any override you wrote for the `mobile` section in `packages/config/src/project.ts`. Remove it, or `pnpm typecheck` fails.
- `EXPO_PUBLIC_API_URL` and `MOBILE_MIN_BUILD` in `packages/env/.env.example` and at the value source.
- The `lightningcss` override in `pnpm-workspace.yaml`, which the base template ships and which does nothing without Expo.

## Failure modes

- **Every sign-in answers 403 `Invalid origin`.** The api runs without the mobile plugin, or the app's scheme differs from `config.mobile.scheme`. Check that `packages/auth/src/plugins.generated.ts` lists `mobileAuth()`, and redeploy the api.
- **Sign-in succeeds and the next screen is signed out.** The api's cookie prefix differs from the `cookiePrefix` in `src/lib/auth.ts`: a linked worktree with `AUTH_COOKIE_PREFIX` set. Use the main checkout's api.
- **`failed to deserialize; expected an object-like struct named Specifier`.** lightningcss above 1.30.1 reached react-native-css. Check that `pnpm-workspace.yaml` has the `"@expo/metro-config>lightningcss": "1.30.1"` override, then run `pnpm install`.
- **The Android build stops in `expo-modules-core` with `Define WORKLETS_STABLE_API_TARGET`, or in `assertWorkletsVersionTask`.** `react-native-worklets` or `react-native-reanimated` is newer than the Expo SDK supports. No file of the app imports them or `react-native-gesture-handler`, but Expo and NativeWind take them as peers, and pnpm installs the newest one when `apps/mobile/package.json` names none. Keep all three there at the versions of the SDK, which `pnpm exec expo install --check` prints.
- **The app throws `EXPO_PUBLIC_API_URL ... missing` on launch.** `apps/mobile/.env` has no value. Set it, run `pnpm env:setup`, and restart Metro with `--clear`.
- **A swipe does not scroll a WebView or another native view.** A `View` above it has a container class, such as `group`, `@container` or `dark`. react-native-css turns that `View` into a button, which takes the swipe. Put the class on a component that passes on only `style` and `children`, as `Root` in `src/app/_layout.tsx` does.
- **The keyboard covers a field on Android.** Use `<KeyboardAvoidingView behavior="padding">` on both platforms. With `flex-1`, `behavior="height"` does nothing.
- **The phone shows a network error.** It cannot reach the api: check the tailnet address in `EXPO_PUBLIC_API_URL`, and that a release build uses `https://`.
- **A file that runs in plain Node belongs to `tsconfig.node.json`.** `app.config.ts` and `scripts/` compile there, without React Native's and Expo's globals, and `pnpm typecheck` runs both programs. Never import a Node-only source, such as `@repo/env/sources`, from `src/`.
- **`expo start` rewrites `tsconfig.json`.** Run `pnpm format` once and commit the result.

## Next

Before the first store upload, set `androidPackage` and `iosBundleIdentifier` in `packages/config/src/project.ts`. The stores refuse `com.example` ids and never let an app change its id later.

Send push notifications to the app with `saasaloy add push`, then read `saasaloy-push`. Ship builds to the stores with `saasaloy add mobile-eas`, then read `saasaloy-mobile-eas`. For the web app beside it, read `saasaloy-app`; for a new api route the app calls, read `saasaloy-api`.
