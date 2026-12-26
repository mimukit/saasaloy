# QA Plan: push notifications to the mobile app

_Generated 2026-12-26 · against `64131591` (clean) · covers issue #438, Phases 8 to 10 of plan 0137_

## Summary
- `notify()` also sends a push to the user's phones, and the phone app shows a Notifications tab.
- Working means: the push reaches the right person only, and a tap opens that notification.

The agent ran every check that needs no phone and no account. The cases below are Phase 10. They need your Android phone, and no case is marked yet. Add a phone screenshot for each case to the issue.

## Environment
Do this once, before Scenario 1. It uses your Expo, Firebase, Google Play and Cloudflare accounts.

1. Use the test project that you made for #437, or make a new one. Update it, and add the modules.

   ```sh
   saasaloy update && saasaloy add notification queue-cloudflare push-expo push-console mobile-eas
   ```

2. Generate the migration, read it, and commit it.

   ```sh
   pnpm install && pnpm --filter @repo/db db:generate
   ```

3. Do every step of "Set up the accounts" in the `saasaloy-mobile-eas` skill that is still open.
4. Do steps 1 to 5 of "Set up Expo push" in the `saasaloy-push` skill. `google-services.json` must list the production, `.dev` and `.preview` packages.
5. At the production value source, set `PUSH_PROVIDER=expo`, `QUEUE_PROVIDER=cloudflare` and `EXPO_ACCESS_TOKEN`.
6. Add the temporary trigger route `apps/api/src/routes/qa-notify.ts`. It notifies only the person who calls it.

   ```ts
   import { requireSession, withAuthScope } from "@repo/auth/server";
   import { withDb } from "@repo/db/client";
   import { Hono } from "hono";
   import { notify } from "../lib/notify";
   import type { AuthDbBindings } from "@repo/auth/server";

   export const qaNotify = new Hono<{ Bindings: AuthDbBindings }>().post(
     "/:category",
     (c) =>
       withAuthScope(c, async () => {
         const { user } = await requireSession(c);
         const result = await withDb(c, (db) =>
           notify(db, {
             body: "Sent by the QA route.",
             category: c.req.param("category"),
             title: `QA ${new Date().toISOString().slice(11, 19)}`,
             userId: user.id,
           })
         );
         return c.json(result, 200);
       })
   );
   ```

7. In `apps/api/src/index.ts`, import `qaNotify` from `./routes/qa-notify` and change the `app` line.

   ```ts
   const app = apiRoutes(base).route("/qa-notify", qaNotify);
   ```

8. Commit, and deploy the api and the web apps with the migration.

   ```sh
   pnpm deploy:production --migrate
   ```

9. Sign in to the deployed `apps/app` in a desktop browser as the test user. This is the trigger. Run it in the browser console, with your api origin. Change `product` to `account` when a case says so.

   ```js
   await (await fetch("https://api.example.com/qa-notify/product", { method: "POST", credentials: "include" })).json();
   ```

- Screenshots: local to this run and not committed. They show the screens in a browser, not on a phone. The gallery is `~/qakit/0176-qa-push-notifications-2026-12-26/index.html`.

- [ ] Environment ready

## Test cases at a glance

Priority legend: 🔴 Critical · 🟡 Normal · 🟢 Low

| # | Scenario | Test case | Priority |
|------|----------|-----------|----------|
| TC-1.1 | 1: Play build, push set up | The app asks once and registers the phone | 🔴 Critical |
| TC-1.2 | 1: Play build, push set up | A `notify()` call shows a push | 🔴 Critical |
| TC-1.3 | 1: Play build, push set up | A tap opens the notification, and it reads as read in both apps | 🔴 Critical |
| TC-1.4 | 1: Play build, push set up | An opted-out user gets no push | 🔴 Critical |
| TC-1.5 | 1: Play build, push set up | The screens match the approved mockup | 🟡 Normal |
| TC-1.6 | 1: Play build, push set up | A sign-out stops the pushes | 🔴 Critical |
| TC-1.7 | 1: Play build, push set up | The second user on the phone never gets the first user's push | 🔴 Critical |
| TC-1.8 | 1: Play build, push set up | A sign-out in flight mode is finished later | 🟡 Normal |
| TC-1.9 | 1: Play build, push set up | An uninstall removes the phone | 🟡 Normal |
| TC-2.1 | 2: Preview build installed | A push to `main` changes the installed build | 🔴 Critical |

## Scenario 1: Play build, push set up

**Setup.** Run once, for every case in this scenario.

1. Build and submit the app to the Play internal track.

   ```sh
   git tag mobile-v0.1.0 && git push origin mobile-v0.1.0
   ```

2. Wait until the Play Console lists the build under Internal testing.

- [ ] Setup complete

### TC-1.1: The app asks once and registers the phone  ·  🔴 Critical

**Goal.** The production build gets a push token and the api stores it.

**Steps**

1. Install the app from the Play internal track link. Open it and sign in as the test user.
   - [ ] Android asks for the notification permission after the sign-in
2. Allow it. Wait 10 seconds. Read the row in production.

   ```sh
   pnpm db:prod:query "select user_id, platform, provider, updated_at from push_devices"
   ```

   - [ ] One row shows the test user, `android` and `expo`
3. Close the app fully and open it again.
   - [ ] Android does not ask again, and `updated_at` is newer
   - [ ] Take a phone screenshot of the Notifications tab
     - screenshots: `notifications-light-393` · `notifications-dark-393`

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what happened on a fail, or why it was skipped_


### TC-1.2: A `notify()` call shows a push  ·  🔴 Critical

**Goal.** A saved notification reaches a locked phone.

**Steps**

1. Lock the phone.
2. Run the trigger from the web app's console with the category `product`.
   - [ ] The console prints `{ written: true, id: … }`
   - [ ] The phone shows "QA <time>" and "Sent by the QA route." within a minute. Take a phone screenshot

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what happened on a fail, or why it was skipped_


### TC-1.3: A tap opens the notification, and it reads as read in both apps  ·  🔴 Critical

**Goal.** The deep link works while the app is closed, and both apps share the state.

**Steps**

1. Close the app fully. Tap the push on the phone.
   - [ ] The app opens on the Notifications tab, and that row has no dot. Take a phone screenshot
2. Open `/notifications` in the web app and reload the page.
   - [ ] The same row is read there
3. Leave the app in the background. Run the trigger again and tap the push.
   - [ ] The Notifications tab opens again, with the new row read
4. Keep the app open on Home. Run the trigger again.
   - [ ] A banner shows over the open app

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what happened on a fail, or why it was skipped_


### TC-1.4: An opted-out user gets no push  ·  🔴 Critical

**Goal.** The Preferences switch also stops the push.

**Steps**

1. In the web app, open `/notification-settings` and turn Product off.
2. Run the trigger with the category `product`.
   - [ ] The console prints `{ written: false, reason: "opted_out" }`, and the phone stays silent for 2 minutes
3. Run the trigger with the category `account`.
   - [ ] The phone shows a push, because Account is required
4. Turn Product on again.

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what happened on a fail, or why it was skipped_


### TC-1.5: The screens match the approved mockup  ·  🟡 Normal

**Goal.** The Notifications tab looks like boards 07 and 08 on a real phone.

**Steps**

1. Open the Notifications tab in light mode and in dark mode.
   - [ ] The list matches `~/mockups/saasaloy-437/round-1/07-notifications.png` in both modes
     - screenshots: `notifications-light-393` · `notifications-dark-393`
2. Sign in as a new user with no notifications.
   - [ ] The empty state matches `08-notifications-empty.png`
     - screenshots: `notifications-empty-light-393` · `notifications-empty-dark-393`
3. Turn on flight mode and press "Try again" after the error shows.
   - [ ] The loading and error states read well
     - screenshots: `notifications-loading-light-393` · `notifications-error-light-393`

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what happened on a fail, or why it was skipped_


### TC-1.6: A sign-out stops the pushes  ·  🔴 Critical

**Goal.** A signed-out phone gets nothing.

**Steps**

1. Run the trigger once and leave the push in the phone's tray. Open the app from its icon and sign out.
   - [ ] The push is gone from the tray
2. Read the table again.

   ```sh
   pnpm db:prod:query "select count(*) from push_devices"
   ```

   - [ ] The count is `0`
3. Run the trigger.
   - [ ] The phone stays silent for 2 minutes

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what happened on a fail, or why it was skipped_


### TC-1.7: The second user on the phone never gets the first user's push  ·  🔴 Critical

**Goal.** The phone belongs to the user who signed in last.

**Steps**

1. Sign in on the phone as a second user, and allow the pushes when Android asks.
2. Run the trigger in the web app as the first user.
   - [ ] The phone stays silent for 2 minutes
3. Sign in to the web app as the second user and run the trigger.
   - [ ] The phone shows the push

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what happened on a fail, or why it was skipped_


### TC-1.8: A sign-out in flight mode is finished later  ·  🟡 Normal

**Goal.** An offline sign-out still ends the pushes.

**Steps**

1. Turn on flight mode. Sign out in the app.
   - [ ] The sign-in screen shows within about 5 seconds
2. Turn off flight mode. Leave the app, wait 10 seconds, and return to it.
3. Run the trigger as the user who signed out.
   - [ ] The phone stays silent for 2 minutes

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what happened on a fail, or why it was skipped_


### TC-1.9: An uninstall removes the phone  ·  🟡 Normal

**Goal.** Expo's `DeviceNotRegistered` answer deletes the row.

**Steps**

1. Sign in on the phone. Then uninstall the app.
2. Run the trigger. Wait 20 minutes. Run the trigger again, and wait 20 minutes more.
   - [ ] `select count(*) from push_devices` is `0`
     - Firebase can take longer to report an uninstall. Run the trigger again the next day before you mark a fail.

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what happened on a fail, or why it was skipped_

**Reset.** Nothing to reset. Scenario 2 uses another build.

## Scenario 2: Preview build installed

**Setup.** Run once.

1. Build the preview app, and install it from the link that EAS prints.

   ```sh
   cd apps/mobile && pnpm exec eas build --platform android --profile preview
   ```

- [ ] Setup complete

### TC-2.1: A push to `main` changes the installed build  ·  🔴 Critical

**Goal.** An EAS Update reaches the phone with no new install.

**Steps**

1. Change "No notifications yet" to "Nothing here yet" in `apps/mobile/src/app/(tabs)/notifications.tsx`. Commit it and push to `main`.
   - [ ] The `update` job of the `mobile` workflow is green
2. Open the preview app, wait 30 seconds, close it fully, and open it again. Sign in as a user with no notifications.
   - [ ] The new text shows with no new install. Take a phone screenshot

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what happened on a fail, or why it was skipped_

**Reset.** Delete `apps/api/src/routes/qa-notify.ts`, put the `app` line back, and deploy the api again.

```sh
pnpm deploy:production
```

## Automated verification (by AI agent)
_The agent ran these checks. The tester does nothing. No check reached Expo, EAS, Google or a store._

```sh
pnpm gate
```

- ✅ At `64131591` → exit 0.
- ✅ A trial merge with `origin/main` at `1cf7bb64` → no conflict. `test:scripts`, `docs:check`, `badges:check` and `lint:code` pass on the merged tree.

```sh
node scripts/scaffold-check.ts --all
```

- ✅ A fresh project with 69 modules passes `pnpm check`: typecheck with both mobile programs, lint, tests and builds, `expo export --platform android` included. `full-api-keys-user` ran at `64131591`. `full-api-keys-organization` ran at `d6d389ee`, one commit earlier; the commit between them changes three files of `apps/mobile`.
- ✅ `pnpm test:matrix` at `0f042446` → 2,557 tests pass.

```sh
pnpm test:modules
```

- ✅ The push core, both queue jobs, `push-console`, `push-expo` and the phone's rules → pass. After #494 these tests ship into a project with testing on. The shipped `push-expo` test stubs `fetch`; the contract suite below runs it in `workerd`.

**In a scaffolded project, on Postgres:**

- ✅ A token moves to the user who signed in last, and a push queued for the first user is not sent.
- ✅ A sign-out through `/auth/sign-out` deletes this phone's row and keeps the user's other phone. The review agent did the same with a session revoke and a ban.
- ✅ A `DeviceNotRegistered` ticket or receipt deletes that phone only. A phone that registered again after the send keeps its row.
- ✅ `notify()` queues a push for an opted-in user, and none for an opted-out user.
- ✅ A failed queue or a missing table does not fail `notify()`.
- ✅ The phone's registration: an offline sign-out, a lost answer, a hung request, a late answer and a restart leave no row for the last user.
- ✅ Eight deliberate breakages of these rules each fail a shipped test.
- ✅ `saasaloy remove push` leaves no reference to the module, and the project typechecks.
- ✅ `expo config` lists the `expo-notifications` plugin, and names `google-services.json` when the file is there.
- ✅ The trigger route above typechecks and answers `written: true`.

**The provider contract suite**, after #495. `pushContract` ships into a project with testing on.

- ✅ `push-console` and `push-expo` pass it. `push-expo` also runs in `workerd` against recorded replies: a send, a receipt check, and a 307 that is refused with no call to the other host.
- ✅ 16 planted faults, one for each case, are each caught by `scripts/contract-faults.test.ts`.
- ✅ `scripts/provider-contracts.test.ts` now fails on a capability that takes providers and ships no suite.
- ✅ Before that suite, `push-expo` ran in `workerd` 2026-12-17 against a real local HTTP server, at the compatibility dates 2026-07-21 and 2026-12-17, with the same results.

### Browser checks
_The Notifications screen ran with `react-native-web` and a stub api in headless Chromium, 393 px wide. It is a stand-in for a phone, not a proof of one._

- ✅ List, empty, loading and error states in light mode, and list and empty in dark mode → no page error.
- ✅ A tap on an unread row → one mark-read call for that id, and one unread row is left.
- ✅ `?open=b` → one mark-read call for `b`, and the query is cleared.
- ✅ "Load more" → the next page shows and the button goes.
- ✅ A failed mark-read → the row is unread again, with an error.

## Not covered / needs human judgment
- The permission question, a real push, the tap and the tray need a phone. Phase 10 above covers them.
- iOS is Phase 11 (#439).
- A push that Expo accepted before a sign-out can still arrive for up to 4 hours on a phone that was offline. ADR 0085 records it.

## Overall result
_Tick one when you finish the run. Report each failure in the agent session or on the PR._

- [ ] Pass: every case passed
- [ ] Fail: at least one case failed
- [ ] Partial: cases were skipped or not reached
