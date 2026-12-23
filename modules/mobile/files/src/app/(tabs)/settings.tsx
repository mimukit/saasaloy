import * as Application from "expo-application";
import { useState } from "react";
import { ActivityIndicator, useColorScheme, View } from "react-native";
import { Screen } from "@mobile/components/screen";
import { Button } from "@mobile/components/ui/button";
import { Text } from "@mobile/components/ui/text";
import { initialsOf } from "@mobile/lib/initials";
import { useSession } from "@mobile/lib/session";

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View className="border-border bg-card flex-row items-center justify-between rounded-xl border px-5 py-4">
      <Text className="text-card-foreground text-base font-semibold">
        {label}
      </Text>
      <Text className="text-muted-foreground text-base">{value}</Text>
    </View>
  );
}

/** The account, the app's version, and sign-out. */
export default function Settings() {
  const { session, signOut } = useSession();
  const scheme = useColorScheme();
  const [leaving, setLeaving] = useState(false);

  const version = `${Application.nativeApplicationVersion ?? "dev"} (build ${
    Application.nativeBuildVersion ?? "dev"
  })`;

  async function leave() {
    setLeaving(true);
    await signOut();
  }

  return (
    <Screen>
      <Text className="text-foreground text-3xl font-bold">Settings</Text>
      {session ? (
        <View className="border-border bg-card flex-row items-center gap-4 rounded-xl border p-4">
          <View className="bg-muted size-14 items-center justify-center rounded-full">
            <Text className="text-foreground text-lg font-semibold">
              {initialsOf(session.user.name)}
            </Text>
          </View>
          <View className="flex-1 gap-1">
            <Text className="text-card-foreground text-lg font-semibold">
              {session.user.name}
            </Text>
            <Text className="text-muted-foreground text-sm">
              {session.user.email}
            </Text>
          </View>
        </View>
      ) : null}
      <Row
        label="Appearance"
        value={scheme === "dark" ? "System (dark)" : "System (light)"}
      />
      <Row label="About" value={version} />
      <View className="pt-6">
        <Button
          variant="destructive"
          size="lg"
          className="h-12 rounded-lg sm:h-12"
          aria-busy={leaving}
          disabled={leaving}
          onPress={leave}
        >
          {leaving ? (
            <ActivityIndicator size="small" className="text-destructive" />
          ) : null}
          <Text>Sign out</Text>
        </Button>
      </View>
    </Screen>
  );
}
