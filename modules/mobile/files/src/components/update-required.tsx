import * as Application from "expo-application";
import { Linking, Platform, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Icon } from "@mobile/components/icon";
import { Button } from "@mobile/components/ui/button";
import { Text } from "@mobile/components/ui/text";
import { storeUrl } from "@mobile/lib/version-gate";

/** The screen an installed build below the api's minimum shows instead of the app. */
export function UpdateRequired() {
  const url = storeUrl(Platform.OS, Application.applicationId);
  return (
    <SafeAreaView className="bg-background flex-1 items-center justify-center gap-6 px-8">
      <Icon name="download" size={56} className="text-foreground" />
      <View className="items-center gap-3">
        <Text className="text-foreground text-3xl font-bold">
          Update required
        </Text>
        <Text className="text-muted-foreground text-center text-base">
          This version of the app is no longer supported. Install the latest
          version to continue.
        </Text>
      </View>
      {url ? (
        <View className="w-full">
          <Button
            size="lg"
            className="h-12 rounded-lg sm:h-12"
            onPress={() => Linking.openURL(url)}
          >
            <Text>Open Play Store</Text>
          </Button>
        </View>
      ) : null}
    </SafeAreaView>
  );
}
