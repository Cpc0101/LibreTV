import { useState } from "react";
import { Pressable, ScrollView, TextInput, View } from "react-native";
import { Image } from "expo-image";
import { Text } from "@/components/common/Text";
import { Purchase } from "@/components/home/Purchase";
import useRouter from "@/hooks/useAppRouter";
import {
  type LibreSource,
  type LibreVideo,
  fetchSources,
  posterUri,
  readMembership,
  resolvePlaybackUrl,
  searchSource,
} from "@/utils/libretv";
import { storage } from "@/utils/mmkv";

export default function SearchPage() {
  const router = useRouter();
  const [keyword, setKeyword] = useState("");
  const [results, setResults] = useState<LibreVideo[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("输入片名，向服务器片源查询");
  const [queried, setQueried] = useState("");
  const [buying, setBuying] = useState(false);

  const search = async () => {
    const text = keyword.trim();
    if (!text) return;
    setBusy(true);
    setQueried(text);
    setResults([]);
    setNotice(`正在查询服务器片源「${text}」`);
    let sources: LibreSource[] = [];
    try {
      sources = await fetchSources();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "加载失败");
      setBusy(false);
      return;
    }
    if (!sources.length) {
      setNotice("服务器没有下发播放源");
      setBusy(false);
      return;
    }
    let count = 0;
    await Promise.all(
      sources.map(async (source) => {
        const videos = await searchSource(source, text);
        if (!videos.length) return;
        count += videos.length;
        setBusy(false);
        setNotice(`服务器片源返回 ${count} 条`);
        setResults((current) => {
          const next = [...current];
          for (const video of videos) {
            if (next.some((item) => item.sourceKey === video.sourceKey && item.id === video.id)) continue;
            next.push(video);
          }
          return next;
        });
      }),
    );
    setNotice(count ? `服务器片源返回 ${count} 条` : `播放源里没有找到「${text}」`);
    setBusy(false);
  };

  const open = async (video: LibreVideo) => {
    const token = storage.getString("libretvToken") || storage.getString("token") || "";
    if (!token) {
      router.replace("/login");
      return;
    }
    const gate = await readMembership();
    if (!gate.memberActive) {
      setBuying(true);
      return;
    }
    const url = await resolvePlaybackUrl(video.playUrl);
    if (!url) {
      setNotice("这部没有可播放的 m3u8");
      return;
    }
    router.push({ pathname: "/(auth)/player/libretv", params: { url, title: video.name } });
  };

  return (
    <View style={{ flex: 1, backgroundColor: "#0e0e10" }}>
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16, paddingTop: 72 }}>
      <TextInput
        value={keyword}
        onChangeText={setKeyword}
        onSubmitEditing={search}
        placeholder="搜片名"
        placeholderTextColor="#777"
        returnKeyType="search"
        style={{ backgroundColor: "#1c1c1f", color: "white", borderRadius: 12, padding: 14 }}
      />
      <Pressable
        onPress={search}
        style={{ marginTop: 12, backgroundColor: "#fff", borderRadius: 12, paddingVertical: 12, alignItems: "center" }}
      >
        <Text style={{ color: "#111", fontWeight: "700" }}>{busy ? "查询中…" : "搜索"}</Text>
      </Pressable>
      <Text style={{ color: queried && !results.length && !busy ? "#f66" : "#aaa", marginVertical: 12 }}>{notice}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
        {results.map((video) => (
          <Pressable
            key={`${video.sourceKey}-${video.id}`}
            style={{ width: 122, marginRight: 12, marginBottom: 16 }}
            onPress={() => open(video)}
          >
            <Image
              source={posterUri(video.pic) ? { uri: posterUri(video.pic) } : undefined}
              style={{ width: 122, height: 174, borderRadius: 12, backgroundColor: "#222" }}
            />
            <Text numberOfLines={2} style={{ color: "white", marginTop: 6 }}>{video.name}</Text>
            <Text numberOfLines={1} style={{ color: "#888", marginTop: 2 }}>{video.sourceName}</Text>
          </Pressable>
        ))}
      </View>
    </ScrollView>
    {buying ? <Purchase onClose={() => setBuying(false)} onPaid={() => setBuying(false)} /> : null}
    </View>
  );
}
