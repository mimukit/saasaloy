import type { ReactNode } from "react";
import { Text, View } from "react-native";

/** A bordered section with a title. */
export function Card({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <View className="border-border bg-card gap-2 rounded-xl border p-5">
      <Text className="text-card-foreground text-lg font-semibold">
        {title}
      </Text>
      {children}
    </View>
  );
}

/** One label and value line inside a `Card`, with a rule above every line but the first. */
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
      <Text className="text-muted-foreground text-sm">{label}</Text>
      <Text className="text-card-foreground shrink text-right text-sm">
        {value}
      </Text>
    </View>
  );
}
