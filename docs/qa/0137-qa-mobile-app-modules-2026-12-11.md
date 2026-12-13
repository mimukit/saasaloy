# QA Plan: Mobile app modules (`mobile`, `mobile-eas`, Expo SDK deps group)

_Generated 2026-12-11 · against `4fd7b621` (clean) · covers issue #437, Phases 1 to 7 of plan 0137_

## Summary
- `saasaloy add mobile` scaffolds an Expo app that signs in on the api, and `saasaloy add mobile-eas` builds it with EAS and submits it to the Play internal track.
- Working means: the owner's Android phone signs up, signs in, keeps the session, reads a typed api route, signs out and shows "Update required", and a `mobile-v*` tag puts a signed AAB on the internal track.

## Environment
True for the whole plan. Do this once, before Scenario 1.

- Branch under test: `issue-437-add-the-expo-mobile-app-and-ship-it-to-the-play` at `4fd7b621` or later.
- A fresh `.dev` project made with the CLI from this branch. The commands are below.
- The owner's Android phone and this dev box on the same tailnet.
- The mockup boards of round 1 are in `~/mockups/saasaloy-437/round-1/` on the dev box. They are not in the repo.
- Screenshots: no browser driver can render the native app, so this run has no gallery. Take phone screenshots yourself.

Build the CLI:

```sh
pnpm --filter saasaloy build
```

Make the project:

```sh
node packages/cli/dist/index.js init .dev/phone-437 --no-install --testing=tests-after && cp scripts/saasaloy-shim.sh .dev/phone-437/saasaloy && chmod +x .dev/phone-437/saasaloy
```

Add the modules:

```sh
cd .dev/phone-437 && ./saasaloy add api auth app --with database-postgres --yes && ./saasaloy add mobile --yes && ./saasaloy add mobile-eas --yes && pnpm install
```

- [ ] Environment ready

## Test cases at a glance

Priority legend: 🔴 Critical · 🟡 Normal · 🟢 Low

| # | Scenario | Test case | Priority |
|------|----------|-----------|----------|
| TC-1.1 | 1: No vendor accounts yet | Expo account and CI token work | 🔴 Critical |
| TC-1.2 | 1: No vendor accounts yet | Play service account and FCM project exist | 🔴 Critical |
| TC-1.3 | 1: No vendor accounts yet | Phone reaches the dev box over the tailnet | 🔴 Critical |
| TC-1.4 | 1: No vendor accounts yet | No secret is in the repo | 🔴 Critical |
| TC-2.1 | 2: Development build on the phone | Mockup round 1 is approved | 🔴 Critical |
| TC-2.2 | 2: Development build on the phone | Sign up, sign in, reopen, sign out | 🔴 Critical |
| TC-2.3 | 2: Development build on the phone | Home shows data from a typed api route | 🔴 Critical |
| TC-2.4 | 2: Development build on the phone | Screens match the mockup in light and dark | 🟡 Normal |
| TC-2.5 | 2: Development build on the phone | Update required screen | 🔴 Critical |
| TC-3.1 | 3: Accounts ready, app on Play | A tag puts a signed AAB on the internal track | 🔴 Critical |
| TC-3.2 | 3: Accounts ready, app on Play | A push to main changes the preview build over the air | 🟡 Normal |
| TC-3.3 | 3: Accounts ready, app on Play | Web links open in the app | 🟢 Low |

## Scenario 1: No vendor accounts yet

**Setup.** Read `.agents/skills/saasaloy-mobile-eas/SKILL.md` in the project. It lists each account and each secret.

- [ ] Setup complete

### TC-1.1: Expo account and CI token work  ·  🔴 Critical

**Goal.** The CI token signs in to the Expo organization that owns the project.

**Steps**

1. Create the Expo organization and a robot access token. Put the token in the GitHub Actions secret `EXPO_TOKEN`.
2. Run this command with the token in the shell.

   ```sh
   EXPO_TOKEN=<your token> pnpm --filter @repo/mobile exec eas whoami
   ```

   - [ ] The output names the robot user of the organization

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

### TC-1.2: Play service account and FCM project exist  ·  🔴 Critical

**Goal.** EAS Submit can reach the Play Console, and Android push has a project for later.

**Steps**

1. Create the Play Console app with the package id from `packages/config/src/project.ts`.
2. Create a Google Cloud service account, grant it release access in the Play Console, and upload its JSON key to EAS credentials.
   - [ ] The service account appears on the Play Console API access page
3. Create a Firebase project for the app.
   - [ ] The FCM project exists

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

### TC-1.3: Phone reaches the dev box over the tailnet  ·  🔴 Critical

**Goal.** The phone can load Metro and the api from the dev box.

**Steps**

1. Join the phone to the tailnet. Start a test server on the dev box.

   ```sh
   python3 -m http.server 8099 --bind "$(tailscale ip -4)"
   ```

2. Open `http://<tailnet ip>:8099` in the phone browser.
   - [ ] The phone shows the directory list
3. Stop the test server with Ctrl+C.

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

### TC-1.4: No secret is in the repo  ·  🔴 Critical

**Goal.** Every secret lives in the env value source or in GitHub and EAS secrets.

**Steps**

1. Search the project for the token and the key file name.

   ```sh
   git -C .dev/phone-437 grep -n -I -E 'EXPO_TOKEN=|private_key|BEGIN PRIVATE KEY' || echo "no match"
   ```

   - [ ] The output is `no match`

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

**Reset.** No reset. Keep the accounts for Scenario 2 and Scenario 3.

## Scenario 2: Development build on the phone

**Setup.** Run once, for every case in this scenario.

1. Set `EXPO_PUBLIC_API_URL` to `http://<tailnet ip>:4000` with `saasaloy env`. Use the main checkout, because a linked worktree changes the cookie prefix.
2. Start Postgres, set up the database, and start the api.

   ```sh
   cd .dev/phone-437 && pnpm env:setup && pnpm db:setup && pnpm --filter @repo/api dev
   ```

3. Link the EAS project and start a development build.

   ```sh
   cd .dev/phone-437/apps/mobile && pnpm exec eas init && pnpm exec eas build --profile development --platform android
   ```

4. Install the build on the phone. Start Metro on the tailnet address.

   ```sh
   cd .dev/phone-437/apps/mobile && pnpm exec expo start --dev-client --host lan
   ```

- [ ] Setup complete

### TC-2.1: Mockup round 1 is approved  ·  🔴 Critical

**Goal.** The owner approves the screens the build follows, as AGENTS.md requires.

**Steps**

1. Open the nine boards in `~/mockups/saasaloy-437/round-1/`.
   - [ ] Round 1 is approved, or a new round is requested
     - sign-in, sign-in error with keyboard, sign-up loading, home, home loading, settings, notifications, notifications empty, update required
     - each board shows light and dark

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

### TC-2.2: Sign up, sign in, reopen, sign out  ·  🔴 Critical

**Goal.** The session cookie in secure storage keeps a user signed in, and sign-out removes it.

**Steps**

1. Open the app. Sign up with a new email and password.
   - [ ] The app opens Home with the new name
2. Close the app fully. Open it again.
   - [ ] Home opens without the sign-in screen
3. Open Settings. Tap Sign out.
   - [ ] The app shows the sign-in screen
4. Sign in with a wrong password.
   - [ ] The red "Invalid email or password" banner shows, and the button stays above the keyboard
5. Sign in with the right password.
   - [ ] Home opens

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

### TC-2.3: Home shows data from a typed api route  ·  🔴 Critical

**Goal.** The typed `hc<AppType>` client reaches the api with the session cookie.

**Steps**

1. Open Home.
   - [ ] Grey skeleton blocks show first, then the "From the api" card shows the api status, the minimum build and this build
2. Stop the api. Close the app fully, then open it again.
   - [ ] Home opens, the card says the api cannot be reached, and the app does not crash

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

### TC-2.4: Screens match the mockup in light and dark  ·  🟡 Normal

**Goal.** The built screens follow the approved round in both device themes.

**Steps**

1. Set the phone to light mode. Visit sign-in, sign-up, Home and Settings.
   - [ ] Each screen matches its board
     - type, spacing, borders, the tab bar and the primary button
     - Home shows api status rows in place of the workspace and plan rows of `04-home.png`
2. Set the phone to dark mode. Visit the same screens.
   - [ ] The same screens are correct in dark, with no unreadable text

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

### TC-2.5: Update required screen  ·  🔴 Critical

**Goal.** A build below `MOBILE_MIN_BUILD` cannot use the app.

**Steps**

1. Set `MOBILE_MIN_BUILD` to a number above the installed build number with `saasaloy env`. Restart the api.
2. Close the app fully. Open it again.
   - [ ] The "Update required" screen shows, with no tab bar
3. Set `MOBILE_MIN_BUILD` back to `0`. Restart the api. Open the app again.
   - [ ] Home opens

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

**Reset.** Stop Metro and the api with Ctrl+C. Then stop the other dev processes.

```sh
cd .dev/phone-437 && pnpm dev:stop
```

## Scenario 3: Accounts ready, app on Play

**Setup.** Run once, for every case in this scenario.

1. Upload the first AAB to the internal track by hand, because Google requires one manual upload before API submits work.
2. Set the real store ids in `packages/config/src/project.ts`.
3. Push the project to a GitHub repo with the secrets from the `saasaloy-mobile-eas` skill.

- [ ] Setup complete

### TC-3.1: A tag puts a signed AAB on the internal track  ·  🔴 Critical

**Goal.** A tag builds and submits with no hand edit to a scaffolded file.

**Steps**

1. Push a tag.

   ```sh
   git tag mobile-v1.0.0 && git push origin mobile-v1.0.0
   ```

   - [ ] The `mobile` workflow runs `mobile:env:sync`, then the EAS build
2. Open the Play Console, Test and release, Internal testing.
   - [ ] The new release is on the internal track, and no production track changed

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

### TC-3.2: A push to main changes the preview build over the air  ·  🟡 Normal

**Goal.** A JS change reaches an installed `preview` build without a new install.

**Steps**

1. Install a `preview` build on the phone. Change one visible string in `apps/mobile`. Push to `main`.
   - [ ] The workflow publishes an update to the `preview` channel
2. Close and open the app two times.
   - [ ] The new string shows

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

### TC-3.3: Web links open in the app  ·  🟢 Low

**Goal.** Android trusts the site's `assetlinks.json` for the app.

**Steps**

1. Set `androidCertFingerprints` in `packages/config/src/project.ts` to the Play app signing key and the EAS upload key. Deploy the web app.
2. Open a link to the site on the phone.
   - [ ] Android offers the app, or opens it

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

**Reset.** No reset. The store release stays on the internal track.

## Automated verification (by AI agent)
_Checks the agent ran itself. No action needed from the tester; listed here for context and sign-off._

The repo gate ran at `4fd7b621` (clean):

```sh
pnpm gate
```

The proof ran in a fresh throwaway project `.dev/qa-437`:

```sh
pnpm --filter saasaloy build && node packages/cli/dist/index.js init .dev/qa-437 --no-install --testing=tests-after
```

```sh
./saasaloy add api auth app --with database-postgres --yes && ./saasaloy add mobile --yes && ./saasaloy add mobile-eas --yes && pnpm install
```

```sh
pnpm typecheck && pnpm lint && pnpm exec vitest run apps/mobile apps/web/src/lib/asset-links.test.ts
```

```sh
cd apps/mobile && pnpm exec expo export --platform android
```

```sh
cd apps/mobile && APP_VARIANT=production pnpm exec expo config --type public --json
```

```sh
pnpm mobile:env:sync --dry-run
```

```sh
node packages/env/scripts/env-setup.ts --example && pnpm --filter @repo/web build
```

- ✅ `pnpm gate` at `4fd7b621` → exit 0: lint, typecheck, test, verify:content, verify:pins, docs:check (72 generated files current), badges:check (66 descriptors). Covers C10 and C14.
- ✅ `init`, `add api auth app`, `add mobile`, `add mobile-eas`, `pnpm install` → each exit 0. Covers C11.
- ✅ `pnpm typecheck` and `pnpm lint` in the project → exit 0.
- ✅ vitest in the project → exit 0, including the session storage and version gate tests. Covers C12.
- ✅ `expo export --platform android` → exit 0, "Android Bundled", "Exported: dist". Covers C6 and C11.
- ✅ `expo config` with `APP_VARIANT=production` → `"runtimeVersion":{"policy":"fingerprint"}`, `"package":"com.example.qa437"`. With `APP_VARIANT=development` → `"package":"com.example.qa437.dev"`.
- ✅ `mobile:env:sync --dry-run` with a `.env.prod` that also holds `BETTER_AUTH_SECRET` → exit 0, three `eas env:create` lines (development, preview, production), each for `EXPO_PUBLIC_API_URL` only. The secret value appears 0 times. Covers C18.
- ✅ `mobile:env:sync --dry-run` with no `.env.prod` → exit 1, "packages/env/.env.prod does not exist", and no command runs.
- ✅ Web build with two fingerprints and `androidPackage: "com.acme.qa437"` in `project.ts` → exit 0, `dist/client/.well-known/assetlinks.json` holds `package_name: com.acme.qa437` and both fingerprints in upper-case colon form. `expo config` reads the same package. Covers C19.
- ✅ Research doc `docs/research/0020-research-mobile-toolchain-2026-12-11.md` answers each spike question with commands and output. Covers C8.
- ✅ ADR `docs/adr/0075-adr-the-mobile-app-runs-on-expo-58-nativewind-5-and-the-better-auth-expo-plugin-2026-12-11.md` records the toolchain shape. Covers C9.
- ✅ `modules/mobile/skills/saasaloy-mobile/SKILL.md` states the store billing rule for digital goods and the tailnet dev setup. Covers C13.
- ✅ Plan 0137 has the "Mobile mockup" Design decisions row with the paths, round 1 and 2026-12-11. Covers C1, but the owner's approval is still open (TC-2.1).
- ✅ `scripts/update-deps.test.ts` and `scripts/dependency-policy.test.ts` → a fixture with `react-native` 0.87.0 is actionable drift, and the `--yes` write set restores 0.88.2. The crossing to SDK 59 waits for `--allow-major`. ADR 0016 carries the amendment. Covers C16 and C17.
- ❌ `mobile:env:sync` prints a Node `MODULE_TYPELESS_PACKAGE_JSON` warning: "add "type": "module" to apps/mobile/package.json". The command still exits 0. This is a warning only.

## Not covered / needs human judgment
- Every EAS command against an account: `eas whoami`, `eas init`, `eas build`, `eas update`, `eas submit` (C2, C7, C20). This box has no `EXPO_TOKEN`.
- The Play Console, the service account and FCM (C3). These need the owner's accounts.
- Every phone check (C4, C15): this box has no phone and no `/dev/kvm`, so no emulator runs.
- The look of the screens against the mockup, in light and dark. No browser driver renders a native app.
- The `mobile` GitHub Actions workflow on GitHub. `actionlint` is not installed here.
- iOS, push and notifications. Issues #438 and #439 cover them.

## Overall result
_Tick one when you finish the run, or skip the ticks. Report each failure in the agent session or as a PR comment, and the agent records it here._

- [ ] Pass: every case passed
- [ ] Fail: at least one case failed
- [ ] Partial: cases were skipped or not reached
