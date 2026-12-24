# Plan: Maestro flows on an Android emulator (`mobile-e2e`)

## Context

Issue [#436](https://github.com/mimukit/saasaloy/issues/436) asks for automated device tests for the Expo app that the `mobile` module scaffolds. Plan 0137 left them out (line 45: "Deferred. Maestro flows on a CI emulator (`mobile-e2e`) move to issue #436"), because the dev box then had no `/dev/kvm` and no Android SDK. The owner's phone is the only acceptance device, so a change that removes a screen's text or breaks sign-in is found by hand or not at all.

That blocker is gone. devaloy plan 0019 (`docs/plans/0019-plan-android-emulator-2026-12-23.md` in the devaloy repo) added `WITH_ANDROID`: the box now has KVM, the Android SDK, the AVD `devaloy-35` (API 35, google_apis, x86_64) and Maestro 2.14.0. Its Phase 2 spike, run on 2026-12-24 against a `.dev` project from PR #440 at `4d3cc5de`, proved the loop:

- The emulator boots cold in 33 s.
- The first `expo run:android` takes 685 s. Memory in use peaks at 20.5 GB on a 30 GB box.
- A Maestro flow opens the dev client from Metro and screenshots the sign-in screen in light and dark mode with the NativeWind styles.
- Logcat has no fatal line.

The flow and the PNGs are in `.dev/android-0019/spike-0019/` in the PR #440 worktree.

Several worktrees test at the same time on one box, and an emulator holds about 3.4 GB of RAM and about two cores. So devaloy does not give each worktree its own emulator. devaloy plan 0019 Phase 5 added a pool of `DEVALOY_ANDROID_POOL` emulators (default 2) that a worktree leases with `devaloy android run` or `devaloy android lease`, plus a box-wide Gradle build lock and a shared APK cache. Tested on 2026-12-24: two worktree-style runs in parallel, each with its own Metro, passed 6 of 6 rounds. See "Share the emulators between worktrees" in devaloy's `docs/wiki/run-an-android-emulator.md`.

The goal is that an agent can prove a mobile change works with no phone and no human, the way `pnpm e2e` proves a web change. The check: on a box with an emulator, `pnpm mobile:verify` in a project with `mobile-e2e` signs up, reaches the home tab, signs out, and writes light and dark screenshots plus logcat. The same flows run in saasaloy's CI on a pull request that touches the mobile modules. Both fail when a flow's target text is removed from a screen.

This plan also covers devaloy plan 0019 Phase 3 ("hand the loop to the project"). That phase named the flows, a `pnpm mobile:verify` script, the skill wiring and a CI job.

## Design decisions (settled)

| Decision | Resolution |
|----------|-----------|
| Where the work lives | A new plain capability `mobile-e2e`, `dependsOn: ["mobile"]`, as #436 names it. A project without it gets no Maestro file and no emulator script. Like `e2e` (ADR 0051), it has no providers or drivers: it wraps no external service, and a swap to Detox would replace every file. |
| Test tool | Maestro, pinned by the machine (devaloy pins 2.14.0). Flows are YAML, need no build-time instrumentation, and run against a dev-client build. Detox was rejected: it needs a test build variant and native test code in `android/`, which `expo prebuild` regenerates. |
| Flow location | `apps/mobile/.maestro/`, the Maestro default folder. A flow is `<journey>.yaml`. A feature module that adds a screen ships its own flow with `when: { installed: ["mobile-e2e"] }`, by the same rule ADR 0054 sets for Playwright specs. #438 (notifications tab) is the first such module. |
| Selectors | Visible text and the `accessibilityLabel` that `components/text-field.tsx:19` already sets ("Email", "Password", "Name"). No `testID` in this plan. #436 requires that a flow fails when its target text is removed, so text is the target on purpose. |
| How a flow opens the app | `openLink` on `exp+<slug>://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8081`, with `<slug>` from `config.mobile.slug`, in a shared `_open.yaml` subflow. On the first load after an install or `pm clear`, the dev client opens its dev menu or an onboarding sheet over the app (the cause of the spike's `clearState` failure; `disableOnboarding=1` does not stop it). The subflow waits for "<first screen text>\|Continue\|Reload", taps "Continue" when it shows, and presses Back when "Reload" shows. Tested in devaloy plan 0019 Phase 5. |
| Clean state | The runner runs `adb shell pm clear <applicationId>` before the flow set, so every run starts signed out. No flow depends on another's session except within one ordered run. |
| How the app reaches Metro and the api | Each worktree keeps its own Metro and api ports. The runner maps the device's fixed ports to them: `adb reverse tcp:8081 tcp:<metro port>` and `adb reverse tcp:4000 tcp:<api port>`. The app keeps the default `EXPO_PUBLIC_API_URL=http://localhost:4000` and the `localhost:8081` link, so no worktree needs its own build for its ports. |
| Device | On a devaloy box, the runner leases one with `devaloy android run --wait 600 -- <runner>` and uses `ANDROID_SERIAL`. Elsewhere (CI, a laptop) it uses the one attached device, and fails when there are none or several and `ANDROID_SERIAL` is unset. Maestro gets `--device "$ANDROID_SERIAL"`, because it does not read the variable. |
| Build and install | The runner builds with `./gradlew -p android app:assembleDebug` after `expo prebuild --platform android`, under `devaloy android build --` when devaloy is present, and installs with `adb install -r`. `expo run:android --device` is not used, because every pool slot has the same AVD name. |
| APK reuse | The runner computes the native fingerprint with `@expo/fingerprint` (the dev menu shows it as the runtime version) and keeps the APK at `$DEVALOY_ANDROID_APK_CACHE/<applicationId>/<fingerprint>.apk` (default `~/.cache/devaloy/android-apk`). A JavaScript-only change installs the cached APK in seconds and skips the 685 s Gradle build. `--build` forces a build. |
| Metro | The runner starts Metro with `expo start --dev-client --localhost --port <metro port>` when the port does not answer, checks `GET /status` before each flow, and starts it again when it stopped. Expo CLI 58.1.27 can exit on an unhandled `ECONNRESET` when an app or emulator it served is killed. |
| The runner | `apps/mobile/scripts/verify.ts`, run with `node` like `packages/e2e/prepare.ts`, behind a root script `mobile:verify`. It reads the machine's tools from `PATH` and `ANDROID_HOME`, and `ANDROID_SERIAL` and `DEVALOY_ANDROID_APK_CACHE` from the environment, which is allowed: ADR 0041 covers runtime capability code, not a dev script. When `devaloy` is on `PATH` and `ANDROID_SERIAL` is unset, it re-runs itself under `devaloy android run`. Behavior in Phase 3. |
| Output | `/tmp/mobile-verify/<timestamp>/`: one folder per run, with `--test-output-dir` per theme, the PNGs, `logcat.txt` and `metro.log`. Maestro 2.14 writes `takeScreenshot` into its output folder, not the working directory. |
| Light and dark | The runner runs the flow set twice, with `adb shell cmd uimode night no` and then `yes`. The flows take a screenshot name from `${THEME}`. |
| Dark mode on Android | `mobile` adds `expo-system-ui`. `app.config.ts:36` sets `userInterfaceStyle: "automatic"`, and prebuild warns that Android ignores it without that package. NativeWind colors already switch, so this fixes the root view and system bars, not the app's own views. |
| Registry CI | A new workflow `.github/workflows/mobile-e2e.yml` in saasaloy, the twin of `e2e.yml`: it tests the registry and ships nothing into a project. A script `scripts/verify-mobile-e2e.ts` scaffolds `.dev/playground` with `api auth app database-postgres mobile mobile-e2e`, starts the api on a postgres:18 service, builds the debug APK and runs `pnpm mobile:verify`. It runs on `ubuntu-latest`, which exposes `/dev/kvm` after a udev rule, with `reactivecircus/android-emulator-runner` pinned by commit SHA, API 35 google_apis x86_64 to match devaloy. Triggers: `pull_request` filtered to `modules/mobile*/**`, `modules/auth/**`, `modules/api/**`, `scripts/verify-mobile-e2e.ts` and the workflow file, plus `workflow_dispatch`. |
| Project CI | Out of scope, like `e2e` today (`modules/ci/skills/saasaloy-ci/SKILL.md:24`: "The e2e suite is not in CI yet"). The `saasaloy-mobile-e2e` skill shows how a project adds a `ci:mobile-e2e` job. |
| Branch | Stacked on PR #440 (`issue-437-add-the-expo-mobile-app-and-ship-it-to-the-play`), because `modules/mobile` exists only there. The PR gets the `stacked` label and retargets `main` when #440 merges. |
| Test approach | The flows are the tests. vitest covers the pure parts of `verify.ts`: the dev-client link from a slug, and the choice of which processes to start and stop. `scripts/registry.test.ts`-style checks cover the descriptor. No React Native render tests. |
| Mockup | Skipped. The plan adds no screen. |

## Approach

The recommended approach is the `mobile-e2e` capability above: Maestro flows in the app, one local runner, and a registry workflow. It reuses:

- the `e2e` module's shape: `modules/e2e/registry-item.json`, its root script patches, and the `when: { installed: [...] }` gating from ADR 0054 (example: `modules/command/registry-item.json:62-68`);
- `scripts/verify-e2e.ts` and `.github/workflows/e2e.yml` for the registry CI;
- the dev-client build that `mobile` already depends on (`expo-dev-client` 58.0.22) and the `development` EAS profile in `modules/mobile-eas/files/eas.json`;
- the spike's flow, `.dev/android-0019/spike-0019/sign-in.yaml`.

Alternatives:

- **Minimal:** flows only, with a skill paragraph that lists the `emulator`, `adb` and `maestro` commands, and no runner and no CI. It is rejected because each agent would rebuild the 8-step sequence by hand, and nothing in CI would catch a regression, which is the point of #436.
- **Lateral:** run the flows against an EAS cloud `development` build, so no machine builds Gradle. It is rejected because it needs an Expo account and `EXPO_TOKEN` in every run, and a PR from a fork has no secrets.

### Phase 1: `expo-system-ui` in `mobile`

- Add `expo-system-ui` to the `mobile` descriptor dependencies with an exact pin through `pnpm deps:update`, and to the `plugins` list in `app.config.ts` if its config plugin is required for SDK 58.
- Land it on the PR #440 branch, because it fixes a warning that PR introduces. If #440 merges first, land it in this plan's PR.

Done when: the repo's done-gate passes, `expo prebuild --platform android` in a `.dev` project prints no `userInterfaceStyle` warning, and the dark screenshot shows a dark system bar.

### Phase 2: the `mobile-e2e` capability and its flows

- Add `modules/mobile-e2e/registry-item.json` with `dependsOn: ["mobile"]`, `stage: "mvp"`, and files that target `apps/mobile/.maestro/`.
- Add these flows:
  - `sign-in.yaml` renders the sign-in screen and asserts "Sign in to your account", "Email", "Password" and "Sign in".
  - `sign-up.yaml` creates a user with a unique email from `${RUN_ID}`, then asserts "Welcome back" on the home tab and "All systems operational" in the "From the api" card.
  - `settings.yaml` opens Settings and asserts "Appearance" and the current theme text.
  - `sign-out.yaml` taps "Sign out" and asserts the sign-in screen again.
  - A shared `_open.yaml` subflow holds `openLink` and closes the dev menu or onboarding sheet, as in Design decisions.
- Every flow ends with `takeScreenshot: ${THEME}-<journey>`.
- Add the skill `modules/mobile-e2e/skills/saasaloy-mobile-e2e/SKILL.md`. It covers what the flows check, how a feature module adds a flow, the open-link rule, the selector rule, and how to add a project CI job.
- Run `pnpm docs:generate` and update the wikimap pages for the new module.

Done when: the repo's done-gate passes, `saasaloy add mobile-e2e` in a `.dev` project writes the flows, and on a box with an emulator each flow passes when it is run alone with `maestro test`.

### Phase 3: `pnpm mobile:verify`

- Add `apps/mobile/scripts/verify.ts` and a root `mobile:verify` script patch. In order, the script:
  1. checks that `adb` and `maestro` are on `PATH` and names the missing one;
  2. gets a device: when `ANDROID_SERIAL` is unset and `devaloy` is on `PATH`, it re-runs itself under `devaloy android run --wait 600 --`; otherwise it uses the one attached device;
  3. computes the native fingerprint, installs the cached APK when it exists, and otherwise runs prebuild and `assembleDebug` (under `devaloy android build --` when present), stores the APK in the cache and installs it with `adb install -r`; `--build` skips the cache;
  4. picks the worktree's Metro port (a free port from 8081 up, written to `.dev`-style local state so a second run reuses it) and starts Metro when the port does not answer;
  5. checks `GET /health` on the api port and fails with "start the api with `pnpm --filter @repo/api dev`" when it gets no answer;
  6. runs `pm clear` on the app, then `adb reverse tcp:8081 tcp:<metro port>` and `tcp:4000 tcp:<api port>`;
  7. runs the flow set with `maestro --device "$ANDROID_SERIAL"` in light mode, then in dark mode, and checks Metro's `/status` before each set;
  8. saves logcat and fails on a `FATAL EXCEPTION` line from the app's process;
  9. stops the Metro it started, unless `--keep` is given. The lease, the reverse rules and night mode are reset by devaloy at release, or by the script when no devaloy runs.
- Add vitest tests for the pure helpers: the dev-client link from a slug, the APK cache path, the device choice and the port choice.
- Add a "Check it on an emulator" section to the `saasaloy-mobile` skill that points to `pnpm mobile:verify` when `mobile-e2e` is installed, and a line in `packages/cli/templates/base/AGENTS.md` beside the `pnpm e2e` line: after a mobile change, run `pnpm mobile:verify`.

Done when: the repo's done-gate passes; on the devaloy box, `pnpm mobile:verify` passes from a cold pool and writes 8 PNGs plus `logcat.txt` under `/tmp/mobile-verify/<timestamp>/`; a second run after a JavaScript-only change installs the cached APK and runs no Gradle task; two runs from two worktrees at the same time both pass on two leased devices; and a run fails after "Sign in to your account" is removed from `sign-in.tsx`.

### Phase 4: registry CI

- Add `scripts/verify-mobile-e2e.ts` and `.github/workflows/mobile-e2e.yml` with the triggers in Design decisions.
- Cache `~/.gradle` and the AVD between runs.
- Upload `/tmp/mobile-verify/` as an artifact on failure and on success.

Done when: the `mobile-e2e` job passes on this plan's PR, and a `workflow_dispatch` run on a throwaway branch that removes "Sign in to your account" fails on `sign-in.yaml`.

## Open questions

- (settled 2026-12-24, owner) CI trigger: a path-filtered `pull_request` plus `workflow_dispatch`, as in Design decisions. No nightly schedule. The first cold job may take 20 to 25 minutes, because the spike's 685 s Gradle build ran on 8 cores and a GitHub runner has 4.
- (settled 2026-12-24, owner) Phase 1 lands on the PR #440 branch now. The phone acceptance run for #440 has not happened yet, so the change costs no second phone run.
- (agent) Whether `mobile-e2e` needs its own ADR, or a short amendment to ADR 0051 is enough. The new rules are the flow folder, the open-link rule and text as the selector.
- (agent) Whether `scripts/registry.test.ts` or the descriptor schema accepts a `files` target under `apps/mobile/` with no alias, or whether `mobile` needs an `@mobile-root` alias. Today `@mobile` maps to `apps/mobile/src`.
- (agent) How the runner stores the worktree's Metro port: a file under the app's ignored `.expo/` folder, or a port derived from the worktree path. Check what `saasaloy env` already does for linked worktrees (QA plan 0151 notes that a linked worktree changes the cookie prefix).
- (agent) Whether `@expo/fingerprint` gives the same hash as the runtime version the dev menu shows (`6e2a8ded…` in the spike), so the cache key and the installed build can be compared.
- (agent) Whether a newer Expo CLI than 58.1.27 fixes the `ECONNRESET` exit, so the Metro restart can go.
- (agent) The pinned commit of `reactivecircus/android-emulator-runner` and the `system-images` package it installs, so CI matches devaloy's AVD.

## Non-goals

- iOS simulator flows. They need a macOS runner, and #436 leaves them for later.
- A Maestro flow for the notifications tab. #438 adds the tab and ships its own flow under the gate in Phase 2.
- A CI job inside a generated project. The skill explains how to add one.
- Changes to `qakit` and `verifykit`. They are the owner's agent skills outside this repo. A later change can make them call `pnpm mobile:verify` when a project has `mobile-e2e`.
- Maestro Cloud and EAS cloud builds in the test loop.
