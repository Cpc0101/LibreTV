import { useState } from "react";
import { Pressable, ScrollView, TextInput, View } from "react-native";
import { Image } from "expo-image";
import { Text } from "@/components/common/Text";
import useRouter from "@/hooks/useAppRouter";
import { type LibreVideo, fetchSources, firstPlayableUrl, latestFrom } from "@/utils/libretv";
import { storage } from "@/utils/mmkv";

export default function SearchPage() {
  const router = useRouter();
  const [keyword, setKeyword] = useState("");
  const [results, setResults] = useState<LibreVideo[]>([]);
  const [busy, setBusy] = useState(false);

  const search = async () => {
    const text = keyword.trim();
    if (!text) return;
    setBusy(true);
    const sources = await fetchSources();
    const found: LibreVideo[] = [];
    await Promise.all(
      sources.map(async (source) => {
        const videos = await latestFrom(source);
        for (const video of videos) {
          if (video.name.includes(text)) found.push(video);
        }
      }),
    );
    setResults(found);
    setBusy(false);
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: "#0e0e10" }} contentContainerStyle={{ padding: 16, paddingTop: 72 }}>
      <TextInput
        value={keyword}
        onChangeText={setKeyword}
        onSubmitEditing={search}
        placeholder="搜片名"
        placeholderTextColor="#777"
        style={{ backgroundColor: "#1c1c1f", color: "white", borderRadius: 12, padding: 14 }}
      />
      <Text style={{ color: "#aaa", marginVertical: 12 }}>{busy ? "搜索中…" : "在已加载的片源里查找"}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
        {results.map((video) => (
          <Pressable
            key={`${video.sourceKey}-${video.id}`}
            style={{ width: 122, marginRight: 12, marginBottom: 16 }}
            onPress={() => {
              if (storage.getString("libretvMember") !== "1") return;
              const url = firstPlayableUrl(video.playUrl);
              if (!url) return;
              router.push({ pathname: "/(auth)/player/libretv", params: { url, title: video.name } });
            }}
          >
            <Image source={{ uri: video.pic }} style={{ width: 122, height: 174, borderRadius: 12, backgroundColor: "#222" }} />
            <Text numberOfLines={2} style={{ color: "white", marginTop: 6 }}>{video.name}</Text>
          </Pressable>
        ))}
      </View>
    </ScrollView>
  );
}
