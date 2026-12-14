import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Text } from "@/components/common/Text";
import { Poster } from "@/components/libretv/Poster";
import { useCatalogAvailability } from "@/hooks/useCatalogAvailability";
import { useOpenVideo } from "@/hooks/useOpenVideo";
import {
  fetchSources,
  type LibreSource,
  type LibreVideo,
  latestFrom,
} from "@/utils/libretv";

type Rail = { source: LibreSource; videos: LibreVideo[] };
let cachedRails: Rail[] = [];

export function Home() {
  const insets = useSafeAreaInsets();
  const open = useOpenVideo();
  const { keepVideo, onViewableItemsChanged } = useCatalogAvailability();
  const [rails, setRails] = useState<Rail[]>(cachedRails);
  const [loading, setLoading] = useState(!cachedRails.length);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const generation = useRef(0);
  const abort = useRef<AbortController | null>(null);
  const remaining = useRef<LibreSource[]>([]);
  const fetching = useRef(false);
  const [more, setMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const loadNext = useCallback(async (gen = generation.current) => {
    if (fetching.current || !remaining.current.length) return;
    fetching.current = true;
    setLoadingMore(true);
    let received = false;
    let rounds = 0;
    try {
      do {
        const batch = remaining.current.splice(0, 2);
        await Promise.all(
          batch.map(async (source) => {
            const videos = await latestFrom(source, abort.current?.signal);
            if (gen !== generation.current || !videos.length) return;
            received = true;
            setRails((previous) => {
              const next = previous.filter((r) => r.source.key !== source.key);
              next.push({ source, videos });
              cachedRails = next;
              return next;
            });
            setLoading(false);
          }),
        );
      } while (
        !received &&
        remaining.current.length &&
        ++rounds < 2 &&
        gen === generation.current
      );
      if (gen === generation.current && !received)
        setError("片源暂时未响应，可以下拉刷新重试");
      if (gen === generation.current && received) setError("");
    } finally {
      if (gen === generation.current) {
        fetching.current = false;
        setLoadingMore(false);
        setLoading(false);
        setMore(remaining.current.length > 0);
        setRefreshing(false);
      }
    }
  }, []);

  const load = useCallback(
    async (refresh = false) => {
      const gen = ++generation.current;
      abort.current?.abort();
      abort.current = new AbortController();
      fetching.current = false;
      remaining.current = [];
      setMore(false);
      setError("");
      if (refresh) setRefreshing(true);
      else setLoading(true);
      try {
        const sources = await fetchSources(abort.current.signal);
        if (gen !== generation.current) return;
        if (!sources.length) throw new Error("暂时没有可用片源，请稍后重试");
        remaining.current = [...sources];
        await loadNext(gen);
      } catch (e) {
        if (gen === generation.current)
          setError(e instanceof Error ? e.message : "加载失败，请重试");
      } finally {
        if (gen === generation.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [loadNext],
  );

  useEffect(() => {
    void load();
    return () => {
      generation.current += 1;
      abort.current?.abort();
    };
  }, [load]);

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: "#0e0e10",
        paddingTop: insets.top + 8,
      }}
    >
      <Text
        style={{
          color: "white",
          fontSize: 28,
          fontWeight: "700",
          marginHorizontal: 16,
        }}
      >
        MinoTV
      </Text>
      <Text
        style={{
          color: "#aaa",
          marginHorizontal: 16,
          marginBottom: 16,
          marginTop: 4,
        }}
      >
        {rails.length ? "选一部喜欢的，点开就看" : "发现你想看的影片"}
      </Text>
      {error ? (
        <Pressable
          accessibilityRole='button'
          accessibilityLabel='重新加载片源'
          onPress={() => void load(true)}
          style={{ paddingHorizontal: 16, paddingBottom: 12 }}
        >
          <Text style={{ color: "#ffb1a8" }}>{error} · 点击重试</Text>
        </Pressable>
      ) : null}
      {loading && !rails.length ? (
        <View style={{ padding: 32, alignItems: "center" }}>
          <ActivityIndicator color='#c9a0ff' />
          <Text style={{ color: "#aaa", marginTop: 12 }}>正在加载影片…</Text>
        </View>
      ) : null}
      <FlatList
        data={rails}
        keyExtractor={(rail) => rail.source.key}
        initialNumToRender={2}
        maxToRenderPerBatch={2}
        windowSize={3}
        style={{ flex: 1 }}
        showsVerticalScrollIndicator={false}
        onEndReached={() => {
          if (more) void loadNext();
        }}
        onEndReachedThreshold={0.3}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void load(true)}
            tintColor='#c9a0ff'
          />
        }
        contentContainerStyle={{ paddingBottom: 24 }}
        renderItem={({ item: rail }) => (
          <View style={{ marginBottom: 20 }}>
            <Text
              style={{
                color: "white",
                fontSize: 18,
                fontWeight: "600",
                marginHorizontal: 16,
                marginBottom: 10,
              }}
            >
              {rail.source.name}
            </Text>
            <FlatList
              horizontal
              data={rail.videos.filter(keepVideo)}
              onViewableItemsChanged={onViewableItemsChanged}
              keyExtractor={(video) => `${video.sourceKey}-${video.id}`}
              initialNumToRender={4}
              maxToRenderPerBatch={4}
              windowSize={3}
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ paddingHorizontal: 16 }}
              renderItem={({ item: video }) => (
                <Poster video={video} onPress={() => open(video)} />
              )}
            />
          </View>
        )}
        ListFooterComponent={
          <View style={{ alignItems: "center", padding: 16 }}>
            {loadingMore ? <ActivityIndicator color='#c9a0ff' /> : null}
            {more && !loadingMore ? (
              <Pressable
                accessibilityRole='button'
                onPress={() => void loadNext()}
                style={{ padding: 16 }}
              >
                <Text style={{ color: "#c9a0ff" }}>加载更多片源</Text>
              </Pressable>
            ) : null}
          </View>
        }
      />
    </View>
  );
}
