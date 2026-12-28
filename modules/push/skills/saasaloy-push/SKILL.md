---
name: saasaloy-push
description: Runbook for the push capability, push notifications to the phones of apps/mobile. It owns packages/push (createPush, the PushProvider contract), sendPush() in apps/api, the push_devices table, the /push/devices routes, the push.send and push.receipts queue jobs, and the app's device registration. Use when sending a push from an api route, picking or adding a push provider (PUSH_PROVIDER, push-console, push-expo), setting up Expo push with Firebase and google-services.json, debugging a phone that gets no push or gets another person's push, opening a screen from a tapped push, or removing the module.
---

# push: push notifications to the mobile app

`push` is a **capability module** (`saasaloy:capability`). It depends on `api`, `auth`, `database`, `logger`, `queue` and `validators`, which `add` resolves and installs first. It needs one push provider, and `queue` needs one queue provider.

An api route calls `sendPush`, or `notify` when the `notification` module is installed. That queues one job. The job reads the user's phones, and hands the push to the provider that `PUSH_PROVIDER` names. With the `mobile` module installed, the app registers its phone on each launch and forgets it at sign-out.

## What it installs

| File | What it holds |
|---|---|
| `packages/push/src/provider.ts` | the `PushProvider` contract and `PushError` |
| `packages/push/src/define.ts`, `index.ts` | provider selection, the message check, `createPush(env)` |
| `packages/db/src/schema/push-devices.ts` | the `push_devices` table |
| `packages/db/src/repositories/push-devices.ts` | every query the table takes |
| `packages/validators/src/push.ts` | the request shapes of the two routes |
| `packages/queue/src/jobs/push.ts` | the `push.send` and `push.receipts` jobs |
| `apps/api/src/lib/send-push.ts` | `sendPush()`, the one function your routes call |
| `apps/api/src/lib/push-delivery.ts` | what the two jobs do |
| `apps/api/src/lib/push-jobs.ts` | `pushHandlers()`, which gives the jobs their database and provider |
| `apps/api/src/routes/push.ts` | `POST /push/devices` and `DELETE /push/devices/:id` |
| `apps/mobile/src/lib/push.ts`, `push-registrar.ts`, `push-target.ts` | the phone's registration, and what a tap opens. Only with `mobile` |
| `apps/mobile/src/lib/push-config.ts` | the `expo-notifications` config plugin and the Firebase file. Only with `mobile` |
| `apps/mobile/src/components/push-extension.tsx` | the session extension that drives them. Only with `mobile` |

After `add`, run `pnpm db:generate`, read the migration, and apply it with your driver's command.

## Providers

`PUSH_PROVIDER` is required and has no default. An unset or unknown value throws.

| Provider | `PUSH_PROVIDER` | Use |
|---|---|---|
| `push-console` | `console` | Development and tests. It logs the push and sends nothing. The log holds the title and body, so never select it in production. |
| `push-expo` | `expo` | The Expo Push Service, which reaches Android through FCM and iOS through APNs. |

Each row of `push_devices` stores the provider it was registered under, and a send reads only the rows of its own provider. After a provider change, each phone registers again on its next launch. No data moves.

To write another provider, use the `create-provider` rules: one file in `packages/push/src/providers/` and one entry after the spread in `packages/push/src/index.ts`.

### Prove it with the contract suite

A project with testing on has `packages/push/src/testing/contract.ts`, the cases every `push` provider passes. Call it from a test file beside your provider:

```ts
// packages/push/src/providers/mine.contract.test.ts
import { pushContract } from "../testing/contract";
import { mine } from "./mine";

pushContract("mine", () => mine(), {
  env: () => ({ MINE_API_KEY: "test" }),
  needsEnv: true,
  http: {
    accepted: { body: { ids: ["1", "2"] } },
    worker: {
      make: (exports: { mine: typeof mine }) => exports.mine(),
      module: new URL("mine.ts", import.meta.url),
    },
  },
});
```

`accepted` is the reply your vendor gives to a push it takes for two phones, copied from its docs. The suite answers every request with it, so nothing reaches the vendor. Add these as you know them: `failures` for a refused request, `refused` for a reply that takes the first phone and refuses the second, and `http.receipts` when your provider has `receipts()`. Set `to` when the vendor checks the format of a token.

The cases under "in the Workers runtime" run your file in `workerd` through `@repo/workers-testing`. Workers throw on `redirect: "error"`, and they follow a 3xx to another host with your key and the tokens unless you set `redirect: "manual"` and refuse the 3xx. `make` is copied into the Worker, so it may use its argument and nothing else from your file.

`liveKeys` names the env keys that reach the real vendor. That one case shows a real push, and it runs only when each key and `CONTRACT_PUSH_TOKEN` are set in the shell. `push-expo` lists no key, because Expo needs none by default. With testing off, run `saasaloy testing tests-after` to get the file.

## Send a push from a route

With `notification` installed, call `notify`. It saves the message, skips a category the user turned off, and queues the push itself. Call `sendPush` only for a push that belongs in no list:

```ts
import { withDb } from "@repo/db/client";
import { sendPush } from "../lib/send-push";

await withDb(c, (db) =>
  sendPush(db, {
    userId: order.userId,
    title: "Your order shipped",
    body: "It arrives on Tuesday.",
    url: "/orders/42",
  })
);
```

| Field | Rule |
|---|---|
| `userId` | the user whose phones get it |
| `title` | trimmed. A blank title throws. Cut at 100 characters. |
| `body` | optional. Cut at 500 characters. |
| `url` | the mobile app screen a tap opens. It must start with `/` and not with `//`. A full URL throws. |
| `data` | optional text values for the app. The keys `url` and `recipientId` are taken. |
| `id` | names the push. Defaults to a random id. |

It answers `{ queued: true }`, or `{ queued: false, reason }` with `no_device` when the user has no phone, or `failed` when the database or the queue refused. A failure is logged and never thrown. Inside a transaction, a failed query still ends your transaction.

- **`sendPush` does not check an opt-out.** Check your own rule first, or use `notify`.
- **Call it after the commit.** A push cannot be rolled back.
- **Put no secret in it.** The text passes through Expo and Google or Apple, and shows on a locked screen.

## Who gets a push

These rules keep one person's notifications off another person's phone. Tests in `push-delivery.test.ts`, `push.test.ts` and `push-registrar.test.ts` hold each one. Do not weaken them.

- **A phone belongs to the user who signed in last.** The token is unique, and registering it moves the row.
- **The end of a session ends the pushes.** `session_id` cascades from `sessions`, so a sign-out, a revoked session and a ban delete the row.
- **The phone makes the row's id, one for each sign-in, and saves it before it registers.** So a lost answer never leaves a row that the phone cannot delete.
- **The queue message names the user, not the tokens.** The job reads the phones when it runs.
- **The app checks `recipientId`.** It hides a push, and ignores a tap, when that is not the signed-in user.
- **A dead phone is deleted.** When Expo answers `DeviceNotRegistered`, in the send or in the receipt, the row goes. A phone that registered again after that send keeps its row.

Two gaps remain, and no server can close them:

- A phone that signs out with no network can show pushes until the app next opens with a network. The app then deletes the row, with no session needed.
- A push that Expo took before a sign-out can still arrive on a phone that was offline. Expo holds a push for 4 hours at most.

## Open a screen from a tap

The push's `data.url` is an Expo Router path. `push-extension.tsx` waits for the session, checks the recipient, and navigates. A tap also works when it starts the app. A path with no screen shows Expo Router's not-found page, so send a path that is a file under `apps/mobile/src/app/`.

With `mobile-webview` and its web session, the app shows `apps/app`, so a tap opens a path of `apps/app` in place of a native screen. The app takes `data.href`, which `notify` fills from the notification, and falls back to `data.url`. The page opens the path, marks the notification read, and registers the phone with its own session. From your own route, pass a path of `apps/app` as `url`.

## Set up Expo push

You need a person, a browser, and the accounts of the `saasaloy-mobile-eas` skill, steps 1 to 3. Expo Go cannot receive a push, so use a development, preview or production build.

1. In the [Firebase console](https://console.firebase.google.com/), create a project.
2. Add an Android app for each package you build: the `androidPackage` of the `mobile` config section, and the same with `.dev` and `.preview`.
3. Download `google-services.json` after you added the last one. It then lists every package. Save it as `apps/mobile/google-services.json` and commit it. It holds ids and an API key that is limited to your packages, and no private key.
4. In the Firebase console, open Project settings, Service accounts, and generate a new private key. Do not put this file in the repository.
5. In `apps/mobile`, run `pnpm exec eas credentials --platform android`. Pick the build profile, then Google Service Account, then the key for push notifications (FCM V1), and upload the file. Repeat it for each package. Delete the file from your disk.
6. Make a new build. The Firebase file is native configuration, so an EAS Update does not deliver it.
7. Set `PUSH_PROVIDER=expo` at the value source for the api.
8. In the Expo dashboard, create an access token of a robot user, and set it as `EXPO_ACCESS_TOKEN` for the api. Deploy the api. Then turn on enhanced push security for the project. Without that setting, anyone who learns a push token can push to that phone.

`EXPO_PUSH_URL` stays unset. It exists to point the provider at a test host.

## Errors

`createPush(env).send()` throws one error type, `PushError`, with a stable `code`, an honest `retryable` and the vendor's own `providerCode`. A refused phone is a ticket in the answer, not a throw.

| `code` | Meaning | What happens |
|---|---|---|
| `unregistered` | the phone takes no more pushes | the row is deleted |
| `rate_limited` | the vendor asked for a pause | a refused request goes again later. For one phone (`MessageRateExceeded`) it is logged, and that push is lost |
| `account_error` | the vendor account or its keys are wrong: `UNAUTHORIZED`, `InvalidCredentials`, `MismatchSenderId` | logged. An operator must act |
| `too_large` | the payload is over 4 KiB | logged. Send less `data` |
| `invalid_message` | no phone, a blank title or a blank id | a bug in the caller |
| `provider_error` | anything else | a network error and a 5xx go again; the rest is logged |

A job that fails for good goes to the dead-letter queue, with the title and body in it.

## Failure modes

- **No phone gets a push, and `push_devices` is empty.** The app has no token. Look for `push: this phone has no push token` in the Metro log. The build has no EAS project id (run `eas init`), or no `google-services.json`, or the person refused the permission.
- **The person refused the permission.** The app asks once. They turn it on in the phone's settings, and the next launch registers the phone.
- **The row exists and nothing arrives.** Search the api log for `push:`. `MismatchSenderId` means that the FCM key in EAS belongs to another Firebase project than `google-services.json`. `InvalidCredentials` means that EAS has no FCM key.
- **`UNAUTHORIZED` on every send.** Enhanced push security is on, and `EXPO_ACCESS_TOKEN` is blank or wrong.
- **`A push job ran before apps/api registered its runner`.** `apps/api/src/worker.ts` lost `pushHandlers()` from its `handlers`.
- **A dead phone keeps its row.** Under `queue-memory` the receipt check runs at once, before Expo has an answer. Use `queue-cloudflare`.

## What `remove` leaves behind

`saasaloy remove push` deletes the files it wrote and takes out its table rows and the `expo-notifications` dependency of `apps/mobile`. It leaves these for you:

- The `push_devices` table. Run `pnpm db:generate`, read the drop migration, and apply it only when you want the rows gone.
- Every `sendPush()` call in your own routes. Search `apps/api` for `lib/send-push` before you remove the module.
- `apps/mobile/google-services.json`, the FCM key in EAS credentials, and the Firebase project.
- `PUSH_PROVIDER` at the value source.

Run `pnpm install`, then make a new app build: the native code changed.

## Next

Run `saasaloy-notification` to send a message that also stays in a list, `saasaloy-queue` to see a job that failed, and `saasaloy-mobile-eas` to make the build that receives pushes.
