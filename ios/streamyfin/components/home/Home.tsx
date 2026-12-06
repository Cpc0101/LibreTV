import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshControl, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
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

function SourceRow({
  rail,
  onOpen,
  onVisible,
}: {
  rail: Rail;
  onOpen: (video: LibreVideo) => void;
  onVisible: () => void;
}) {
  const [posters, setPosters] = useState(0);
  const announced = useRef(false);
  const onVisibleRef = useRef(onVisible);
  onVisibleRef.current = onVisible;
  const mark = useCallback(() => {
    setPosters((count) => count + 1);
    if (!announced.current) {
      announced.current = true;
      onVisibleRef.current();
    }
  }, []);
  const open = posters > 0;
  return (
    <View style={{ marginBottom: open ? 22 : 0, height: open ? undefined : 0, overflow: "hidden" }} pointerEvents={open ? "auto" : "none"}>
      {open ? (
        <Text style={{ color: "white", fontSize: 18, fontWeight: "600", marginHorizontal: 16, marginBottom: 8 }}>
          {rail.source.name}
        </Text>
      ) : null}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16 }}>
        {rail.videos.slice(0, 8).map((video) => (
          <Poster
            key={`${video.sourceKey}-${video.id}`}
            video={video}
            onPress={() => onOpen(video)}
            onReady={mark}
          />
        ))}
      </ScrollView>
    </View>
  );
}

export function Home() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [rails, setRails] = useState<Rail[]>([]);
  const [status, setStatus] = useState("正在读取播放源");
  const [error, setError] = useState("");
  const [buying, setBuying] = useState(false);
  const [visibleRails, setVisibleRails] = useState(0);
  const generation = useRef(0);
  const noteRail = useCallback(() => setVisibleRails((count) => count + 1), []);

  const load = useCallback((keep: boolean) => {
    const gen = ++generation.current;
    if (!keep) setError("");
    void (async () => {
      let sources: LibreSource[] = [];
      try {
        sources = await fetchSources();
      } catch (e) {
        if (gen !== generation.current) return;
        if (!keep) setError(e instanceof Error ? e.message : "加载失败");
        setStatus(keep ? "" : "没有可显示的片源");
        return;
      }
      if (gen !== generation.current) return;
      if (!sources.length) {
        if (!keep) setError("服务器没有下发播放源");
        setStatus("没有可显示的片源");
        return;
      }
      const tally = { pending: sources.length, shown: 0 };
      for (const source of sources) {
        void latestFrom(source).then((videos) => {
          if (gen !== generation.current) return;
          const ready = videos.filter((video) => video.pic.trim());
          tally.pending -= 1;
          if (ready.length) {
            tally.shown += 1;
            setError("");
            setRails((current) => insertRail(current, { source, videos: ready }, sources));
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
      setError("这部暂时不能播放");
      return;
    }
    router.push({
      pathname: "/(auth)/player/libretv",
      params: { url, title: video.name },
    });
  };

  return (
    <View style={{ flex: 1, backgroundColor: "#0e0e10", paddingTop: insets.top + 8 }}>
    <Text style={{ color: "white", fontSize: 28, fontWeight: "700", marginHorizontal: 16 }}>
      MinoTV
    </Text>
    <Text style={{ color: "#aaa", marginHorizontal: 16, marginBottom: 12 }}>
      {visibleRails ? `全部片源 · ${visibleRails}` : status}
    </Text>
    {error ? (
      <Text style={{ color: "#f66", marginHorizontal: 16, marginBottom: 8 }}>{error}</Text>
    ) : null}
    <ScrollView
      style={{ flex: 1 }}
      refreshControl={
        <RefreshControl refreshing={false} onRefresh={() => load(true)} />
      }
      contentContainerStyle={{ paddingBottom: insets.bottom + 88 }}
    >
      {rails.map((rail) => (
        <SourceRow key={rail.source.key} rail={rail} onOpen={open} onVisible={noteRail} />
      ))}
    </ScrollView>
    {buying ? <Purchase onClose={() => setBuying(false)} onPaid={() => setBuying(false)} /> : null}
    </View>
  );
}
