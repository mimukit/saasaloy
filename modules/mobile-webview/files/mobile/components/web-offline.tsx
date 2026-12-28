import { View } from "react-native";
import { Icon } from "@mobile/components/icon";
import { Button } from "@mobile/components/ui/button";
import { Text } from "@mobile/components/ui/text";

/** Covers the WebView when the page did not load. */
export function WebOffline({ onRetry }: { onRetry: () => void }) {
  return (
    <View className="bg-background absolute inset-0 items-center justify-center gap-6 px-8">
      <Icon name="wifi-off" size={56} className="text-foreground" />
      <View className="items-center gap-3">
        <Text className="text-foreground text-3xl font-bold">No internet</Text>
        <Text className="text-muted-foreground text-center text-base">
          Check your connection and try again.
        </Text>
      </View>
      <View className="w-full">
        <Button size="lg" className="h-12 rounded-lg sm:h-12" onPress={onRetry}>
          <Text>Try again</Text>
        </Button>
      </View>
    </View>
  );
}
