import "../../global.css";

import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useColorScheme, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { VersionGate } from "@mobile/components/version-gate";
import { SessionProvider, useSession } from "@mobile/lib/session";
import {
  beforeSignOut,
  SESSION_EXTENSIONS,
} from "@mobile/lib/session-extensions";

// The root of the app. `brand.css` keys its dark tokens to a `.dark` class, so the root
// view carries that class while the device is in dark mode.

function Routes() {
  const { status } = useSession();
  if (status === "loading") {
    return <View className="bg-background flex-1" />;
  }
  const signedIn = status === "signed-in";
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Protected guard={signedIn}>
        <Stack.Screen name="(tabs)" />
      </Stack.Protected>
      <Stack.Protected guard={!signedIn}>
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

export default function RootLayout() {
  const scheme = useColorScheme();
  return (
    <SafeAreaProvider>
      <View
        className={
          scheme === "dark"
            ? "dark bg-background flex-1"
            : "bg-background flex-1"
        }
      >
        {/* oxlint-disable-next-line react/style-prop-object -- expo-status-bar's `style` is a string, not a style object. */}
        <StatusBar style="auto" />
        <VersionGate>
          <SessionProvider beforeSignOut={beforeSignOut}>
            <Routes />
            <SessionExtensions />
          </SessionProvider>
        </VersionGate>
      </View>
    </SafeAreaProvider>
  );
}
