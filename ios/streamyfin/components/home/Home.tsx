import { Image } from "expo-image";
import { useCallback, useEffect, useState } from "react";
import { Pressable, RefreshControl, ScrollView, View } from "react-native";
import { Text } from "@/components/common/Text";
import useRouter from "@/hooks/useAppRouter";
import {
  type LibreSource,
  type LibreVideo,
  fetchSources,
  firstPlayableUrl,
  latestFrom,
} from "@/utils/libretv";
import { storage } from "@/utils/mmkv";

type Rail = { source: LibreSource; videos: LibreVideo[] };

export function Home() {
  const router = useRouter();
  const [rails, setRails] = useState<Rail[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async (keep: boolean) => {
    setLoading(true);
    if (!keep) setError("");
    try {
      const sources = await fetchSources();
      if (!sources.length) {
        if (!keep) setError("服务器没有下发播放源");
        return;
      }
      const next: Rail[] = [];
      await Promise.all(
        sources.map(async (source) => {
          const videos = await latestFrom(source);
          if (videos.length) next.push({ source, videos });
        }),
      );
      next.sort(
        (a, b) =>
          sources.findIndex((source) => source.key === a.source.key) -
          sources.findIndex((source) => source.key === b.source.key),
      );
      if (!next.length) {
        if (!keep) setError("播放源没有在时限内响应");
        return;
      }
      setRails(next);
      setError("");
    } catch (e) {
      if (!keep) setError(e instanceof Error ? e.message : "加载失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(false);
  }, [load]);

  const open = (video: LibreVideo) => {
    if (storage.getString("libretvMember") !== "1") {
      const price = storage.getString("libretvPrice") || "19.9";
      const days = storage.getString("libretvDays") || "365";
      setError(`会员已到期 · 年费 ${price} 元 / ${days} 天`);
      return;
    }
    const url = firstPlayableUrl(video.playUrl);
    if (!url) return;
    router.push({
      pathname: "/(auth)/player/libretv",
      params: { url, title: video.name },
    });
  };

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: "#0e0e10" }}
      refreshControl={<RefreshControl refreshing={loading && rails.length > 0} onRefresh={() => load(true)} />}
      contentContainerStyle={{ paddingTop: 64, paddingBottom: 40 }}
    >
      <Text style={{ color: "white", fontSize: 28, fontWeight: "700", marginHorizontal: 16 }}>
        首页
      </Text>
      <Text style={{ color: "#aaa", marginHorizontal: 16, marginBottom: 16 }}>
        {rails.length ? `全部片源 · ${rails.length}` : "正在读取播放源"}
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
                  source={{ uri: video.pic }}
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
  );
}
