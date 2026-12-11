import { View } from "react-native";

/** A grey placeholder bar the size of the text it stands for. */
export function Skeleton({ className }: { className: string }) {
  return <View className={`bg-muted rounded-md ${className}`} />;
}
