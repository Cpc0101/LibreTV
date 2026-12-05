import { Image } from "expo-image";
import { useCallback, useEffect, useState } from "react";
import { Pressable, RefreshControl, ScrollView, View } from "react-native";
import { Text } from "@/components/common/Text";
import { Purchase } from "@/components/home/Purchase";
import useRouter from "@/hooks/useAppRouter";
import {
  type LibreSource,
  type LibreVideo,
  fetchSources,
  latestFrom,
  posterUri,
  readMembership,
  resolvePlaybackUrl,
} from "@/utils/libretv";
import { storage } from "@/utils/mmkv";

type Rail = { source: LibreSource; videos: LibreVideo[] };

function insertRail(current: Rail[], rail: Rail, order: LibreSource[]) {
  const next = current.filter((item) => item.source.key !== rail.source.key);
  next.push(rail);
  next.sort(
    (a, b) =>
      order.findIndex((source) => source.key === a.source.key) -
      order.findIndex((source) => source.key === b.source.key),
  );
  return next;
}

export function Home() {
  const router = useRouter();
  const [rails, setRails] = useState<Rail[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [buying, setBuying] = useState(false);

  const load = useCallback(async (keep: boolean) => {
    setLoading(true);
    if (!keep) setError("");
    let sources: LibreSource[] = [];
    try {
      sources = await fetchSources();
    } catch (e) {
      if (!keep) setError(e instanceof Error ? e.message : "加载失败");
      setLoading(false);
      return;
    }
    if (!sources.length) {
      if (!keep) setError("服务器没有下发播放源");
      setLoading(false);
      return;
    }
    let arrived = 0;
    await Promise.all(
      sources.map(async (source) => {
        const videos = await latestFrom(source);
        if (!videos.length) return;
        arrived += 1;
        setError("");
        setRails((current) => insertRail(current, { source, videos }, sources));
      }),
    );
    if (!arrived && !keep) setError("播放源没有在时限内响应");
    setLoading(false);
  }, []);

  useEffect(() => {
    load(false);
  }, [load]);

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
      setError("这部没有可播放的 m3u8");
      return;
    }
    router.push({
      pathname: "/(auth)/player/libretv",
      params: { url, title: video.name },
    });
  };

  const subtitle = rails.length
    ? `全部片源 · ${rails.length}${loading ? " · 还在读取" : ""}`
    : loading
      ? "正在读取播放源"
      : "没有可显示的片源";

  return (
    <View style={{ flex: 1, backgroundColor: "#0e0e10" }}>
    <ScrollView
      style={{ flex: 1 }}
      refreshControl={<RefreshControl refreshing={loading && rails.length > 0} onRefresh={() => load(true)} />}
      contentContainerStyle={{ paddingTop: 64, paddingBottom: 40 }}
    >
      <Text style={{ color: "white", fontSize: 28, fontWeight: "700", marginHorizontal: 16 }}>
        首页
      </Text>
      <Text style={{ color: "#aaa", marginHorizontal: 16, marginBottom: 16 }}>
        {subtitle}
      </Text>
      {loading && !rails.length ? (
        <Text style={{ color: "#aaa", margin: 16 }}>加载中...</Text>
      ) : null}
      {error && !rails.length ? (
        <Text style={{ color: "#f66", margin: 16 }}>{error}</Text>
      ) : null}
      {error && rails.length ? (
        <Text style={{ color: "#f66", marginHorizontal: 16, marginBottom: 8 }}>{error}</Text>
      ) : null}
      {rails.map((rail) => (
        <View key={rail.source.key} style={{ marginBottom: 22 }}>
          <Text style={{ color: "white", fontSize: 18, fontWeight: "600", marginHorizontal: 16, marginBottom: 8 }}>
            {rail.source.name}
          </Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16 }}>
            {rail.videos.slice(0, 8).map((video) => (
              <Pressable key={`${video.sourceKey}-${video.id}`} onPress={() => open(video)} style={{ width: 122, marginRight: 12 }}>
                <Image
                  source={posterUri(video.pic) ? { uri: posterUri(video.pic) } : undefined}
                  style={{ width: 122, height: 174, borderRadius: 12, backgroundColor: "#222" }}
                  contentFit="cover"
                />
                <Text numberOfLines={2} style={{ color: "white", marginTop: 6 }}>
                  {video.name}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      ))}
    </ScrollView>
    {buying ? <Purchase onClose={() => setBuying(false)} onPaid={() => setBuying(false)} /> : null}
    </View>
  );
}
