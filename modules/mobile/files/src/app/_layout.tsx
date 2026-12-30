import "../../global.css";

import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { styled } from "nativewind";
import type { ReactNode } from "react";
import { useColorScheme, View } from "react-native";
import type { StyleProp, ViewStyle } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { VersionGate } from "@mobile/components/version-gate";
import { SessionProvider, useSession } from "@mobile/lib/session";
import { SESSION_OWNER } from "@mobile/lib/session-owner";
import {
  beforeSignOut,
  SESSION_EXTENSIONS,
} from "@mobile/lib/session-extensions";

// The root of the app. `brand.css` keys its dark tokens to a `.dark` class, so the root
// view carries that class while the device is in dark mode.

/**
 * The `will-change-*` classes stay on in both modes. `.dark` sets variables and is the
 * container of the `dark:` variant, and react-native-css wraps a view in one provider for
 * each, only while a class asks for it. Without them, a switch between light and dark mounts
 * the whole app again, and a person loses the open screen and the text in it.
 */
const ROOT_CLASS =
  "will-change-variable will-change-container bg-background flex-1";

/**
 * Takes the style and drops the press handlers that react-native-css adds to a container.
 * On a plain `View` they make the whole app one button, which takes each swipe away from a
 * WebView, so the page in it does not scroll.
 */
function RootView({
  children,
  style,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  return <View style={style}>{children}</View>;
}

const Root = styled(RootView, { className: "style" });

function Routes() {
  const { status } = useSession();
  if (SESSION_OWNER) {
    // The owner's screen loads the session, so it mounts while the status is still unknown.
    return (
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name={SESSION_OWNER.screen} />
        <Stack.Protected guard={false} redirectTo={`/${SESSION_OWNER.screen}`}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="sign-in" />
          <Stack.Screen name="sign-up" />
        </Stack.Protected>
      </Stack>
    );
  }
  if (status === "loading") {
    return <View className="bg-background flex-1" />;
  }
  const signedIn = status === "signed-in";
  // Without `redirectTo` a closed route goes to the first open one, which can be a screen a
  // module or the project added.
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Protected guard={signedIn} redirectTo="/sign-in">
        <Stack.Screen name="(tabs)" />
      </Stack.Protected>
      <Stack.Protected guard={!signedIn} redirectTo="/">
        <Stack.Screen name="sign-in" />
        <Stack.Screen name="sign-up" />
      </Stack.Protected>
    </Stack>
  );
}

/** The components of the installed modules' session extensions. They draw no screen. */
function SessionExtensions() {
  return SESSION_EXTENSIONS.map(({ Component, id }) =>
    Component ? <Component key={id} /> : null
  );
}

/** The app signs people in itself, unless an installed module owns the session. */
const Session = SESSION_OWNER?.Provider ?? SessionProvider;

export default function RootLayout() {
  const scheme = useColorScheme();
  return (
    <SafeAreaProvider>
      <Root className={scheme === "dark" ? `dark ${ROOT_CLASS}` : ROOT_CLASS}>
        {/* oxlint-disable-next-line react/style-prop-object -- expo-status-bar's `style` is a string, not a style object. */}
        <StatusBar style="auto" />
        <VersionGate>
          <Session beforeSignOut={beforeSignOut}>
            <Routes />
            <SessionExtensions />
          </Session>
        </VersionGate>
      </Root>
    </SafeAreaProvider>
  );
}
