import { ActivityIndicator, Pressable, Text } from "react-native";

const VARIANTS = {
  primary: {
    box: "bg-primary",
    text: "text-primary-foreground",
  },
  destructive: {
    box: "border border-destructive bg-background",
    text: "text-destructive",
  },
} as const;

interface ButtonProps {
  label: string;
  onPress: () => unknown;
  /** Shows a spinner and ignores presses while an action runs. */
  loading?: boolean;
  variant?: keyof typeof VARIANTS;
}

/** A full-width button. `loading` keeps the label and adds a spinner beside it. */
export function Button({
  label,
  onPress,
  loading = false,
  variant = "primary",
}: ButtonProps) {
  const styles = VARIANTS[variant];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ busy: loading, disabled: loading }}
      disabled={loading}
      onPress={onPress}
      className={`h-12 flex-row items-center justify-center gap-3 rounded-lg active:opacity-80 ${styles.box}`}
    >
      {loading ? (
        <ActivityIndicator size="small" className={styles.text} />
      ) : null}
      <Text className={`text-base font-semibold ${styles.text}`}>{label}</Text>
    </Pressable>
  );
}
