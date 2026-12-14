import "@/augmentations/mmkv";
import "react-native-reanimated";
import NetInfo from "@react-native-community/netinfo";
import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { Stack, useSegments } from "expo-router";
import { DarkTheme, ThemeProvider } from "expo-router/react-navigation";
import * as SplashScreen from "expo-splash-screen";
import { Provider } from "jotai";
import { useEffect } from "react";
import { I18nextProvider } from "react-i18next";
import { SystemBars } from "react-native-edge-to-edge";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { Toaster } from "sonner-native";
import i18n from "@/i18n";
import { useSettings } from "@/utils/atoms/settings";
import { store } from "@/utils/store";

SplashScreen.preventAutoHideAsync().catch(console.error);
onlineManager.setEventListener((setOnline) =>
  NetInfo.addEventListener((state) => setOnline(Boolean(state.isConnected))),
);
const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, gcTime: 86400000 } },
});
export const unstable_settings = { anchor: "(auth)/(tabs)" };
export { RouteErrorBoundary as ErrorBoundary } from "@/components/RouteErrorBoundary";

function Layout() {
  useSettings();
  const segments = useSegments();
  const playing = segments.includes("player");
  useEffect(() => {
    SplashScreen.hideAsync().catch(console.error);
  }, []);
  return (
    <ThemeProvider value={DarkTheme}>
      <SystemBars style='light' hidden={playing} />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: "#0e0e10" },
        }}
      >
        <Stack.Screen name='(auth)/(tabs)' options={{ animation: "none" }} />
        <Stack.Screen
          name='(auth)/player'
          options={{
            presentation: "fullScreenModal",
            animation: "fade",
            gestureEnabled: false,
          }}
        />
      </Stack>
      <Toaster />
    </ThemeProvider>
  );
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <Provider store={store}>
        <QueryClientProvider client={queryClient}>
          <I18nextProvider i18n={i18n}>
            <Layout />
          </I18nextProvider>
        </QueryClientProvider>
      </Provider>
    </GestureHandlerRootView>
  );
}
