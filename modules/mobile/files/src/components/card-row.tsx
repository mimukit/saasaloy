import { View } from "react-native";
import { Text } from "@mobile/components/ui/text";

/** One label and value line inside a `CardContent`, with a rule above every line but the first. */
export function CardRow({
  label,
  value,
  first = false,
}: {
  label: string;
  value: string;
  first?: boolean;
}) {
  return (
    <View
      className={`flex-row justify-between gap-4 py-2 ${first ? "" : "border-border border-t"}`}
    >
      <Text variant="muted">{label}</Text>
      <Text className="shrink text-right text-sm">{value}</Text>
    </View>
  );
}
