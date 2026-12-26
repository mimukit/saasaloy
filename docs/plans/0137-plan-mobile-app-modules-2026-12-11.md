# Plan: Mobile app modules (Expo and React Native)

Grilled: 2026-12-11

## Context

Some Saasaloy projects need a mobile app next to the web app. Today the registry has no module for one: `modules/app` is a web SPA, `modules/notification` is in-app only, and nothing sends a push notification. Each project that needs a phone app starts from zero, and its agent has no skill that says how the app signs in, calls the api, or ships to a store.

The work adds a family of modules that gives a project a native app for its **clients** (the same audience as `apps/app`, ADR 0050). The stack is Expo and React Native, so one codebase builds both platforms. Android is the priority because most target users are on Android; iOS follows on the same code.

Goal: a project adds a mobile app with `saasaloy add`, signs in on the existing api, and ships signed builds to Google Play and then the App Store, with no hand-written glue.

Target: a fresh `.dev` project reaches the Google Play internal track with a signed AAB, and the owner supplies only secrets: no hand edit to any scaffolded file. Phase 7 checks it for Android, and Phase 11 repeats it for TestFlight.

## Design decisions (settled)

| Decision | Resolution |
|----------|-----------|
| Framework | Expo with React Native and Expo Router (file-based routes, like the TanStack Router layout in `apps/app`). The Expo SDK version is the current one at build time, exact-pinned like every other dependency. |
| Audience | Clients only. The app signs in on the client auth instance at `/auth`. Staff keep the web admin app. No admin screens and no `adminAuth` patch in the mobile modules. |
| Platform order | Android first in every phase. iOS gets its own last phase, on the same code, once its Apple account exists. |
| Build and release | EAS Build for both platforms, EAS Submit to Play internal testing and TestFlight, EAS Update for over-the-air JS updates. A GitHub Actions workflow triggers EAS. No Mac is needed. |
| Build trigger | EAS Build and Submit run on a tag only. A push to `main` publishes an EAS Update to the `preview` channel. This keeps the build count inside the free EAS tier. |
| Styling | NativeWind. Agents reuse the web's Tailwind class vocabulary. The NativeWind major must accept Tailwind 4, because the base pins `tailwindcss` 4.3.3; the Phase 3 spike confirms it. |
| Brand tokens | `apps/mobile` imports `packages/ui/src/styles/brand.css` through NativeWind. If the spike shows that it cannot, the base generates one token file that both `packages/ui` and `apps/mobile` read. |
| Auth bridge | Better Auth's Expo plugin. The server `expo()` plugin goes on the client instance through a row in the `auth.plugins` table, and the app scheme goes into `trustedOrigins`. The app stores the session cookie in `expo-secure-store` and sends it as a `Cookie` header on api calls, because a native app has no browser cookie jar (ADR 0004 cookies stay unchanged for the web). |
| Auth client export | The spike decides. If `@repo/auth/client` `createClient` needs the DOM, `auth` adds a `@repo/auth/expo` subpath export. |
| Session expiry | The same rolling Better Auth expiry as the web. An active user stays signed in. |
| Api client | The same typed `hc<AppType>` client from `@repo/api/client` that `apps/app/src/lib/api.ts` uses, with the cookie header in place of `credentials: "include"`. |
| Installed-build compatibility | A minimum-version gate. `MOBILE_MIN_BUILD` is an env value per deployment. `GET /mobile/version` returns `{ minBuild }`, and the app shows an "update required" screen when its native build number is lower. EAS Update uses the `fingerprint` runtime version policy, so a JS update never reaches a build with different native code. |
| App identity | A `mobile` config section (ADR 0052) holds the app name, scheme, `android.package` and `ios.bundleIdentifier`. `app.config.ts` appends `.dev` or `.preview` from `APP_VARIANT`, so the three builds install side by side. The ids are not env values, because two deployments of one project are one app. |
| Env values | `EXPO_PUBLIC_API_URL` and `MOBILE_MIN_BUILD` go through `packages/env`, each with an explicit `envServices` entry, because the `PUBLIC_` prefix rule does not match `EXPO_PUBLIC_`. |
| Env at EAS build time | A `mobile:env:sync` script reads the project's value source and runs `eas env:create --force` for each EAS profile before a build. It syncs `EXPO_PUBLIC_*` keys only, so no secret reaches the app bundle. |
| Expo dependency updates | `pnpm deps:update` gets an Expo SDK group: it takes the `apps/mobile` versions from the SDK's `bundledNativeModules.json`, and it crosses to a new SDK only on opt-in. `pnpm deps:check` fails on a version the SDK does not list. This extends ADR 0016. |
| Push shape | Push takes providers, by the ADR 0033 and ADR 0037 test: a `push` core with `push-expo` and `push-console`, selected by `PUSH_PROVIDER`. The core owns the `push_devices` table and stores the provider name on each row. The app registers its token on each launch, so a provider swap re-fills the table with no migration. |
| Push token ownership | Sign-out deletes the device row. Registration upserts by `token`, so a token moves to the user who signed in last, and the previous user's pushes never reach the next user. |
| Feature module screens | A feature module adds mobile screens through an `onlyWith: mobile` row in a `mobile` table, the same way it adds screens to `app`. This plan ships only the notification screens. |
| `mobile` and `app` | `mobile` does not depend on `app`, so a mobile-only project is possible. `notification` keeps its own `app` dependency. |
| App Links files | `/.well-known/assetlinks.json` lands in Phase 7, served by a prerendered Astro endpoint `apps/web/src/pages/.well-known/assetlinks.json.ts`. It reads the package from the `mobile` config section and the fingerprints from the `mobile-eas` section, so a project sets them in `packages/config/src/project.ts` and never hand-edits a scaffolded file. The #437 build amended this row on 2026-12-11; it first named a static `apps/web/public/` file. `apple-app-site-association` lands in Phase 11. |
| Module names and stage | `mobile`, `mobile-eas`, `push`, `push-expo`, `push-console`. All singular, per the module naming rule. Each starts at stage `mvp`, like `app`. |
| Device for acceptance | The owner's Android phone. This box has no `/dev/kvm` and no Android SDK, so no emulator runs here. An EAS `development` build is installed on the phone after each native change, and JS changes reload over Metro. |
| Dev connectivity | Metro and the api listen on this box's tailnet address, and the phone joins the tailnet. The `development` variant allows cleartext HTTP. `expo start --tunnel` is the fallback. |
| Phone checks | Build phases end on automated checks: the repo's done-gate, vitest, `expo export --platform android`, and a finished EAS build. Two attended phases (5 and 10) run a qakit checklist on the phone. |
| Test approach | Pure logic (session storage, token registration, the version gate, route helpers) gets vitest tests beside the source. `expo export --platform android` proves the bundle builds headless. No React Native component-render tests and no device automation in this plan. |
| Automated device tests | Deferred. Maestro flows on a CI emulator (`mobile-e2e`) move to issue #436. |
| Outward actions for unattended runs | An unattended run may start EAS builds, publish EAS Updates to the `preview` channel, and submit to the Play internal track. It never submits to a production track and never changes a store listing. |
| UI house rules | No DESIGN.md exists. The screens follow the web brand tokens and the `apps/app` screen set (sign-in, sign-up, home, settings). Light and dark follow the device setting. These rules are new and move into a DESIGN.md when one is written. |
| Visual reference | None yet. Phase 1 makes the mockup, and the owner approves it before any build. |
| Mobile mockup | Round 1, 2026-12-11, picked by the unattended afkkit run for #437; the owner's approval is pending in the PR review. Nine boards, each with a light and a dark phone, kept outside the repo in `~/mockups/saasaloy-437/round-1/`: `01-sign-in.png`, `02-sign-in-error-keyboard.png` (error and keyboard states), `03-sign-up.png` (loading button), `04-home.png` (tab bar), `05-home-loading.png` (loading state), `06-settings.png`, `07-notifications.png`, `08-notifications-empty.png` (empty state), `09-update-required.png`. A rejected round goes back through a new round before the screens change. |

## Approach

A **module family, built in phases, Android first**. It reuses:

- `modules/api` and `@repo/api/client` `AppType` for the typed client.
- `modules/auth` and its `auth.plugins` table for the Expo server plugin, and the client instance from ADR 0050.
- `modules/app` as the model for the scaffold shape, the screen set, the nav table and the skill.
- `packages/config` for the app identity (ADR 0052).
- `packages/env` and the value source modules (for example `env-infisical`) for build-time values.
- `modules/queue` for push fan-out and the Expo receipt check, and `modules/notification` `notify()` as the place a push starts.
- `modules/validators` for shared request schemas.
- `modules/ci` and `modules/infra-ci-deploy` as the model for the EAS workflow.
- `scripts/` deps tooling (ADR 0016) for the Expo SDK group.

Rejected alternatives, one line each:

- **Minimal (only `mobile`, EAS documented in the skill):** ships fastest but leaves push and release as hand work in every project, which is the gap this plan exists to close.
- **Lateral (wrap `apps/app` in a WebView or Capacitor shell):** reuses every screen and the cookie session, but the owner chose Expo and React Native, native UX is worse, and Apple guideline 4.2 rejects thin web wrappers.
- **Expo DOM components (`"use dom"`) to reuse `packages/ui` blocks:** kept as a possible later escape hatch for complex web-only screens, not the base, because it ships a web view inside each such screen.
- **Versioned api paths (`/v1`) for old builds:** rejected for the minimum-version gate, because it changes every route in every project.

### Phase 1: Mobile mockup (#437)

Attended: the owner approves the mockup screenshots and the round they settle on.

- Send the mockup to Codex (codex-images): sign-in, sign-up, home with tab bar, settings, a notification list, and the "update required" screen, each in light and dark, at an Android phone size.
- Cover the states the build will hit: an empty list, a loading state, a sign-in error, the keyboard open on a form.
- Record the approval date and round in this plan's Design decisions.

Done when: this plan carries a Design decisions row with the approved mockup paths, the round, and the date.

### Phase 2: Accounts and store credentials (#437)

Attended: the owner creates the vendor accounts and supplies the secrets.

- Create an Expo organization and an `EXPO_TOKEN` for CI.
- Create the Google Play Console app for the test project, a service account JSON for EAS Submit, and an FCM project for Android push.
- Put this box and the owner's Android phone on the same tailnet.
- Record the Apple Developer Program account as a prerequisite of Phase 11 only. Phases 3 to 10 do not wait for it.
- Store each secret through the project's env value source, never in the repo.

Done when: `eas whoami` succeeds with the CI token, the Play service account appears under the Play Console API access page, and the phone reaches a test port on this box's tailnet address.

### Phase 3: Toolchain spike (#437)

Use prototypekit in a `.dev` project, then delete the spike code. It answers these questions and writes the answers to a research doc and an ADR:

- Metro bundles from a pnpm 11 workspace with the base `pnpm-workspace.yaml` settings, or which settings `apps/mobile` needs.
- React and React Native versions resolve with `apps/web` and `apps/app` on React 19.3.0 without two copies of React in one bundle.
- NativeWind runs on Tailwind 4 and reads `brand.css` tokens.
- `oxlint`, Prettier, `tsc` and vitest from the base run over an Expo workspace, and which turbo tasks `apps/mobile` needs (`dev`, `typecheck`, `lint`, `clean` with `rimraf`).
- Better Auth's Expo plugin works with the ADR 0050 audience scope and the `x-auth-audience` default.
- `@repo/auth/client` `createClient` runs in React Native, or needs a `@repo/auth/expo` subpath.
- An EAS `development` build for Android finishes from this box.

Done when: `expo export --platform android` succeeds in the spike project, an EAS `development` build finishes, a research doc under `docs/research/` answers each question with the command and its output, and an ADR records the toolchain shape the `mobile` module uses.

### Phase 4: `mobile` capability (#437)

- Write `modules/mobile/registry-item.json`: `dependsOn` `api`, `auth`, `validators`; a `files` set that scaffolds `apps/mobile` (Expo Router, NativeWind, `app.config.ts` with `APP_VARIANT` suffixes, `metro.config.js`, `package.json` with a `clean` script); a `mobile` config section; `EXPO_PUBLIC_API_URL` and `MOBILE_MIN_BUILD` in `envVars` with explicit `envServices`; an `auth.plugins` row for `expo()`; a `mobile` nav table for feature module screens.
- Write `apps/mobile/src/lib/auth.ts` (Expo client, secure storage, session cache) and `src/lib/api.ts` (typed client with the cookie header).
- Add the `GET /mobile/version` api route and the app's version gate.
- Build the approved Phase 1 screens: sign-in, sign-up, home, settings, sign-out, update required.
- Ship `src/env-preset.ts` so `scripts/env-presets.test.ts` passes, and the `saasaloy-mobile` skill. The skill states the store billing rule for digital goods and the dev connectivity steps.
- Run `pnpm docs:generate` and check the pages `docs/wiki/.wikimap.yaml` maps to the touched paths.

Done when: the repo's done-gate passes; in a `.dev` project, `saasaloy add mobile` succeeds, `expo export --platform android` succeeds in `apps/mobile`, and an EAS `development` build finishes; vitest covers session storage and the version gate comparison.

### Phase 5: Phone acceptance of the `mobile` app (#437)

Attended: the owner runs the checks on their Android phone.

- Write a qakit checklist from the Phase 4 changes.
- Install the Phase 4 `development` build on the phone, and connect it to Metro and the api over the tailnet.
- Run the checklist: sign up, sign in, close and reopen the app still signed in, see data from one typed api route, sign out, and see the "update required" screen when `MOBILE_MIN_BUILD` is above the build number.

Done when: the qakit checklist under `docs/qa/` records each check as passed, with a screenshot from the phone for each screen.

### Phase 6: Expo SDK dependency group (#437)

- Extend `pnpm deps:update` with an Expo SDK group that reads the SDK's `bundledNativeModules.json` for every dependency of `modules/mobile/files/**`.
- Make crossing to a new SDK an opt-in group, like a major.
- Make `pnpm deps:check` fail on an `apps/mobile` version the pinned SDK does not list.
- Record the change as an amendment to ADR 0016.

Done when: the repo's done-gate passes; a test fixture with a React Native version outside the SDK list makes `pnpm deps:check` exit non-zero, and `pnpm deps:update --yes` restores the listed version.

### Phase 7: `mobile-eas` (#437)

- Scaffold `apps/mobile/eas.json` with `development`, `preview` and `production` profiles and one EAS Update channel per profile, with the `fingerprint` runtime version policy.
- Add the `mobile:env:sync` script that pushes `EXPO_PUBLIC_*` keys from the value source to each EAS environment.
- Add a GitHub Actions workflow: on a tag, run `mobile:env:sync`, EAS Build for Android, and EAS Submit to the Play internal track; on a push to `main`, publish an EAS Update to the `preview` channel.
- Serve `/.well-known/assetlinks.json` from the web app, built from the EAS app-signing key fingerprint in config (a prerendered endpoint, see the App Links files row).
- Document the Phase 2 credentials in the module skill.

Done when: the repo's done-gate passes; a tag on a fresh `.dev` project, with only secrets supplied and no hand edit to a scaffolded file, produces a signed AAB that the Play internal track lists (the Android target).

### Phase 8: `push`, `push-console`, `push-expo` (#438)

- `push` core: provider contract, `definePush`, `createPush(env)`, a `PushError` with stable codes, the `push_devices` table (`user_id`, `token` unique, `provider`, `platform`, timestamps), `POST /push/devices` (upsert by token) and `DELETE /push/devices/:id` routes, and a `sendPush(db, { userId, title, body, data })` helper that enqueues one queue job per send.
- `push-console`: logs each send, for development and tests.
- `push-expo`: calls the Expo Push Service, maps its errors onto `PushError`, and owns a scheduled receipt job that deletes tokens Expo reports as `DeviceNotRegistered`. The #438 build amended this on 2026-12-26: the core owns the job, queued 15 minutes after each send, and `push-expo` implements `receipts()` ([ADR 0085](../adr/0085-adr-a-push-device-follows-its-session-and-the-core-checks-receipts-2026-12-26.md)).
- On the app side, when `mobile` is installed: a row in the `mobile` tables that asks for permission, reads the Expo push token, registers it on each launch, and deletes it on sign-out.

Done when: the repo's done-gate passes; vitest covers the core, `push-console`, the token upsert that moves a token to a new user, and the receipt job that deletes a `DeviceNotRegistered` token.

### Phase 9: Notifications on mobile (#438)

- When `push` and `notification` are both installed, `notify()` also calls `sendPush` for users who have not opted out of the category.
- Add a notifications tab to `apps/mobile` from the `notification` module through the `mobile` nav table, on the existing `/notifications` routes.
- A tap on a push opens the matching screen through the Expo Router deep link.

Done when: the repo's done-gate passes; vitest shows that `notify()` enqueues a push for an opted-in user and none for an opted-out user; `expo export --platform android` succeeds with the notifications tab.

### Phase 10: Phone acceptance of push and release (#438)

Attended: the owner runs the checks on their Android phone.

- Write a qakit checklist from the Phase 6 to 9 changes.
- Install the Phase 7 build from the Play internal track.
- Run the checklist: a `notify()` call shows a push, a tap opens the notification in the app, the item shows as read in both the app and `apps/app`, a push to `main` changes text in the installed `preview` build through EAS Update with no new install, and a sign-out stops pushes to that phone.

Done when: the qakit checklist under `docs/qa/` records each check as passed, with a screenshot from the phone for each check.

### Phase 11: iOS (#439)

Attended: the Apple Developer Program account exists and its credentials are in the value source.

- Add the iOS profiles to `eas.json`, EAS Submit to TestFlight, and an APNs key in EAS credentials for `push-expo`.
- Add `apps/web/public/.well-known/apple-app-site-association`.
- Run the Phase 5 and Phase 10 checklists on one TestFlight build.

Done when: the repo's done-gate passes; a tag on a fresh `.dev` project, with only secrets supplied and no hand edit to a scaffolded file, produces a build that TestFlight lists (the iOS target); the Phase 5 and Phase 10 checklists pass on that build.

## Open questions

None. The 2026-12-11 grill settled every decision.

## Non-goals

- Admin or staff screens in the mobile app, and any `adminAuth` change.
- Web or desktop targets from the Expo app (Expo web, React Native Windows or macOS).
- A WebView or Capacitor wrapper around `apps/app`.
- Social sign-in and passkeys on mobile.
- Offline-first data sync and a local database on the device.
- Mobile screens for feature modules beyond auth, home, settings and notifications. Each gets its own plan.
- In-app payments for digital goods. A later plan adds a store billing provider (for example RevenueCat). `payment-bkash` and `payment-sslcommerz` stay for physical goods and services.
- Crash reporting. A later `error-tracking` capability with providers covers the web and mobile together.
- Automated device tests (`mobile-e2e`, Maestro on a CI emulator). Issue #436 tracks it.
- Store listing copy, screenshots, production track releases and release management in the store consoles.
