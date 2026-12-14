import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Keyboard,
  Platform,
  Pressable,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Text } from "@/components/common/Text";
import { Poster } from "@/components/libretv/Poster";
import { useCatalogAvailability } from "@/hooks/useCatalogAvailability";
import { useOpenVideo } from "@/hooks/useOpenVideo";
import { CatalogPager } from "@/utils/catalogPager";
import { catalogPage, fetchSources, type LibreVideo } from "@/utils/libretv";

export default function SearchPage() {
  const open = useOpenVideo();
  const { keepVideo, onViewableItemsChanged } = useCatalogAvailability();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const [keyboard, setKeyboard] = useState(0);
  useEffect(() => {
    const showEvent =
      Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent =
      Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const show = Keyboard.addListener(showEvent, (event) =>
      setKeyboard(event.endCoordinates.height),
    );
    const hide = Keyboard.addListener(hideEvent, () => setKeyboard(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  const [keyword, setKeyword] = useState("");
  const [results, setResults] = useState<LibreVideo[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("输入电影、电视剧或动漫名称");
  const [queried, setQueried] = useState("");
  const generation = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const pager = useRef<CatalogPager | null>(null);
  const fetching = useRef(false);
  const [more, setMore] = useState(false);
  const [retryable, setRetryable] = useState(false);
  const columns = Math.max(3, Math.min(6, Math.floor((width - 32) / 120)));
  const loadMore = async (retry = false) => {
    const current = pager.current;
    if (!current || fetching.current) return;
    if (retry) current.retry();
    const gen = generation.current;
    fetching.current = true;
    setBusy(true);
    try {
      await current.next(
        12,
        (videos) => setResults((old) => [...old, ...videos]),
        () => gen === generation.current,
      );
    } finally {
      if (gen === generation.current) {
        fetching.current = false;
        setBusy(false);
        setMore(current.hasMore);
        setRetryable(current.canRetry);
        setNotice(
          current.failuresCount
            ? `${current.failuresCount} 个片源暂时未响应，可重试`
            : current.hasMore
              ? "滑动继续加载更多结果"
              : "本次搜索已加载完毕",
        );
      }
    }
  };
  useEffect(
    () => () => {
      generation.current += 1;
      controller.current?.abort();
    },
    [],
  );

  const search = async () => {
    Keyboard.dismiss();
    const text = keyword.trim();
    if (!text) return;
    const gen = ++generation.current;
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    pager.current = null;
    fetching.current = true;
    setBusy(true);
    setMore(false);
    setRetryable(false);
    setQueried(text);
    setResults([]);
    setNotice(`正在搜索「${text}」`);
    try {
      const sources = await fetchSources(abort.signal);
      if (gen !== generation.current) return;
      pager.current = new CatalogPager(sources, (source, page) =>
        catalogPage(source, text, page, abort.signal),
      );
      fetching.current = false;
      if (!sources.length) {
        setBusy(false);
        setNotice("暂时没有可用片源，请稍后重试");
        return;
      }
      await loadMore();
    } catch (e) {
      if (gen !== generation.current) return;
      fetching.current = false;
      setBusy(false);
      setNotice(e instanceof Error ? e.message : "加载失败，请重试");
    }
  };

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: "#0e0e10",
        paddingTop: insets.top + 8,
        paddingBottom: keyboard,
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
        搜索
      </Text>
      <TextInput
        value={keyword}
        onChangeText={(text) => {
          setKeyword(text);
          generation.current += 1;
          controller.current?.abort();
          pager.current = null;
          fetching.current = false;
          setMore(false);
          setRetryable(false);
          setBusy(false);
        }}
        onSubmitEditing={search}
        placeholder='搜片名'
        placeholderTextColor='#777'
        returnKeyType='search'
        style={{
          marginHorizontal: 16,
          marginTop: 12,
          backgroundColor: "#1c1c1f",
          color: "white",
          borderRadius: 12,
          padding: 14,
        }}
      />
      <Pressable
        accessibilityRole='button'
        accessibilityLabel='搜索'
        onPress={search}
        style={{
          marginHorizontal: 16,
          marginTop: 12,
          backgroundColor: "#fff",
          borderRadius: 12,
          paddingVertical: 12,
          alignItems: "center",
        }}
      >
        <Text style={{ color: "#111", fontWeight: "700" }}>
          {busy ? "查询中…" : "搜索"}
        </Text>
      </Pressable>
      <Text
        style={{
          color: queried && !results.length && !busy ? "#f66" : "#aaa",
          marginHorizontal: 16,
          marginVertical: 12,
        }}
      >
        {results.length
          ? `已显示 ${results.length} 个结果 · ${notice}`
          : notice}
      </Text>
      <FlatList
        key={columns}
        data={results.filter(keepVideo)}
        onViewableItemsChanged={onViewableItemsChanged}
        numColumns={columns}
        keyExtractor={(video) => `${video.sourceKey}-${video.id}`}
        initialNumToRender={12}
        maxToRenderPerBatch={6}
        windowSize={5}
        style={{ flex: 1 }}
        keyboardShouldPersistTaps='handled'
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24 }}
        onEndReached={() => {
          if (more) void loadMore();
        }}
        onEndReachedThreshold={0.3}
        renderItem={({ item: video }) => (
          <Poster
            video={video}
            caption={video.sourceName}
            width={(width - 32 - columns * 12) / columns}
            onPress={() => open(video)}
          />
        )}
        ListFooterComponent={
          <View style={{ paddingVertical: 16, alignItems: "center" }}>
            {busy ? <ActivityIndicator color='#c9a0ff' /> : null}
            {!busy && more ? (
              <Pressable
                accessibilityRole='button'
                onPress={() => void loadMore()}
                style={{ padding: 16 }}
              >
                <Text style={{ color: "#c9a0ff" }}>加载更多</Text>
              </Pressable>
            ) : null}
            {!busy && retryable ? (
              <Pressable
                accessibilityRole='button'
                onPress={() => void loadMore(true)}
                style={{ padding: 16 }}
              >
                <Text style={{ color: "#c9a0ff" }}>重试未响应片源</Text>
              </Pressable>
            ) : null}
            {!busy && queried && !results.length && !more && !retryable ? (
              <Text style={{ color: "#aaa" }}>
                没有找到可供当前播放器使用的「{queried}」
              </Text>
            ) : null}
          </View>
        }
      />
    </View>
  );
}
