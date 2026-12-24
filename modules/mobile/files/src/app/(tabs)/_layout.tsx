import { Tabs } from "expo-router";
import { View } from "react-native";
import { Text } from "@mobile/components/ui/text";
import { Icon } from "@mobile/components/icon";
import { TABS } from "@mobile/navigation/nav";
import type { TabIcon } from "@mobile/navigation/nav";

// The signed-in tab bar. The tabs come from `src/navigation/nav.ts`. Colours come from
// brand classes on the icon, the label and the bar background, so the bar follows dark
// mode with the rest of the app. The render functions are built at module scope, so a
// render of this layout never creates a new component type.

function TabBarBackground() {
  return <View className="border-border bg-background flex-1 border-t" />;
}

function tabIcon(name: TabIcon) {
  return function TabBarIcon({ focused }: { focused: boolean }) {
    return (
      <Icon
        name={name}
        size={22}
        className={focused ? "text-foreground" : "text-muted-foreground"}
      />
    );
  };
}

function tabLabel(title: string) {
  return function TabBarLabel({ focused }: { focused: boolean }) {
    return (
      <Text
        className={
          focused
            ? "text-foreground text-xs font-semibold"
            : "text-muted-foreground text-xs"
        }
      >
        {title}
      </Text>
    );
  };
}

const SCREENS = TABS.map((tab) => ({
  name: tab.name,
  options: {
    title: tab.title,
    tabBarIcon: tabIcon(tab.icon),
    tabBarLabel: tabLabel(tab.title),
  },
}));

export default function TabsLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarStyle: { backgroundColor: "transparent", borderTopWidth: 0 },
        tabBarBackground: TabBarBackground,
      }}
    >
      {SCREENS.map((screen) => (
        <Tabs.Screen
          key={screen.name}
          name={screen.name}
          options={screen.options}
        />
      ))}
    </Tabs>
  );
}
