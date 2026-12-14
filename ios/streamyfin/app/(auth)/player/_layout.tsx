import { Stack } from "expo-router";
import { useEffect } from "react";
import { AppState } from "react-native";
import { lockAsync, OrientationLock } from "@/packages/expo-screen-orientation";

export default function Layout() {
  useEffect(() => {
    void lockAsync(OrientationLock.LANDSCAPE).catch(console.error);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active")
        void lockAsync(OrientationLock.LANDSCAPE).catch(console.error);
    });
    return () => {
      subscription.remove();
      void lockAsync(OrientationLock.PORTRAIT_UP).catch(console.error);
    };
  }, []);
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        statusBarHidden: true,
        gestureEnabled: false,
        animation: "none",
        contentStyle: { backgroundColor: "black" },
        autoHideHomeIndicator: true,
      }}
    />
  );
}
