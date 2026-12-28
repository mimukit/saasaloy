---
name: saasaloy-mobile-webview
description: Runbook for the mobile-webview feature, which shows apps/app inside the Expo app in a WebView. Use when opening a web page in the mobile app (the /web screen and its path), calling native code from a page of apps/app (nativeApp, defineBridgeCall, handleBridgeCall, project-handlers.ts), adding a native feature such as a scanner or the phone's location with the mock-location flag, letting a payment page load inside the app (navigationOrigins), testing the WebView on a phone over the tailnet, uploading a file or taking a photo from a web page in the app, or checking the store rules for a WebView app.
---

# mobile-webview: apps/app inside the mobile app

`mobile-webview` is a **feature module**. It depends on `mobile`, `app` and `validators`. It adds a screen to `apps/mobile` that shows the project's `apps/app` in a WebView, and a bridge that lets a page ask the phone to do something.

## What it installs

| File | Lands at |
| --- | --- |
| The screen, at `/web` | `apps/mobile/src/app/web.tsx` |
| The WebView, the loading screen, the no-internet screen | `apps/mobile/src/components/web-page.tsx`, `web-loading.tsx`, `web-offline.tsx` |
| The navigation rules and the app's end of the bridge | `apps/mobile/src/lib/webview/navigation.ts`, `bridge.ts` |
| The list of handlers, and your own | `apps/mobile/src/lib/webview/handlers.ts`, `project-handlers.ts` |
| The page's end of the bridge | `apps/app/src/lib/native-app.ts` |
| The message schemas and `defineBridgeCall` | `packages/validators/src/mobile-webview.ts` |
| Who is signed in on the page: the page's report, the app's copy, and the provider for native screens | `apps/app/src/lib/webview-session.ts`, `apps/mobile/src/lib/webview/page-session.ts`, `apps/mobile/src/components/page-session-provider.tsx` |
| Push from the page, only with `push` | `apps/app/src/components/webview-push-extension.tsx`, `apps/app/src/lib/webview-push.ts`, `apps/mobile/src/lib/webview/links.ts`, `push-handlers.ts`, `packages/validators/src/mobile-webview-push.ts` |
| The `mobile-webview` config section | `packages/config/src/sections/mobile-webview.ts` |

## Who signs a person in

By default the web page does. The app opens on `apps/app`, a person signs in there, with a phone code when `auth-phone` is installed, and the native tabs, sign-in and sign-up screens are closed. The page tells the app the user's id after each sign-in and sign-out. No cookie, token, name or contact detail crosses the bridge. The version gate works as before, because it needs no session.

A native screen beside the WebView is a file under `apps/mobile/src/app/`, such as `scanner.tsx`. Open it from a handler or another native screen with `router.push("/scanner")`. In it, `useSession()` gives `status` and `userId`, `session` is `null`, and `signOut()` throws: the page holds the session, so sign out on the page. `status` is `loading` until the page has loaded. The `api` client of `mobile` has no cookie in this mode. Hand the result to the page, and let the page call the api.

A sign-out with no network fails on the page with a message, and the person stays signed in.

To keep the native sign-in and tabs, set this in `packages/config/src/project.ts`:

```ts
"mobile-webview": { session: "native" },
```

`/web` is then a screen beside the tabs, and its page has a sign-in of its own.

## Open a page

`/web` shows the home page of `apps/app`. Pass `path` for another page:

```tsx
router.push({ pathname: "/web", params: { path: "/orders" } });
```

A path that leaves `apps/app` opens the home page. The screen reads `path` once, when it opens. The WebView has its own cookies, which no native code reads.

## Call native code from a page

Three steps. None of them edits a file this module manages.

1. Declare the call in a new file, such as `packages/validators/src/scanner.ts`. Both apps import it, so the types match.

   ```ts
   import { z } from "zod";
   import { defineBridgeCall } from "./mobile-webview";

   export const openScanner = defineBridgeCall({
     name: "scanner.open",
     input: z.object({ prompt: z.string() }),
     output: z.object({ code: z.string() }),
   });
   ```

2. Answer it in `apps/mobile/src/lib/webview/project-handlers.ts`. This file is yours, and `saasaloy update` never changes it.

   ```ts
   import { openScanner } from "@repo/validators/scanner";
   import { handleBridgeCall } from "./bridge";
   import type { BridgeHandler } from "./bridge";

   export const projectHandlers: readonly BridgeHandler[] = [
     handleBridgeCall(openScanner, async ({ prompt }) => ({
       code: await scan(prompt),
     })),
   ];
   ```

3. Call it from a page of `apps/app`.

   ```ts
   import { openScanner } from "@repo/validators/scanner";
   import { nativeApp } from "@app/lib/native-app";

   if (await nativeApp.has(openScanner)) {
     const { code } = await nativeApp.call(openScanner, { prompt: "Scan the label" });
   }
   ```

Always ask `has` first. A deploy of `apps/app` reaches every phone at once, and an installed app can be older and not know the call. In a browser `has` and `isInApp` answer `false`.

`call` throws a `NativeCallError` with a `code`: `not_in_app`, `unknown_handler`, `invalid_input`, `invalid_output`, `failed`, or a code your handler chose with `throw new BridgeError("permission_denied", "…")`. The text of any other error stays on the phone.

A module adds a handler with a `mobileWebview.handlers` row, whose `from` is relative to `apps/mobile/src/lib/webview/`. A row that gives `null` offers no call, for a handler that depends on the config. Two handlers with one name stop the app at start.

When a handler's result belongs in the database, answer the page with it, and let the page call the api with its own cookie. The api must still check what it receives: a person can send any value from a browser.

## Who may use the bridge

The app answers a message only when both hold:

- It comes from exactly the origin in `EXPO_PUBLIC_APP_URL`.
- It carries the token of this WebView. The app gives the token to the main frame of that origin alone, so an iframe cannot call a handler. `nativeApp` does this for you.

A script that runs on a page of `apps/app` can call every handler, as it can call the api. Do not load a script there that you do not trust, and do not add a handler that returns a secret.

## Links and other sites

- A page of `apps/app` opens in the WebView.
- Any other web address, `mailto:`, `tel:` and `sms:` open in the phone's own app.
- Every other scheme, such as `intent:`, does nothing.

To keep a hosted page inside the app, such as a payment page that returns to `apps/app`, list its origin in `packages/config/src/project.ts`:

```ts
"mobile-webview": { navigationOrigins: ["https://pay.example"] },
```

List every origin the flow passes through. A page on the list gets no bridge. A form that posts to an origin that is not on the list sends the person back to the first page.

## Push

With `push` installed and the web session, the page takes over the two parts that need a session:

- **Registration.** While a person is signed in, each page load asks the app for the phone's id and push token, and sends them to `POST /push/devices` with the page's own cookie. The first time, the phone asks for the permission.
- **A tap.** The app goes back to the open `/web` and holds the link until the page on the screen takes it. The page opens the notification's own path of `apps/app`, and marks it read. Only the recipient can open it, and only a path of `apps/app` opens.

A sign-out on the page deletes the phone's row in the database, and the app deletes it too and clears the notifications on the phone. When the app starts and nobody is signed in on the page, it does the same. A sign-out that failed changes nothing.

With `session: "native"`, push works as `saasaloy-push` says, a tap opens a native screen, and the page is not offered the push calls. A sign-in on `/web` then never takes the phone over from the person signed in to the app.

## Files and the camera

`<input type="file">` works with no permission, and `<input capture>` opens the camera. Android 11 and later hide the camera app from an app that does not ask for it in its manifest, so `src/lib/webview/webview-config.ts` adds that entry. It is native code: an installed app gets it with a new build, never with an EAS Update.

When something in the app declares the `CAMERA` permission, such as a scanner, Android opens no camera for `<input capture>` until the person grants it, and the input shows nothing. Ask first:

```ts
import { requestCamera } from "@repo/validators/mobile-webview";

if (await nativeApp.has(requestCamera)) {
  await nativeApp.call(requestCamera, {});
}
```

Once the person has granted the camera to the app, the library lets every page and iframe in the WebView use it through `getUserMedia`. List only origins you trust in `navigationOrigins`.

## Example: the phone's location, with the mock-location flag

This module ships no location handler, because the permission shows on the store page of every app that declares it. To add one:

1. Add `expo-location` at the version Expo 58 lists: `pnpm --filter @repo/mobile add expo-location@58.0.24`, then `pnpm dedupe`. Without the second command `apps/app` can fail `pnpm typecheck` with two copies of `@types/react`.
2. Declare the call in `packages/validators/src/location.ts`.

   ```ts
   import { z } from "zod";
   import { defineBridgeCall } from "./mobile-webview";

   export const readLocation = defineBridgeCall({
     name: "location.read",
     input: z.object({}),
     output: z.object({
       accuracy: z.number().nullable(),
       latitude: z.number(),
       longitude: z.number(),
       /** Android only. `null` when the phone does not say. */
       mocked: z.boolean().nullable(),
     }),
   });
   ```

3. Answer it in `project-handlers.ts`.

   ```ts
   import { readLocation } from "@repo/validators/location";
   import * as Location from "expo-location";
   import { BridgeError, handleBridgeCall } from "./bridge";
   import type { BridgeHandler } from "./bridge";

   export const projectHandlers: readonly BridgeHandler[] = [
     handleBridgeCall(readLocation, async () => {
       const { granted } = await Location.requestForegroundPermissionsAsync();
       if (!granted) {
         throw new BridgeError("permission_denied", "Location is off for this app.");
       }
       const { coords, mocked } = await Location.getCurrentPositionAsync({
         accuracy: Location.Accuracy.High,
       });
       return {
         accuracy: coords.accuracy,
         latitude: coords.latitude,
         longitude: coords.longitude,
         mocked: mocked ?? null,
       };
     }),
   ];
   ```

4. Make a new development build, because `expo-location` is native code.

The mock flag is a hint and not a proof. A changed phone can hide it.

## Settings

| Key | Service | What it is |
| --- | --- | --- |
| `EXPO_PUBLIC_APP_URL` | `mobile` | The origin of `apps/app`. Expo inlines it at build time, so it is public. `pnpm mobile:env:sync` of `mobile-eas` sends it to EAS. |

## Run it on a phone

`react-native-webview` is native code, so make a new development build after you add this module. Then follow "Run it on a phone" in `saasaloy-mobile`, with these changes:

1. Set `DEV_HOST=<tailnet-ip>` in `packages/env/.env`, so the api accepts the origin of `apps/app`.
2. Set `EXPO_PUBLIC_APP_URL=http://<tailnet-ip>:3002`, and set `EXPO_PUBLIC_API_URL` and `PUBLIC_API_URL` to `http://<tailnet-ip>:4000`.
3. Run `pnpm env:setup`, then `pnpm dev`.

Use one host for the page and the api. With `localhost` for one and an address for the other, the browser drops the session cookie.

A page on plain `http` is not a secure context, so `navigator.geolocation`, `getUserMedia` and the clipboard do not work there. The bridge and file inputs do. To test over https, run `tailscale serve --bg --https=443 http://localhost:3002` and `tailscale serve --bg --https=8443 http://localhost:4000`, set the three addresses and `BETTER_AUTH_URL` to the `https://<machine>.<tailnet>.ts.net` ones, and add the page's origin to `CORS_ORIGINS`. Stop both with `tailscale serve reset`.

Release builds need `https://` addresses.

## Store rules

- **Google Play** bars an app whose primary purpose is to "provide a webview of a website without permission from the website owner or administrator". Your own site is yours to show. Play also bars apps with "limited functionality and content".
- **App Store** guideline 4.2 asks for more than "a repackaged website". Ship real native features before you submit to Apple.
- Digital goods need the store's own billing, inside a WebView too. See "Store billing for digital goods" in `saasaloy-mobile`.

## What `remove` leaves behind

`saasaloy remove mobile-webview` deletes the files above and takes its packages out of `apps/mobile`. It keeps `project-handlers.ts` once you changed it. Delete that file, the calls you declared in `packages/validators/src/`, each import of `@app/lib/native-app`, and any `mobile-webview` override in `packages/config/src/project.ts`, or `pnpm typecheck` fails.

## Failure modes

- **A person signs in, closes the app at once, and is signed out at the next start.** Android writes the cookie to disk when a page of `apps/app` loads and can see that cookie. After a sign-in the app loads one empty page with that address in the background for this. It takes less than a second and needs no network. The cookie must reach `apps/app`: put the app and the api on sibling subdomains and set `COOKIE_DOMAIN`, as `saasaloy-app` says.
- **A native screen shows nobody signed in while the page shows a person.** `apps/app` was deployed before this module, or `has(reportSession)` is `false`.

- **The app stays on "No internet" and the phone is online.** The phone cannot reach `EXPO_PUBLIC_APP_URL`. Open the address in the phone's browser. The screen shows for every page that does not load.
- **`has` answers `false` inside the app.** The page's origin differs from `EXPO_PUBLIC_APP_URL`, `www.` and the port included, or the installed build is older than the handler.
- **In development, a photo from the camera is gone and the page starts again.** The Vite dev server drops its connection while the camera is in front, and its client then reloads the page. A built page does not do this. To test the camera, serve `apps/app` with `pnpm build` and `pnpm preview --port 3002`.
- **`<input capture>` does nothing.** The installed build is older than `webview-config.ts`, or something in the app declares `CAMERA`. See "Files and the camera".
- **The app returns to the first page during a payment.** An origin of the payment flow is not in `navigationOrigins`.
- **`EXPO_PUBLIC_APP_URL ... missing` on launch.** Set it, run `pnpm env:setup`, and restart Metro with `--clear`.
- **`Invariant Violation: "RNCWebView" was not found`.** The installed build is older than this module. Make a new development build.

## Next

For the pages themselves, read `saasaloy-app`. For the native screens and the api client, read `saasaloy-mobile`. To ship builds, read `saasaloy-mobile-eas`.
