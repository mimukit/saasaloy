import { Text, TextInput, View } from "react-native";
import type { TextInputProps } from "react-native";

interface TextFieldProps extends TextInputProps {
  label: string;
}

/** A labelled input. Every other prop goes to the `TextInput`. */
export function TextField({ label, ...input }: TextFieldProps) {
  return (
    <View className="gap-2">
      <Text className="text-foreground text-sm font-medium">{label}</Text>
      <TextInput
        accessibilityLabel={label}
        className="border-input bg-background text-foreground focus:border-ring h-12 rounded-lg border px-4 text-base"
        {...input}
      />
    </View>
  );
}
