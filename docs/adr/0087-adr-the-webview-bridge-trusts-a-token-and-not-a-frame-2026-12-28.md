# 0087: The WebView bridge trusts an origin and a token, not a frame flag

`mobile-webview` shows `apps/app` in a WebView and lets a page call native handlers. A handler can open the camera or read the location, so only the project's own page may call one. Issue [#496](https://github.com/mimukit/saasaloy/issues/496) asked the app to ignore a message from a frame that is not the main one. `react-native-webview` 14.0.1 does not report that on Android.

**A message counts when it comes from exactly the `apps/app` origin and carries a token that only the main frame can hold.** The page sends `hello`. The app answers with `injectJavaScript`, which runs in the main frame only, and the injected script checks `location.origin` before it hands the token over. Every call then carries the token.

## Status

accepted. Extends [ADR 0081](0081-adr-the-mobile-app-runs-on-expo-58-nativewind-5-and-the-better-auth-expo-plugin-2026-12-11.md). Plan [0144](../plans/0144-plan-mobile-webview-2026-12-28.md) changes the "no WebView wrapper" non-goal of plan 0137 for this one opt-in module.

## What the library reports

Read in the source of 14.0.1 on 2026-12-28:

- **Android, web message listener.** `RNCWebView.java` receives the sender's origin and `isMainFrame`. It passes the origin on as `url` and drops the flag. The listener accepts every origin.
- **Android, old WebView.** The library falls back to `addJavascriptInterface` and reports the top page's address for every frame. An iframe of another site then looks like the allowed origin.
- **iOS.** `RNCWebViewImpl.m` reports the address of the sending frame, with no main-frame flag.
- **`originWhitelist`.** `WebViewShared.tsx` turns an entry into a regular expression with no end anchor, so `https://app.x.com` admits `https://app.x.com.evil.example`. The module allows every origin there and decides in `navigation.ts` with a parsed origin.

## Considered Options

- **The origin alone.** Rejected. It is wrong on an old Android WebView.
- **The token through `injectedJavaScriptObject` or `injectedJavaScriptBeforeContentLoaded`.** Rejected. The library documents the first as visible to every frame. The second runs on `onPageStarted` on Android, which races with the page's own scripts.
- **A new token for each page load.** Rejected. Android raises the same load event for a `pushState` navigation, so a single-page app would lose its token on every link. A new WebView gets a new token.
- **A patched library that reports `isMainFrame`.** Rejected. Every project would carry the patch.

## Consequences

- An iframe on the `apps/app` origin can read the token from its parent. It is the project's own code and already has the page's full rights.
- Any script on a page of `apps/app` can call every handler, as it can call the api. A handler never returns a secret.
- A page on a listed `navigationOrigins` origin gets no token, and neither does a page that a late navigation answer let in.
- An update of `react-native-webview` checks these four points again.
