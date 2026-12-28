# Plan: Show the web app in a WebView inside the mobile app

Grilled: 2026-12-28

Issue: [#496](https://github.com/mimukit/saasaloy/issues/496)

## Context

The `mobile` module scaffolds a native Expo app with its own session and its own screens. Some projects already have responsive screens in `apps/app` and need native code for only a few things, such as a hardware module, the native location, or push. Today such a project rebuilds every screen in React Native, or writes its own WebView, bridge and sign-in glue.

Two facts make a plain WebView insufficient. The native session lives in `expo-secure-store` (`modules/mobile/files/src/lib/auth.ts`) and the web session lives in the WebView's cookie jar, so a person signs in twice. The native sign-in has email and password only, so a project with `auth-phone` has no native sign-in for its phone users.

Goal: a hybrid project ships its `apps/app` screens and its few native features as one app, with one sign-in.

Target: in a `.dev` project with `auth-phone`, the owner's Android phone signs in once with a code on the web screen, calls a native handler from the page, and opens the page a tapped push names. Phase 4 checks it.

## Change to plan 0137

[Plan 0137](0137-plan-mobile-app-modules-2026-12-11.md) lists "A WebView or Capacitor wrapper around `apps/app`" as a non-goal and rejects it as the base of `mobile`. On 2026-12-28 the owner changed that non-goal for one opt-in module. The native screens stay the default of `mobile`, and a project that does not add `mobile-webview` gets no WebView code. Every other decision of plan 0137 stays. The first native build of `mobile` is still unproven: `docs/qa/0151-qa-mobile-app-modules-2026-12-11.md` records no EAS build and no phone run.

## Design decisions (settled)

| Decision | Resolution |
|----------|-----------|
| Module shape | One new feature module, `mobile-webview`, that depends on `mobile`, `app` and `validators`. `mobile` gains only the seam the module needs, a `mobile.sessionOwners` table. Reason: `mobile` must not depend on `app` (plan 0137), and modules extend it through tables, never through edits. |
| Library | `react-native-webview` 14.0.1, the version the Expo 58 list names, exact-pinned and patched into `apps/mobile/package.json`. |
| Page address | `EXPO_PUBLIC_APP_URL`, declared in `envVars` with `envServices: ["mobile"]` and an env preset. It differs per deployment, so it is `env` and not `config` (ADR 0052). `mobile:env:sync` already sends every `EXPO_PUBLIC_*` key to EAS. |
| Origin check | The app compares `new URL(url).origin` with the one allowed origin, exactly. It does not use the library's `originWhitelist` for this, because `src/WebViewShared.tsx` turns each entry into a regular expression with no end anchor, so `https://app.x.com` also admits `https://app.x.com.evil.example`. |
| Bridge trust | A message counts only when its origin is the allowed one and it carries the token of the current WebView. The build amended this on 2026-12-28 from a token for each page load: Android raises the same load event for a `pushState` navigation, so a single-page app would lose its token on every link (ADR 0087). The page asks for the token with a `hello` message. The app answers with `injectJavaScript`, which runs in the main frame only, and the injected script checks `location.origin` before it hands the token over. See "What the library reports" below. |
| Direction of the bridge | The page sends requests, and the app answers each by id. The app also sends events with no answer, such as a tapped push. The app never evaluates text from a message. |
| Message schemas | Zod schemas in `packages/validators/src/mobile-webview.ts`, which both apps import. A call is declared once with its name, input schema and output schema, and both ends take their types from it. `apps/app` gets `@repo/validators` as a dependency through a patch. |
| Old app, new page | The page deploys at once and an installed app does not. The `hello` answer lists the handler names the installed app has, and the page helper exposes `has(name)`. An unknown request gets an `unknown_handler` answer, never silence. |
| Handler table | `mobileWebview.handlers`, a table of calls, for modules. A project's own handlers go in a `seed` file (ADR 0060), which the CLI writes once and never overwrites, so no scaffolded file is edited. |
| Links outside the origin | They open in the system browser. Only `https:`, `http:`, `mailto:`, `tel:` and `sms:` leave the app; any other scheme is refused. A `navigationOrigins` list in the config section, empty by default, names origins that may load inside the WebView, such as a hosted payment page that returns to `apps/app`. A page on that list gets no bridge. |
| Late navigation answer | On Android the library allows a load when JavaScript does not answer in time (`RNCWebViewClient.java`, `shouldOverrideUrlLoading`). The app therefore checks the origin again on each navigation event, and goes back to `apps/app` when it is not allowed. |
| Web session, how it plugs in | `mobile.sessionOwners` takes one provider that feeds the same `useSession()` context. The web owner's provider starts at `loading` and follows the page's `session` messages. With an owner present, the root layout's guards close `(tabs)`, `sign-in` and `sign-up`, and the `web` screen is the first screen. |
| Session owner by default | Settled by the owner on 2026-12-28. `mobile-webview` has a `session` value in its config section, `"web"` by default. `"native"` keeps the native sign-in and tabs, and the WebView is then a screen beside them. This changes the issue, which made the web session an option to turn on. `mobile` without the module does not change. |
| PR #493 | Settled by the owner on 2026-12-28. It merges with no change for this plan, and Phase 3 changes push later. `POST /push/devices` accepts the web cookie, `DELETE /push/devices/:id` needs no session, and the tap path is one more field in the push data, so no table and no route changes. |
| Sign-out with no network | Settled by the owner on 2026-12-28. The rule of `apps/app` stays: the sign-out fails with a message, the person stays signed in, and the phone stays registered. The release runs only after a sign-out that succeeded. This corrects the issue, which asks for a release with no network. A release whose own delete call fails stays on the registrar's retry list. The build added one case on 2026-12-28: the release also runs when the app starts and the page reports that nobody is signed in, because the app can close right after a sign-out, or the session can end elsewhere. A request that failed reports nothing, so a network error never releases the phone. |
| Location | Settled by the owner on 2026-12-28. The module ships no location handler and no location permission. Its skill has a complete example for the project's seed file, with `expo-location` and the mock-location flag. |
| First phone build | Settled by the owner on 2026-12-28. One `development` build goes on the owner's phone after Phase 1, and it tests the base of `mobile` and the WebView together. The Expo account and the Firebase project do not exist yet, so the check waits for the Expo account, and Phase 2 does not wait for the check. Corrected on 2026-12-28: the box builds the APK itself with the Android SDK, so only the push checks need the Expo account. The push checks of Phase 4 also need the Firebase project. |
| What the page reports | The user id, or `null`. No cookie, token, name or contact detail crosses the bridge. A native screen that needs the api hands its result to the page, and the page makes the call with its own cookie. |
| Session persistence | The WebView's own cookie jar keeps the session. The library flushes it to disk after a page load (`RNCWebViewClient.java:54`), and a sign-in inside a single-page app is no page load. The app must not lose a sign-in when the person closes it at once: the build finds how, and Phase 4 checks it. |
| Native phone sign-in | Not built. The web sign-in covers `auth-phone`. |
| Dev over plain http | The page loads at `http://<tailnet-ip>:3002`. A development build is a debug build, which allows cleartext. `DEV_HOST` already puts that origin into `CORS_ORIGINS`. The page is then not a secure context, so `navigator.geolocation` and `getUserMedia` do not work there; a file input does, and so does the bridge. The skill documents `tailscale serve` for a check that needs https, on both the app and the api. |
| Google Play rules | Allowed. The spam policy bars an app whose primary purpose is "to provide a webview of a website without permission from the website owner or administrator", and here the project owns the site. The separate rule against "limited functionality and content" still applies. The skill quotes both, and repeats that digital goods need store billing inside a WebView too. Read on 2026-12-28 in the Play Console help, answers 9899034 and 9898783. |
| Apple rules | Guideline 4.2 asks for more than "a repackaged website". The skill says that a project needs real native features before an App Store submission. The iOS check stays in #439. |
| Camera and files | The library's file input opens the photo picker and the camera app with no `CAMERA` permission. When another module puts `CAMERA` in the manifest, Android refuses the camera until the permission is granted, so the page asks for it first with the built-in `camera.request` call. The build amended this on 2026-12-28: the app itself cannot see that a file input is about to open. |
| Test approach | vitest beside the source for pure logic: the origin check, the schemas, the token, unknown messages, the session messages and the push path. `expo export --platform android` proves the bundle. No component-render tests and no device automation, as in plan 0137. |
| UI house rules | `apps/mobile/DESIGN.md`: brand tokens through semantic classes, the `ui` primitives, light and dark from the device. |
| Mockup approved | Round 1, option A, approved by the owner on 2026-12-28. [Image](https://gist.githubusercontent.com/mimukit/60e583e0d41a1156c2a59e4b5a6a4b2a/raw/0144-r1-option-a-webview-loading-offline-light-dark-1672.png), file prefix `0144-r1` in the [mockup gist](https://gist.github.com/60e583e0d41a1156c2a59e4b5a6a4b2a), posted in [this comment](https://github.com/mimukit/saasaloy/issues/496#issuecomment-8148855008). Loading shows `config.app.name` over a spinner. "No internet" copies `update-required.tsx`: the Feather `wifi-off` icon, "Check your connection and try again.", and a "Try again" button. Where the image and `update-required.tsx` differ in spacing, the component is right. |

### What the library reports about a message

I read `react-native-webview` 14.0.1 on 2026-12-28. The issue asks the app to ignore a message from a frame that is not the main one, and the library gives no direct way to do so.

- **Android, normal path.** `RNCWebView.java:255` receives `sourceOrigin` and `isMainFrame`, passes the origin on as `url`, and drops `isMainFrame`. The listener is registered for every origin (`Set.of("*")`), so every iframe can send.
- **Android, old WebView.** Without `WEB_MESSAGE_LISTENER` the library falls back to `addJavascriptInterface` and reports the top page's URL for every frame. An iframe from another site then looks like the allowed origin.
- **iOS.** `RNCWebViewImpl.m:802` reports the URL of the sending frame, with no main-frame flag.

The token closes both gaps, because only the main frame ever receives it. One case stays: an iframe on the same origin can read the token from its parent page. It is the project's own code and already has the page's full rights, so this adds no new access.

## Approach

It reuses:

- `mobile.nav`, `mobile.expoConfig` and the generated-table pattern of `modules/mobile`.
- `app.shellExtensions` in `apps/app` for the page's half, so `app-shell.tsx` needs no edit.
- `toInternalPath` from `@repo/ui/lib/shell/destination` for a path that arrives from outside.
- `createPushRegistrar` and the session-free `DELETE /push/devices/:id` of PR #493.
- `useSession()` as the one session contract, so an extension reads the web session with no change.

Rejected alternatives:

- **An option inside `mobile`:** makes `mobile` depend on `app` and puts the WebView library in every native app.
- **Hand the native cookie to the WebView:** two copies of one session, a cookie that crosses the bridge, and still no phone sign-in.
- **Expo DOM components:** they render bundled components, not the deployed `apps/app`.

### Phase 1: `mobile-webview` module (built 2026-12-28)

- Write the descriptor, the config section, the env preset and the skill.
- Build the `web` screen: safe area, loading, dark mode, the Android back button (back in the page history first, then leave the app), and a reload after the WebView process dies.
- Build the "no internet" screen with a retry.
- Build the navigation rules, the bridge core, the handler table, the seed file and the page helper for `apps/app` (`isInApp()`, `has()`, `call()`).
- Record the bridge trust rule in an ADR, and link it from plan 0137's non-goal once PR #493 has merged, because that PR edits plan 0137 too.

Done when: the repo's done-gate passes; in a `.dev` project `saasaloy add mobile-webview` and `expo export --platform android` succeed; vitest covers a lookalike origin, a message with no token, a wrong token, each schema and an unknown message; a handler added in the seed file is callable from the page with no edit to a scaffolded file.

**Phone check after Phase 1.** Attended: the owner installs a `development` build, which the box makes with Gradle. The app starts, the web page loads, and the bridge answers a call. A fault found here is fixed before Phase 4. Phase 2 can start without it.

### Phase 2: The web session as the session of the app (built 2026-12-28)

- Add `mobile.sessionOwners` to `mobile`, with the root layout guards.
- Add the web session provider, and the `apps/app` shell extension that reports the user id on load, on sign-in and on sign-out.
- Report from the auth screens too: they render outside `AppShell`, so a shell extension alone never reports "nobody is signed in".
- Keep the version gate outside the session provider, where it is today.
- Document how a project adds a native screen beside the WebView.

Done when: the repo's done-gate passes; vitest covers the session messages, sign-out included; with a session owner the native tabs and sign-in screens cannot be opened, and with `session: "native"` they work as before; without `mobile-webview`, the scaffolded `mobile` app behaves as in v0.17.0.

### Phase 3: Push in web session mode (built 2026-12-28)

Blocked by #438.

- The page asks the app for the device id, platform and token through the bridge, and calls `POST /push/devices` with its own cookie. The app saves the id before it answers, as the registrar does today.
- On the page's sign-out message the app clears its push user, empties the tray, and deletes the device row through the session-free route, with the registrar's retry.
- `notification` adds the row's `href` to the push data beside `url`. The native mode keeps `url`.
- A tap sends the path and the notification id to the page once the page reports the recipient as signed in. The page checks the path with `toInternalPath`, opens it, and marks the notification read.

Done when: the repo's done-gate passes; vitest covers registration, release, a tap on a safe path, a refused URL, and a push whose recipient is not signed in; in native mode the push tests of #438 pass unchanged.

### Phase 4: Phone acceptance

Attended: the owner runs the checks on their Android phone.

- The owner creates the Firebase project before the push check.
- Write a qakit checklist, and install a `development` build.

Done when: the checklist under `docs/qa/` records each check as passed: sign in, close at once and reopen still signed in, back button, file upload and camera, no internet, an external link, dark mode, the keyboard over a form, sign out, and a push tap.

## Open questions

None. The 2026-12-28 grill settled every decision.

## Non-goals

- A change to the default of `mobile`: its native screens and native session stay.
- A cookie or token hand-over between the WebView and the native side, in either direction.
- A native phone-number sign-in screen.
- `apps/admin` or `apps/web` in the WebView.
- Offline use of the web screens.
- A `location` bridge handler in the module.
- iOS acceptance, which stays in #439.
