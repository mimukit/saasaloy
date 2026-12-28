import { config } from "@repo/config";
import { ActivityIndicator, View } from "react-native";
import { Text } from "@mobile/components/ui/text";

/** What a person sees from the app's start until the web page has loaded. */
export function WebLoading() {
  return (
    <View
      aria-busy
      aria-label={`${config.app.name} is loading`}
      className="bg-background absolute inset-0 items-center justify-center gap-6"
    >
      <Text className="text-foreground text-3xl font-bold">
        {config.app.name}
      </Text>
      <ActivityIndicator size="small" className="text-muted-foreground" />
    </View>
  );
}
