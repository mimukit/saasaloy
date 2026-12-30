import { config } from "@repo/config";
import { randomUUID } from "expo-crypto";
import { useFocusEffect } from "expo-router";
import {
  useCallback,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  BackHandler,
  KeyboardAvoidingView,
  Linking,
  Platform,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import type { WebViewNavigation } from "react-native-webview";
import { WebLoading } from "@mobile/components/web-loading";
import { WebOffline } from "@mobile/components/web-offline";
import { createBridge, replyScript } from "@mobile/lib/webview/bridge";
import { bridgeHandlers } from "@mobile/lib/webview/handlers";
import {
  chooseNavigation,
  chooseRequest,
  pageUrl,
} from "@mobile/lib/webview/navigation";
import { links } from "@mobile/lib/webview/links";
import { pageSession } from "@mobile/lib/webview/page-session";
import { webOrigin } from "@mobile/lib/webview/web-env";

// `apps/app` in a WebView. The rules are in `src/lib/webview/navigation.ts` and `bridge.ts`;
// this file connects them to react-native-webview.

const RULES = {
  navigationOrigins: config["mobile-webview"].navigationOrigins,
  origin: webOrigin,
};

/** Every address reaches `chooseNavigation`. The library's own list matches by prefix. */
const EVERY_ORIGIN = ["*"];

function openOutside(url: string): void {
  // A phone with no app for the address stays on the page.
  Linking.openURL(url).catch(() => null);
}

function WebPageView({
  uri,
  token,
  onRestart,
}: {
  /** The first page. */
  uri: string;
  /** The bridge token of this WebView. */
  token: string;
  /** Replace this WebView with a new one. */
  onRestart: () => void;
}) {
  // `<object>`: the library's type defaults its extra props to `undefined`, and then no prop fits.
  const webView = useRef<WebView<object>>(null);
  const canGoBack = useRef(false);
  const [status, setStatus] = useState<"loading" | "offline" | "ready">(
    "loading"
  );

  const bridge = useMemo(
    () => createBridge({ handlers: bridgeHandlers, origin: webOrigin, token }),
    [token]
  );

  async function onMessage(event: { data: string; url: string }) {
    const reply = await bridge.receive(event);
    if (reply) {
      webView.current?.injectJavaScript(replyScript(webOrigin, reply));
    }
  }

  // Only the page on the screen hears of a link, so a page under it cannot open it unseen.
  useFocusEffect(
    useCallback(() => {
      const tell = () => {
        // The name is `LINK_EVENT` of the push calls, which ship only with `push`.
        webView.current?.injectJavaScript(
          replyScript(webOrigin, { name: "link", type: "event" })
        );
      };
      if (links.waits()) {
        tell();
      }
      return links.subscribe(tell);
    }, [])
  );

  useFocusEffect(
    useCallback(() => {
      const subscription = BackHandler.addEventListener(
        "hardwareBackPress",
        () => {
          if (!canGoBack.current) {
            return false;
          }
          webView.current?.goBack();
          return true;
        }
      );
      return () => {
        subscription.remove();
      };
    }, [])
  );

  function onNavigation(event: WebViewNavigation) {
    ({ canGoBack: canGoBack.current } = event);
    // Android loads a page by itself when a form posts to it, and when the answer to
    // `onShouldStartLoadWithRequest` comes late. This is the second check.
    if (event.url !== "" && chooseNavigation(event.url, RULES) !== "inside") {
      onRestart();
    }
  }

  return (
    <>
      <WebView<object>
        ref={webView}
        source={{ uri }}
        originWhitelist={EVERY_ORIGIN}
        allowsBackForwardNavigationGestures
        webviewDebuggingEnabled={__DEV__}
        onMessage={({ nativeEvent }) => {
          void onMessage(nativeEvent);
        }}
        onShouldStartLoadWithRequest={(request) => {
          const choice = chooseRequest(request, RULES);
          if (choice === "browser") {
            openOutside(request.url);
          }
          return choice === "inside";
        }}
        onOpenWindow={({ nativeEvent: { targetUrl } }) => {
          // `target="_blank"`. A page of the app opens in place, because there are no tabs.
          const choice = chooseNavigation(targetUrl, RULES);
          if (choice === "browser") {
            openOutside(targetUrl);
          } else if (choice === "inside" && !targetUrl.startsWith("about:")) {
            webView.current?.injectJavaScript(
              `window.location.assign(${JSON.stringify(targetUrl)}); true;`
            );
          }
        }}
        onNavigationStateChange={onNavigation}
        onLoad={() => {
          setStatus("ready");
        }}
        onError={() => {
          setStatus("offline");
        }}
        onRenderProcessGone={onRestart}
        onContentProcessDidTerminate={onRestart}
      />
      {status === "loading" ? <WebLoading /> : null}
      {status === "offline" ? (
        <WebOffline
          onRetry={() => {
            setStatus("loading");
            webView.current?.reload();
          }}
        />
      ) : null}
    </>
  );
}

/**
 * Android keeps a new cookie in memory for a while, and react-native-webview writes the
 * cookies to disk only when a page has loaded. A sign-in inside a single-page app loads no
 * page, so a person who closes the app at once would be signed out. This hidden WebView loads
 * one tiny page for each sign-in. The page has the address of the app, because the library
 * first looks for a cookie there, and it comes from here, so a slow network does not delay
 * the write.
 */
function CookieSaver() {
  const user = useSyncExternalStore(pageSession.subscribe, pageSession.get);
  if (Platform.OS !== "android" || !user) {
    return null;
  }
  return (
    <View aria-hidden className="absolute h-0 w-0 overflow-hidden">
      <WebView<object>
        key={user}
        source={{ baseUrl: pageUrl(webOrigin), html: "<p></p>" }}
        javaScriptEnabled={false}
      />
    </View>
  );
}

/** The full screen WebView, inside the safe area and above the keyboard. */
export function WebPage({ path }: { path?: string }) {
  // A new token is also a new key, so it makes a new WebView on the first page. The address
  // is read once: a new one loads the page again, and going back to this screen can drop
  // `path`.
  const [view, setView] = useState(() => ({
    token: randomUUID(),
    uri: pageUrl(webOrigin, path),
  }));
  return (
    <SafeAreaView className="bg-background flex-1">
      <KeyboardAvoidingView
        // "height" does nothing here: the `flex-1` class wins over the `flex: 0` it sets.
        behavior="padding"
        className="flex-1"
      >
        <WebPageView
          key={view.token}
          token={view.token}
          uri={view.uri}
          onRestart={() => {
            setView(({ uri }) => ({ token: randomUUID(), uri }));
          }}
        />
      </KeyboardAvoidingView>
      <CookieSaver />
    </SafeAreaView>
  );
}
