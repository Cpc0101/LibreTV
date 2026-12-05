import { useLocalSearchParams } from "expo-router";
import { View } from "react-native";
import { MpvPlayerView } from "@/modules";

export default function LibreTVPlayer() {
  const params = useLocalSearchParams<{ url?: string; title?: string }>();
  const url = typeof params.url === "string" ? params.url : "";
  const title = typeof params.title === "string" ? params.title : "";
  return (
    <View style={{ flex: 1, backgroundColor: "black" }}>
      <MpvPlayerView
        source={{ url, autoplay: true }}
        nowPlayingMetadata={{ title }}
        backgroundPlayback
        style={{ flex: 1 }}
      />
    </View>
  );
}
