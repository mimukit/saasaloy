# QA Plan: The web app inside the mobile app (`mobile-webview`)

_Generated 2026-12-28 · against `badaec51` (clean) · covers issue #496, Phases 1 to 3 of plan 0144, and holds the Phase 4 checklist_

## Summary
- The mobile app shows `apps/app` in a WebView, with one sign-in on the page, a typed bridge to native code, and push.
- Working means: on the owner's Android phone a person signs in once, stays signed in, opens a tapped push on its own page, and signs out cleanly.

## Environment
True for the whole plan. Do this once, before Scenario 1.

- Branch under test: `issue-496-show-the-web-app-in-a-webview-with-a-typed-bridge` at `badaec51` or later. It sits on the branch of PR #493.
- The Android SDK and JDK 17, which the devaloy box has. Scenario 1 needs no Expo account.
- For Scenario 2 only: a Firebase project with its `google-services.json`, and an Expo account, because the app takes its push token from Expo. Neither exists yet.
- The phone and this machine on one tailnet.
- Screenshots: local to this run at `badaec51` and not committed. A browser rendered them. They do not prove the look on a phone.

Build the CLI and make a project:

```sh
pnpm --filter saasaloy build && node packages/cli/dist/index.js init .dev/phone-496 --no-install --testing=tests-after && cp scripts/saasaloy-shim.sh .dev/phone-496/saasaloy && chmod +x .dev/phone-496/saasaloy
```

Add the modules:

```sh
cd .dev/phone-496 && ./saasaloy add api auth app --with database-postgres --yes && ./saasaloy add kv-memory sms-console auth-phone --yes && ./saasaloy add queue-memory push push-expo notification --yes && ./saasaloy add mobile mobile-eas mobile-webview --yes && pnpm install
```

Set the values. Follow "Run it on a phone" in `.agents/skills/saasaloy-mobile-webview/SKILL.md`, then write each `.env`:

```sh
cd .dev/phone-496 && ./saasaloy env && pnpm env:setup && pnpm --filter @repo/db db:generate && pnpm db:setup && pnpm db:seed
```

Until the `mobile` module pins them, set the three native packages to the versions Expo 58 lists. Without them the Android build fails:

```sh
cd .dev/phone-496 && pnpm --filter @repo/mobile add react-native-worklets@0.13.0 react-native-reanimated@4.7.1 react-native-gesture-handler@3.3.0
```

- [ ] Environment ready

## Test cases at a glance

Priority legend: 🔴 Critical · 🟡 Normal · 🟢 Low

| # | Scenario | Test case | Priority |
|------|----------|-----------|----------|
| TC-1.1 | 1: Development build, nobody signed in | The app starts on the web page | 🔴 Critical |
| TC-1.2 | 1: Development build, nobody signed in | A phone code signs in, and the session stays | 🔴 Critical |
| TC-1.3 | 1: Development build, nobody signed in | Back button, links and frames | 🔴 Critical |
| TC-1.4 | 1: Development build, nobody signed in | Files, camera and keyboard | 🔴 Critical |
| TC-1.5 | 1: Development build, nobody signed in | No internet | 🔴 Critical |
| TC-1.6 | 1: Development build, nobody signed in | Dark mode | 🟡 Normal |
| TC-1.7 | 1: Development build, nobody signed in | Sign out | 🔴 Critical |
| TC-2.1 | 2: Firebase ready, a person signed in | A push opens its own page | 🔴 Critical |
| TC-2.2 | 2: Firebase ready, a person signed in | No push after a sign-out | 🔴 Critical |

## Scenario 1: Development build, nobody signed in

**Setup.** Run once, for every case in this scenario.

1. Start the api and the web app.

   ```sh
   cd .dev/phone-496 && pnpm dev
   ```

2. Make a development build on this machine. Install `android/app/build/outputs/apk/debug/app-debug.apk` on the phone.

   ```sh
   cd .dev/phone-496/apps/mobile && export APP_VARIANT=development && pnpm exec expo prebuild --platform android && devaloy android build -- ./android/gradlew -p android app:assembleDebug -PreactNativeArchitectures=arm64-v8a,x86_64
   ```

3. Start Metro on the tailnet address.

   ```sh
   cd .dev/phone-496/apps/mobile && REACT_NATIVE_PACKAGER_HOSTNAME=$(tailscale ip -4) pnpm dev
   ```

- [ ] Setup complete

### TC-1.1: The app starts on the web page  ·  🔴 Critical

**Goal.** The first native build of `mobile` runs, and it opens the web sign-in.

**Steps**

1. Open the app.
   - [ ] The loading screen matches the approved mockup
     - the app name and a small spinner, centred
     - screenshots: `web-loading-light-393` · `web-loading-dark-393`
   - [ ] The web sign-in follows, below the status bar and above the navigation bar, with no native tab bar

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

### TC-1.2: A phone code signs in, and the session stays  ·  🔴 Critical

**Goal.** One sign-in on the page is enough, and Android keeps it.

**Steps**

1. Open the phone sign-up page. Enter your number. Read the code in the api log and enter it.
   - [ ] The home page opens
2. Within two seconds, swipe the app away from the recent apps. Open it again.
   - [ ] The home page opens with no sign-in
3. Wait one minute. Swipe the app away and open it again.
   - [ ] The person is still signed in

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

### TC-1.3: Back button, links and frames  ·  🔴 Critical

**Goal.** The page behaves as an app, and other sites stay outside.

**Steps**

1. Open Settings, then Profile. Press the Android back button two times.
   - [ ] Each press goes back one page
2. Press back on the first page.
   - [ ] The app closes, and no blank page shows
3. Add a link to another site, a `mailto:` link and a `tel:` link to a page. Tap each one.
   - [ ] The browser, the mail app and the dialer open, and the page stays where it was
4. Add an `https` iframe of another site to that page. Load the page.
   - [ ] The iframe shows inside the page, and the browser does not open

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

### TC-1.4: Files, camera and keyboard  ·  🔴 Critical

**Goal.** A form with a file and a photo works on the phone.

**Steps**

1. Serve the built page, because the dev server reloads it while the camera is open: stop the web app, then run `pnpm build` and `pnpm preview --port 3002` in `apps/app`.
2. Add `<input type="file" accept="image/*">` and `<input type="file" accept="image/*" capture>` to a page. Pick a photo with the first one.
   - [ ] The page has the photo
3. Take a photo with the second one.
   - [ ] The camera opens, and the page has the photo
4. Tap a text field at the bottom of a long form.
   - [ ] The field stays visible above the keyboard

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

### TC-1.5: No internet  ·  🔴 Critical

**Goal.** A person without a connection sees a plain message and can go on later.

**Steps**

1. Turn on airplane mode. Swipe the app away and open it again.
   - [ ] The no-internet screen matches the approved mockup
     - screenshots: `web-offline-light-393` · `web-offline-dark-393`
2. Tap "Try again" with airplane mode still on.
   - [ ] The loading screen shows, then the no-internet screen again
3. Turn off airplane mode. Tap "Try again".
   - [ ] The page opens, and the person is still signed in

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

### TC-1.6: Dark mode  ·  🟡 Normal

**Goal.** The native screens follow the phone, and the page follows its own setting.

**Steps**

1. Set the phone to dark mode. Open the app.
   - [ ] The loading screen is dark, with no white flash before the page
   - [ ] A long page scrolls with a swipe
2. Set the theme of the page to "System" in the account menu.
   - [ ] The page is dark, and the status bar is readable
3. Type text in a form. Switch the phone between light and dark.
   - [ ] The text is still there

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

### TC-1.7: Sign out  ·  🔴 Critical

**Goal.** A sign-out holds, and an offline one does not pretend.

**Steps**

1. Turn on airplane mode. Sign out from the account menu.
   - [ ] The page says that the sign-out did not go through, and the person stays signed in
     - screenshots: `offline-sign-out-light-393`
2. Turn off airplane mode. Sign out again. Swipe the app away and open it.
   - [ ] The sign-in page shows both times

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

**Reset.** Keep the build and the servers for Scenario 2. Without a Firebase project, stop them here.

```sh
cd .dev/phone-496 && pnpm dev:stop
```

## Scenario 2: Firebase ready, a person signed in

**Setup.** Run once, for every case in this scenario.

1. Link the Expo project with `eas init`. Put `google-services.json` in `apps/mobile/`, and set `PUSH_PROVIDER=expo`. The skill `saasaloy-push` lists each step.
2. Make and install a new development build with the command of Scenario 1.
3. Sign in on the page, and allow notifications when the phone asks.

- [ ] Setup complete

### TC-2.1: A push opens its own page  ·  🔴 Critical

**Goal.** A tap opens the page the notification names, in every state of the app.

**Steps**

1. Send a notification with `notify()` and `href: "/profile"` while the app is in the background. Tap the push.
   - [ ] The Profile page opens, and the notification is read in the list
2. Close the app. Send the notification again and tap the push.
   - [ ] The app starts and opens the Profile page

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

### TC-2.2: No push after a sign-out  ·  🔴 Critical

**Goal.** A phone shows nothing of a person who left.

**Steps**

1. Leave one push in the notification tray. Sign out on the page.
   - [ ] The push leaves the tray
2. Send another notification to the same user.
   - [ ] No push arrives

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

**Reset.** Stop the servers.

```sh
cd .dev/phone-496 && pnpm dev:stop
```

## Automated verification (by AI agent)
_Checks the agent ran itself. No action needed from the tester; listed here for context and sign-off._

The repo's done-gate ran at `badaec51`, one script at a time or in groups, in place of one `pnpm gate`:

```sh
pnpm lint && pnpm typecheck && pnpm test && pnpm verify:content && pnpm verify:pins && pnpm docs:check && pnpm badges:check
```

- ✅ Every script of the gate → exit 0. When the CLI suite ran beside other suites, one test passed its 5 second limit; alone, the suite passed. (C1)

The first native build, on the devaloy box on 2026-12-28, with the modules of this branch:

- ❌ `gradlew app:assembleDebug` in a new project → fails. pnpm took the newest `react-native-worklets` (0.15.0), `react-native-reanimated` (4.9.0) and `react-native-gesture-handler` (3.5.2), because `mobile` pins none of them. The first two each stopped a build. The fault is in `mobile` on `main`, not in this branch.
- ✅ The same build with the versions Expo 58 lists → exit 0 in 525 s, a 161 MB APK `com.example.phone496.dev` for arm64 and x86_64. Metro serves the Android bundle, and it holds the WebView.

New projects under `.dev/`, made with the CLI of this branch:

- ✅ `saasaloy add mobile-webview` in a project with no `push` → exit 0. Type check and lint → exit 0. vitest over `apps/mobile`, `apps/app` and `packages/validators` → 170 passed. `expo export --platform android` → exit 0, and the bundle holds the compiled styles. (C2, C3, C8)
- ✅ A handler in `project-handlers.ts` and a call in a new validators file → type check exit 0. `saasaloy update` → exit 0, and the handler file is unchanged. (C4)
- ✅ A project without `mobile-webview` → type check and lint exit 0, 59 tests passed, and `apps/mobile/package.json` does not name the WebView. (C7)
- ✅ A project with `auth-phone`, `push` and `notification` on a separate Postgres → 301 tests passed, with the push and notification tests of the api and the phone-side push tests of #438. (C9, C11)
- ✅ `push-handlers.ts` with `session: "native"` → offers no push call to the page. With `"web"` → offers `push.device` and `push.link`.

### Browser checks
_Driven with Playwright and headless Chromium at `badaec51`, 393 px wide, unless a line names another commit. A stand-in for a phone, not a proof of one._

The app's real Expo Router screens, through `react-native-web`:

- ✅ `session: "web"`, nobody signed in, at `cf497073` · `/`, `/sign-in`, `/sign-up`, `/settings` → `/web`. (C5)
- ✅ `session: "native"`, and a project without the module, nobody signed in, at `cf497073` · `/` and `/settings` → `/sign-in`; `/sign-up` stays. (C7)
- ✅ The same two, signed in, at `cf497073` · `/` and `/sign-in` → Home; `/settings` → Settings; sign out → `/sign-in`. (C7)
- ✅ A tap with the page on the screen, and with a native screen on top → `/web`, one WebView, one page load, and the visible page hears of the link. (C9)

The real `apps/app` and api, connected to the app's own bridge, session, link and registration code:

- ✅ First load → the web sign-in, and the app hears `null`.
- ✅ Phone sign-up with the SMS code → the app holds the user's id. The report has the key `userId` only, and no cookie value is in any message. (C6)
- ✅ Registration → one `push_devices` row for that user, with the id the phone saved.
- ✅ A tap → `/profile`, and `read_at` is set. A tap that started the app → `/security` after the page loads.
- ✅ A push for another user, a full URL, a path with a tab character, and a tap while signed out → nothing opens.
- ✅ Sign-out with no network → "The sign-out did not go through", the app keeps the user, and the row stays. (C10)
- ✅ Sign-out → the app hears `null`, and the row is gone.
- ✅ An iframe of another origin sends `hello` → no answer.
- ✅ No page error in the whole run.

### Emulator checks
_The debug APK on the emulator `devaloy-35` (Android 15, WebView 124) at `86f6b1a3`, on 2026-12-28. The agent used key presses, taps and the debugger of the WebView. The manual cases stay open for a phone._

- ✅ TC-1.1 · first start → the web sign-in, below the status bar, no tab bar, no crash in the whole run.
- ✅ TC-1.2 · sign-in with phone and password, app killed 0.3 s after the home page showed → still signed in after the restart. ❌ Killed earlier, before the home page had content → signed out. The app saves the cookies with one page load, and that load was not done.
- ✅ TC-1.3 · back button → Security, Profile, Home. Links to another site, with and without a new tab → Chrome. `tel:` → the dialer. `mailto:` → Gmail. The page stayed on `/qa` each time, and an iframe of another site stayed inside.
- ✅ The bridge → `isInApp()` is true, and `camera.request` answers.
- ✅ TC-1.5 · no network → "No internet". Network on, "Try again" → the home page, still signed in. The `wifi-off` icon was missing, with a font error: a debug build loads its icon font from Metro over the network. Check it in a release build.
- ✅ TC-1.7 · sign-out with no network → the message, still signed in. With network → the sign-in page, also after a restart.
- ❌ TC-1.6 · a switch between light and dark while the app runs → the app loads the web page again, so text in an open form is lost. The loading screen itself is dark and matches the mockup.
- Not run: Scenario 2 (push). TC-1.4 ran later, see below.

### Emulator checks, second run
_The same emulator on 2026-12-28, with the fixes for the first run. Each defect was reproduced on the old code first, unless a line says how it was shown._

- ✅ TC-1.6 · light, dark and light again while text is in a form → the page and the text stay, on the web page and on the native sign-up screen. Before: the whole app mounted again.
- ✅ TC-1.2 · the web server stopped right after the sign-in answer → the cookie is on disk 0.35 to 0.86 s after that answer, in 3 of 3 runs. Before: not written within 5 s, in 3 of 3 runs. On a fast network both versions need about 0.25 s, and a kill inside that time still loses the sign-in.
- ✅ TC-1.4 · pick a photo → the page has the file (163,630 bytes).
- ✅ TC-1.4 · take a photo with `capture` → the camera opens and the page has the file. Cancel → the page stays, and the next picker opens. Before: nothing opened on Android 15, and every later file input on the page was dead.
- ✅ TC-1.4 · a field at the bottom of a long form → above the keyboard. Before: the keyboard covered it, because the page kept its full height.
- ✅ Swipes scroll the page in light and in dark mode. Before: in dark mode a swipe moved it 0 to 29 px.
- ✅ TC-1.5 · a release build in airplane mode → "No internet" with its icon. Only a debug build misses the icon.
- With the Vite dev server, the page reloads after some seconds in the camera and the photo is lost. With the built page (`pnpm build`, `pnpm preview --port 3002`) it stays, also after 7 s.

## Not covered / needs human judgment
- Everything on a real phone, and a real push on any device.
- The screenshots of the loading and no-internet screens come from the components in a browser. Their text and layout match the mockup; the font is the browser's. (C12)
- One error can show "No internet" while the phone is online: the screen covers every page that does not load.
- A link that starts the app on a project's own native screen mounts no web page. The session stays `loading`, and a tapped push waits, until something opens `/web`. A review read this in the code; nobody ran it.
- No shipped test covers the way a tap goes back to the open page, or the push calls that the native session switches off. The checks above and a review ran them once.
- iOS is not checked. Issue #439 owns it.
- `packages/db/src/schema/auth.ts` fails the format check in a project right after `add auth-phone`. This branch does not touch that file.

## Overall result
_Tick one when you finish the run, or skip the ticks. Report each failure in the agent session or on the PR, and the agent records it here._

- [ ] Pass: every case passed
- [ ] Fail: at least one case failed
- [ ] Partial: cases were skipped or not reached
