import { useId } from "react";
import { View } from "react-native";
import type { TextInputProps } from "react-native";
import { Input } from "@mobile/components/ui/input";
import { Label } from "@mobile/components/ui/label";

interface TextFieldProps extends TextInputProps {
  label: string;
  /** An example value, such as `you@example.com`. Required, so no form ships a bare field. */
  placeholder: string;
}

/** A `Label` over an `Input`, as a web form pairs them. Every other prop goes to the `Input`. */
export function TextField({ label, placeholder, ...input }: TextFieldProps) {
  const id = useId();
  return (
    <View className="gap-2">
      <Label nativeID={id}>{label}</Label>
      <Input
        aria-labelledby={id}
        accessibilityLabel={label}
        placeholder={placeholder}
        className="h-12 rounded-lg px-4 sm:h-12"
        {...input}
      />
    </View>
  );
}
