import type * as React from "react";
import { cn } from "@mobile/lib/utils";
import { Root as LabelRoot, Text as LabelText } from "@rn-primitives/label";
import { Platform } from "react-native";

function Label({
  className,
  onPress,
  onLongPress,
  onPressIn,
  onPressOut,
  disabled,
  ...props
}: React.ComponentProps<typeof LabelText>) {
  return (
    <LabelRoot
      className={cn(
        "flex flex-row items-center gap-2 select-none",
        Platform.select({
          web: "cursor-default leading-none group-data-[disabled=true]:pointer-events-none group-data-[disabled=true]:opacity-50 peer-disabled:cursor-not-allowed peer-disabled:opacity-50",
        }),
        disabled && "opacity-50"
      )}
      onPress={onPress}
      onLongPress={onLongPress}
      onPressIn={onPressIn}
      onPressOut={onPressOut}
      disabled={disabled}
    >
      <LabelText
        className={cn(
          "text-foreground text-sm font-medium",
          Platform.select({ web: "leading-none" }),
          className
        )}
        {...props}
      />
    </LabelRoot>
  );
}

export { Label };
