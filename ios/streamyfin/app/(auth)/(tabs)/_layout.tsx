import Ionicons from "@expo/vector-icons/Ionicons";
import { Redirect, Tabs, useSegments } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

export const unstable_settings = { anchor: "(home)" };

export default function TabLayout() {
  const segments = useSegments();
  const insets = useSafeAreaInsets();
  if (segments.at(-1) === "(tabs)")
    return <Redirect href='/(auth)/(tabs)/(home)' />;
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: "#c9a0ff",
        tabBarInactiveTintColor: "#999",
        tabBarStyle: {
          backgroundColor: "#16161c",
          borderTopColor: "#292931",
          height: 56 + insets.bottom,
          paddingBottom: insets.bottom,
          paddingTop: 6,
        },
        tabBarLabelStyle: { fontSize: 12 },
        animation: "none",
      }}
    >
      <Tabs.Screen name='index' options={{ href: null }} />
      <Tabs.Screen
        name='(home)'
        options={{
          title: "首页",
          tabBarIcon: ({ color, size }) => (
            <Ionicons
              name='home-outline'
              color={typeof color === "string" ? color : "#999"}
              size={size}
            />
          ),
        }}
      />
      <Tabs.Screen
        name='(search)'
        options={{
          title: "搜索",
          tabBarIcon: ({ color, size }) => (
            <Ionicons
              name='search-outline'
              color={typeof color === "string" ? color : "#999"}
              size={size}
            />
          ),
        }}
      />
      <Tabs.Screen
        name='(mine)'
        options={{
          title: "我的",
          tabBarIcon: ({ color, size }) => (
            <Ionicons
              name='person-outline'
              color={typeof color === "string" ? color : "#999"}
              size={size}
            />
          ),
        }}
      />
    </Tabs>
  );
}
