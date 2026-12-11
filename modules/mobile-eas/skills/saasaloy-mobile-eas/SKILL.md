---
name: saasaloy-mobile-eas
description: Runbook for mobile-eas, which builds and ships apps/mobile with EAS. Use when setting up the Expo account, EXPO_TOKEN, eas init, the Google Play Console app, the Play service account or FCM; when releasing the Android app with a mobile-v* tag to the Play internal track; when publishing an EAS Update to the preview channel; when syncing EXPO_PUBLIC_* values to EAS with pnpm mobile:env:sync; when reading eas.json profiles, channels or the fingerprint runtime version; when serving /.well-known/assetlinks.json; or when a mobile workflow run fails.
---

# mobile-eas — build and ship the app with EAS

`mobile-eas` is a **feature module** (`saasaloy:feature`). It depends on `mobile`. It adds the build and release half of the app: EAS Build makes the Android app bundle, EAS Submit uploads it to Google Play, and EAS Update sends JavaScript changes to installed builds with no new install. A GitHub Actions workflow runs all three, so no Mac and no Android SDK are needed.

## What it installs

| File | Lands at |
| --- | --- |
| `eas.json`: the `development`, `preview` and `production` build profiles and the `production` submit profile | `apps/mobile/eas.json` |
| `app.json`, which `eas init` writes the project id into (a seed file: saasaloy never overwrites it) | `apps/mobile/app.json` |
| The EAS config step: the `fingerprint` runtime version and the update URL, as a `mobile.expoConfig` row | `apps/mobile/src/lib/eas-config.ts` |
| `pnpm mobile:env:sync` and its pure half | `apps/mobile/scripts/env-sync.ts`, `apps/mobile/scripts/eas-env.ts` |
| The workflow | `.github/workflows/mobile.yml` |
| `/.well-known/assetlinks.json` and the statement builder | `apps/web/src/pages/.well-known/assetlinks.json.ts`, `apps/web/src/lib/asset-links.ts` |
| The `mobile-eas` config section | `packages/config/src/sections/mobile-eas.ts` |
| Tests for the config step, the sync and the statement, when testing is on | `*.test.ts` beside each file |

It also adds `expo-updates` and `eas-cli` to `apps/mobile/package.json`, and the `mobile:env:sync` script to the root `package.json`. Run every `eas` command as `pnpm exec eas …` in `apps/mobile`, so the pinned `eas-cli` runs. `eas.json` asks for 28.2.0 or later.

## The three builds

| Profile | `APP_VARIANT` | Installs as | Signed for | Update channel | EAS environment |
| --- | --- | --- | --- | --- | --- |
| `development` | `development` | `<package>.dev`, an APK with the dev client | internal install | `development` | `development` |
| `preview` | `preview` | `<package>.preview`, an APK | internal install | `preview` | `preview` |
| `production` | `production` | `<package>`, an AAB | Google Play | `production` | `production` |

The three ids differ, so all three install side by side on one phone. EAS keeps the Android `versionCode` (`appVersionSource: remote`) and raises it on each `production` build (`autoIncrement`), so you never edit a build number. The `version` people read in the store is in `apps/mobile/app.config.ts`.

## Updates and the runtime version

`eas-config.ts` sets `runtimeVersion: { policy: "fingerprint" }`. The runtime version is a hash of the native project: the native dependencies, the config plugins and the app config. An EAS Update carries the hash of the code it was made from, and a build takes only updates with its own hash. So a JavaScript change reaches installed builds, and a change that needs new native code waits for the next store build. It never crashes an old build.

The update URL is `https://u.expo.dev/<project id>`. `eas-config.ts` reads the id from `extra.eas.projectId`, which `eas init` writes into `apps/mobile/app.json`. Before `eas init` runs, the config has no update URL and `expo export` still works.

`APP_VARIANT` changes the app config, so it changes the hash. The workflow publishes `preview` updates with `APP_VARIANT=preview`, which matches the `preview` build. Publish by hand the same way:

```sh
cd apps/mobile
APP_VARIANT=preview pnpm exec eas update --channel preview --environment preview --platform android --message "what changed"
```

## Env values at build time

An EAS build runs on Expo's servers, where `apps/mobile/.env` does not exist. It reads `EXPO_PUBLIC_*` values from the EAS environment its profile names. `pnpm mobile:env:sync` copies them there from the value source (`ENV_SOURCE`, the one `pnpm env:setup` reads):

| EAS environment | Values from |
| --- | --- |
| `development` | the dev values (`packages/env/.env`, or the source's dev environment) |
| `preview` | the production values |
| `production` | the production values |

```sh
pnpm mobile:env:sync                                   # all three
pnpm mobile:env:sync --environment development         # one
pnpm mobile:env:sync --environment production --dry-run  # print the eas env:create calls, run none
```

Each key becomes `eas env:create --environment <env> --name <key> --value <value> --visibility plaintext --force`. Only keys that start with `EXPO_PUBLIC_` leave the project. A server secret such as `BETTER_AUTH_SECRET` is never sent, even when a source files it under the `mobile` service. The values are plaintext because Expo inlines them into the app bundle, where anyone can read them. A blank `EXPO_PUBLIC_*` value stops the sync before the first call.

The workflow runs the sync before each build and update. Run `--environment development` yourself after you change the dev API URL, before a `development` build.

## Set up the accounts (once per project)

Each step needs a person, a browser and an account. Nothing here goes into the repository.

1. **Expo.** Create an Expo account and an organization for the project at expo.dev. Under the organization, open Access tokens and create a robot user token. Store it as the `EXPO_TOKEN` repository secret: `gh secret set EXPO_TOKEN`.
2. **Link the EAS project.** In `apps/mobile`, run `pnpm exec eas login`, then `pnpm exec eas init`. It creates the project from the `mobile` section's `slug` and writes `extra.eas.projectId` and `owner` into `apps/mobile/app.json`. Commit `app.json`. The workflow also runs `eas init --non-interactive --force`, which links the same project when `app.json` has no id yet.
3. **Set the store ids.** Set `androidPackage` (and `iosBundleIdentifier`) in the `mobile` section in `packages/config/src/project.ts`. Google Play never lets an app change its package after the first upload, and it refuses `com.example`.
4. **Sync the values.** Run `pnpm mobile:env:sync`.
5. **Google Play Console app.** In the Play Console, create the app with the same package. Pay the one-time developer fee first if the account is new.
6. **First upload by hand.** The Play API cannot upload to an app that has never had a release, so the first AAB goes in by hand. Run `pnpm exec eas build --platform android --profile production` in `apps/mobile` and let EAS create the upload keystore. Download the AAB from the build page. In the Play Console, open Test and release, Testing, Internal testing, create a release, upload the AAB, add yourself as a tester and roll the release out.
7. **The Play service account.** In Google Cloud, in a project of your choice, enable the Google Play Android Developer API and create a service account with a JSON key. In the Play Console, open Users and permissions, invite the service account's email, and give it the release permissions for this app.
8. **Give the key to EAS.** Run `pnpm exec eas credentials --platform android`, pick the `production` profile, then Google Service Account, and upload the JSON key. EAS Submit reads it from EAS credentials; `eas.json` names no key path. Delete the JSON file from your disk afterwards.
9. **Production values in CI.** Set `ENV_SOURCE` and `ENV_PROD`, or the Infisical secrets, as below. A project with `infra-ci-deploy` has them already.
10. **The fingerprints for App Links.** Run `pnpm exec eas credentials --platform android` and copy the upload key's SHA-256 fingerprint. In the Play Console, open Test and release, App integrity, and copy the app signing key's SHA-256 fingerprint. Put both in `androidCertFingerprints` in the `mobile-eas` section in `packages/config/src/project.ts`.
11. **FCM, for push later.** Create a Firebase project, add an Android app with the production package, and keep the FCM V1 service account key for the push module. Upload it with `eas credentials` when that module asks; it never goes into the repository.

## Repository secrets

| Secret | Required | What it holds |
| --- | --- | --- |
| `EXPO_TOKEN` | always | The Expo robot token. Without it, a push to `main` skips the update job with a notice, and a tag fails. |
| `ENV_SOURCE` | with `env-infisical` | `infisical` to read the production values from Infisical. Unset means the `local` source. |
| `ENV_PROD` | when `ENV_SOURCE` is unset or `local` | The whole contents of `packages/env/.env.prod`: `gh secret set ENV_PROD < packages/env/.env.prod`. The workflow writes it to that file, which git ignores. |
| `INFISICAL_CLIENT_ID`, `INFISICAL_CLIENT_SECRET` | when `ENV_SOURCE` is `infisical` | An Infisical machine identity with read access to production. Commit `.infisical.json`. |

The Play service account key and the upload keystore live in EAS credentials. The FCM key goes there too. The `EXPO_PUBLIC_*` values live at the value source, and the sync copies them to EAS. No secret lives in the repository.

## Release a build

```sh
git tag mobile-v1.0.0
git push origin mobile-v1.0.0
```

The `release` job installs the project, links the EAS project, syncs the `production` environment and runs `eas build --platform android --profile production --auto-submit --non-interactive --no-wait`. EAS builds and signs the AAB, raises the `versionCode`, and then submits it to the **internal** track with release status `completed`, so testers get it at once. The job ends when EAS has the build. Follow the build and the submission on the project's EAS dashboard, or with `pnpm exec eas build:list --platform android`.

The tag name only starts the run. It does not set the app version. Raise `version` in `apps/mobile/app.config.ts` when the store version must change.

Promote a build from internal testing to a wider track by hand in the Play Console.

## Publish an update

Every push to `main` runs the `update` job: sync the `preview` environment, then `eas update --channel preview --environment preview --platform android`. Each installed `preview` build with the same fingerprint gets the new JavaScript on its next launch. A `production` build never reads the `preview` channel.

## What an unattended agent may do

An agent working with no person at the keyboard may:

- start an EAS build of any profile,
- publish an EAS Update to the `preview` channel,
- submit a build to the Google Play internal track, which is what a `mobile-v*` tag does,
- run `pnpm mobile:env:sync`.

It never submits to the production track or any other track, never publishes to the `production` channel, never changes a store listing, and never creates, uploads or deletes a key in EAS credentials. Those steps wait for a person.

## Digital Asset Links

`/.well-known/assetlinks.json` on the web app tells Android that the app may open the site's links. It is built at build time from `config.mobile.androidPackage` and `config["mobile-eas"].androidCertFingerprints`. With no fingerprint it serves `[]`, which links nothing. A fingerprint that is not 32 hex bytes fails the web build. The file names the production package only.

## Failure modes

- **`eas init` asks which account.** The token's user belongs to more than one account. Set `owner` in `apps/mobile/app.json` to the account name, or run `eas init` once by hand and commit `app.json`.
- **The submission fails with "Only releases with status draft may be created on draft app".** The app has never had a release. Do step 6 by hand, then tag again.
- **The submission fails with a permission error.** The service account has no release permission for this app in the Play Console, or EAS holds no service account key (step 8).
- **"Version code has already been used".** The first manual upload took a `versionCode` that EAS does not know. Run `pnpm exec eas build:version:set --platform android` in `apps/mobile` and set it above the Play Console's highest one.
- **A `preview` build does not get updates.** Its fingerprint differs from the update's. Native code or the app config changed since that build. Make a new `preview` build: `pnpm exec eas build --platform android --profile preview`.
- **`mobile:env:sync` stops on a blank value.** Set the named key at the value source. The sync sent nothing.
- **The build bundles `undefined` for an `EXPO_PUBLIC_*` value.** The EAS environment has no value for it. Run the sync for that environment.

## Remove it

`saasaloy remove mobile-eas` deletes the module's files, its rows, the `expo-updates` and `eas-cli` dependencies and the `mobile:env:sync` script. Run `pnpm install` afterwards. A file the project changed stays: `apps/mobile/app.json` after `eas init` is one. The EAS project, its credentials and the Play Console app stay in those consoles.

## Next

Run `saasaloy-mobile` to change the app itself, and `saasaloy-env` to set the values the sync reads.
