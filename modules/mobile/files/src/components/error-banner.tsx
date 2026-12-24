import { View } from "react-native";
import { Text } from "@mobile/components/ui/text";
import { Icon } from "@mobile/components/icon";

/** A form-level error, such as a refused sign-in. */
export function ErrorBanner({ message }: { message: string }) {
  return (
    <View
      accessibilityRole="alert"
      className="border-destructive bg-destructive/10 flex-row items-center gap-3 rounded-lg border px-4 py-3"
    >
      <Icon name="alert-circle" size={18} className="text-destructive" />
      <Text className="text-destructive flex-1 text-sm">{message}</Text>
    </View>
  );
}
