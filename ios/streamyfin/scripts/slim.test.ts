import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const config = JSON.parse(read("app.json"));
const pkg = JSON.parse(read("package.json"));
const routes: string[] = JSON.parse(read("scripts/slim-routes.json"));

test("tabs redirect their index to the home screen", () => {
  const layout = read("app/(auth)/(tabs)/_layout.tsx");
  expect(layout).toContain('segments.at(-1) === "(tabs)"');
  expect(layout).toMatch(
    /<Redirect href=["']\/\(auth\)\/\(tabs\)\/\(home\)["']/,
  );
  expect(layout).toContain('anchor: "(home)"');
});

test("retains MPV video and removes the complete music feature", () => {
  expect(read("app/(auth)/player/libretv.tsx")).toContain("<MpvPlayerView");
  expect(
    existsSync(join(root, "modules/mpv-player/ios/PlayerEngine.swift")),
  ).toBe(true);
  for (const path of [
    "components/music",
    "utils/music",
    "services/PlaybackService.ts",
    "providers/MusicPlayerProvider.tsx",
    "providers/MusicSessionProvider.tsx",
    "providers/AudioStorage/index.ts",
    "modules/background-downloader",
    "modules/system-volume",
    "app/(auth)/now-playing.tsx",
    "app/(auth)/(tabs)/(libraries)",
  ]) {
    expect(existsSync(join(root, path))).toBe(false);
  }
  for (const dependency of [
    "react-native-track-player",
    "@jellyfin/sdk",
    "react-native-drax",
    "expo-secure-store",
    "@douglowder/expo-av-route-picker-view",
  ]) {
    expect(pkg.dependencies[dependency]).toBeUndefined();
  }
  expect(read("index.ts")).toBe('import "expo-router/entry";\n');
  expect(read("app/(auth)/(tabs)/_layout.tsx")).not.toMatch(
    /Music|music|libraries/,
  );
  expect(read("app/_layout.tsx")).not.toMatch(/Music|now-playing|Jellyfin/);
  expect(read("utils/atoms/settings.ts")).not.toMatch(
    /musicNormalization|audioLookahead|preferLocalAudio/,
  );
  expect(
    routes.some((route) => /music|now-playing|libraries/.test(route)),
  ).toBe(false);
});

test("removed features have neither routes nor direct dependencies", () => {
  for (const dependency of [
    "@sentry/react-native",
    "expo-camera",
    "expo-notifications",
    "expo-background-task",
    "react-native-udp",
    "react-native-qrcode-svg",
  ]) {
    expect(pkg.dependencies[dependency]).toBeUndefined();
  }
  expect(
    routes.some((route) => /syncplay|seerr|tv-|\/downloads\//.test(route)),
  ).toBe(false);
  expect(config.expo.ios.infoPlist.UIBackgroundModes).toEqual(["audio"]);
});

test("ships all subtitle fallback fonts and no download live-activity plugin", () => {
  const plugins = config.expo.plugins;
  const fonts = plugins.find(
    (plugin: unknown) => Array.isArray(plugin) && plugin[0] === "expo-font",
  )[1].ios.fonts;
  expect(fonts).toHaveLength(4);
  for (const font of fonts) expect(existsSync(join(root, font))).toBe(true);
  expect(
    plugins.some(
      (plugin: unknown) =>
        Array.isArray(plugin) &&
        plugin[0] === "./plugins/withDownloadLiveActivity.ts",
    ),
  ).toBe(false);
});
