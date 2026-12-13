import type { ReactNode } from "react";
import { ScrollView } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

/** A scrolling page with the safe-area insets and the page padding every screen uses. */
export function Screen({ children }: { children: ReactNode }) {
  return (
    <SafeAreaView edges={["top"]} className="bg-background flex-1">
      <ScrollView
        className="flex-1"
        contentContainerClassName="gap-4 px-5 pt-8 pb-6"
        keyboardShouldPersistTaps="handled"
      >
        {children}
      </ScrollView>
    </SafeAreaView>
  );
}
