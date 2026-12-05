import { useCallback, useEffect, useState } from "react";
import { RefreshControl, ScrollView, View } from "react-native";
import { Text } from "@/components/common/Text";
import { Purchase } from "@/components/home/Purchase";
import { Poster } from "@/components/libretv/Poster";
import useRouter from "@/hooks/useAppRouter";
import {
  type LibreSource,
  type LibreVideo,
  fetchSources,
  latestFrom,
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
  const [status, setStatus] = useState("正在读取播放源");
  const [pulling, setPulling] = useState(false);
  const [error, setError] = useState("");
  const [buying, setBuying] = useState(false);

  const load = useCallback((keep: boolean) => {
    if (!keep) setError("");
    void (async () => {
      let sources: LibreSource[] = [];
      try {
        sources = await fetchSources();
      } catch (e) {
        if (!keep) setError(e instanceof Error ? e.message : "加载失败");
        setStatus(keep ? "" : "没有可显示的片源");
        setPulling(false);
        return;
      }
      setPulling(false);
      if (!sources.length) {
        if (!keep) setError("服务器没有下发播放源");
        setStatus("没有可显示的片源");
        return;
      }
      const tally = { pending: sources.length, shown: 0 };
      for (const source of sources) {
        void latestFrom(source).then((videos) => {
          const ready = videos.filter((video) => video.pic.trim());
          tally.pending -= 1;
          if (ready.length) {
            tally.shown += 1;
            setError("");
            setRails((current) => {
              const next = insertRail(current, { source, videos: ready }, sources);
              setStatus(`全部片源 · ${next.length}`);
              return next;
            });
          } else if (tally.pending === 0 && tally.shown === 0 && !keep) {
            setError("播放源没有在时限内响应");
            setStatus("没有可显示的片源");
          }
        });
      }
    })();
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

  return (
    <View style={{ flex: 1, backgroundColor: "#0e0e10" }}>
    <ScrollView
      style={{ flex: 1 }}
      refreshControl={
        <RefreshControl
          refreshing={pulling}
          onRefresh={() => {
            setPulling(true);
            load(true);
          }}
        />
      }
      contentContainerStyle={{ paddingTop: 64, paddingBottom: 40 }}
    >
      <Text style={{ color: "white", fontSize: 28, fontWeight: "700", marginHorizontal: 16 }}>
        首页
      </Text>
      <Text style={{ color: "#aaa", marginHorizontal: 16, marginBottom: 16 }}>
        {rails.length ? `全部片源 · ${rails.length}` : status}
      </Text>
      {error ? (
        <Text style={{ color: "#f66", marginHorizontal: 16, marginBottom: 8 }}>{error}</Text>
      ) : null}
      {rails.map((rail) => (
        <View key={rail.source.key} style={{ marginBottom: 22 }}>
          <Text style={{ color: "white", fontSize: 18, fontWeight: "600", marginHorizontal: 16, marginBottom: 8 }}>
            {rail.source.name}
          </Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16 }}>
            {rail.videos.slice(0, 8).map((video) => (
              <Poster key={`${video.sourceKey}-${video.id}`} video={video} onPress={() => open(video)} />
            ))}
          </ScrollView>
        </View>
      ))}
    </ScrollView>
    {buying ? <Purchase onClose={() => setBuying(false)} onPaid={() => setBuying(false)} /> : null}
    </View>
  );
}
