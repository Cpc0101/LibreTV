import { useEffect, useRef, useState } from "react";
import { Keyboard, Platform, Pressable, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Text } from "@/components/common/Text";
import { Purchase } from "@/components/home/Purchase";
import { Poster } from "@/components/libretv/Poster";
import useRouter from "@/hooks/useAppRouter";
import {
  type LibreSource,
  type LibreVideo,
  fetchSources,
  readMembership,
  resolvePlaybackUrl,
  searchSource,
} from "@/utils/libretv";
import { storage } from "@/utils/mmkv";

export default function SearchPage() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [keyboard, setKeyboard] = useState(0);
  useEffect(() => {
    const showEvent = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const show = Keyboard.addListener(showEvent, (event) => setKeyboard(event.endCoordinates.height));
    const hide = Keyboard.addListener(hideEvent, () => setKeyboard(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  const [keyword, setKeyword] = useState("");
  const [results, setResults] = useState<LibreVideo[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("输入片名，向服务器片源查询");
  const [queried, setQueried] = useState("");
  const [buying, setBuying] = useState(false);
  const generation = useRef(0);

  const search = async () => {
    const text = keyword.trim();
    if (!text) return;
    const gen = ++generation.current;
    setBusy(true);
    setQueried(text);
    setResults([]);
    setNotice(`正在查询服务器片源「${text}」`);
    let sources: LibreSource[] = [];
    try {
      sources = await fetchSources();
    } catch (e) {
      if (gen !== generation.current) return;
      setNotice(e instanceof Error ? e.message : "加载失败");
      setBusy(false);
      return;
    }
    if (gen !== generation.current) return;
    if (!sources.length) {
      setNotice("服务器没有下发播放源");
      setBusy(false);
      return;
    }
    let count = 0;
    await Promise.all(
      sources.map(async (source) => {
        const videos = await searchSource(source, text);
        if (gen !== generation.current || !videos.length) return;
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
    if (gen !== generation.current) return;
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
      setNotice("这部暂时不能播放");
      return;
    }
    router.push({ pathname: "/(auth)/player/libretv", params: { url, title: video.name } });
  };

  return (
    <View style={{ flex: 1, backgroundColor: "#0e0e10", paddingTop: insets.top + 8, paddingBottom: keyboard }}>
    <Text style={{ color: "white", fontSize: 28, fontWeight: "700", marginHorizontal: 16 }}>搜索</Text>
    <TextInput
      value={keyword}
      onChangeText={setKeyword}
      onSubmitEditing={search}
      placeholder="搜片名"
      placeholderTextColor="#777"
      returnKeyType="search"
      style={{ marginHorizontal: 16, marginTop: 12, backgroundColor: "#1c1c1f", color: "white", borderRadius: 12, padding: 14 }}
    />
    <Pressable
      onPress={search}
      style={{ marginHorizontal: 16, marginTop: 12, backgroundColor: "#fff", borderRadius: 12, paddingVertical: 12, alignItems: "center" }}
    >
      <Text style={{ color: "#111", fontWeight: "700" }}>{busy ? "查询中…" : "搜索"}</Text>
    </Pressable>
    <Text style={{ color: queried && !results.length && !busy ? "#f66" : "#aaa", marginHorizontal: 16, marginVertical: 12 }}>{notice}</Text>
    <ScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
        {results.map((video) => (
          <Poster
            key={`${video.sourceKey}-${video.id}`}
            video={video}
            caption={video.sourceName}
            onPress={() => open(video)}
          />
        ))}
      </View>
    </ScrollView>
    {buying ? <Purchase onClose={() => setBuying(false)} onPaid={() => setBuying(false)} /> : null}
    </View>
  );
}
