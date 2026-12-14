import Ionicons from "@expo/vector-icons/Ionicons";
import { File, Paths } from "expo-file-system";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  type GestureResponderEvent,
  Modal,
  Pressable,
  ScrollView,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  type AudioTrack,
  MpvPlayerView,
  type MpvPlayerViewRef,
  type SubtitleTrack,
  type VideoSource,
} from "@/modules/mpv-player";
import {
  recordPlaybackFailure,
  suspendAvailabilityProbes,
} from "@/utils/availability";
import {
  adManifestTimeout,
  directAlternateForBurnedInOverlay,
  fetchAdFilteredPlaylist,
  requiresFfzyAdFilter,
} from "@/utils/hlsAdFilter";
import { readMembership, resolvePlaybackUrl } from "@/utils/libretv";
import { clock, parseEpisodes, seekPosition } from "@/utils/playback";

function Control({
  label,
  icon,
  onPress,
  disabled = false,
}: {
  label: string;
  icon?: React.ComponentProps<typeof Ionicons>["name"];
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minWidth: 48,
        minHeight: 48,
        paddingHorizontal: 12,
        justifyContent: "center",
        alignItems: "center",
        opacity: disabled ? 0.35 : pressed ? 0.6 : 1,
      })}
    >
      {icon ? (
        <Ionicons name={icon} size={28} color='white' />
      ) : (
        <Text style={{ color: "white", fontSize: 15 }}>{label}</Text>
      )}
    </Pressable>
  );
}

export default function LibreTVPlayer() {
  const params = useLocalSearchParams<{
    url?: string;
    playUrl?: string;
    title?: string;
    sourceName?: string;
  }>();
  const raw =
    typeof params.playUrl === "string"
      ? params.playUrl
      : typeof params.url === "string"
        ? params.url
        : "";
  const title = typeof params.title === "string" ? params.title : "视频播放";
  const episodes = useMemo(() => parseEpisodes(raw), [raw]);
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const titleWidth = Math.min(
    420,
    Math.max(0, width - insets.left - insets.right - 16),
  );
  const player = useRef<MpvPlayerViewRef>(null);
  const generation = useRef(0);
  const leaving = useRef(false);
  const originalUrl = useRef("");
  const playbackGeneration = generation.current;
  const [episode, setEpisode] = useState(0);
  const [source, setSource] = useState<VideoSource>();
  const [alternateSourceName, setAlternateSourceName] = useState<string>();
  const sourceName = alternateSourceName || params.sourceName;
  const [attempt, setAttempt] = useState(0);
  const [preparing, setPreparing] = useState(true);
  const [buffering, setBuffering] = useState(true);
  const [ready, setReady] = useState(false);
  const [hasStarted, setHasStarted] = useState(false);
  const [paused, setPaused] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [controls, setControls] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [accessNeeded, setAccessNeeded] = useState(false);
  const [sheet, setSheet] = useState<"episodes" | "speed" | "tracks" | null>(
    null,
  );
  const [subtitles, setSubtitles] = useState<SubtitleTrack[]>([]);
  const [audio, setAudio] = useState<AudioTrack[]>([]);
  const [zoomed, setZoomed] = useState(false);
  const [slow, setSlow] = useState(false);
  const [seekWidth, setSeekWidth] = useState(0);
  const [drag, setDrag] = useState<number | null>(null);
  const dragValue = useRef<number | null>(null);
  const [interaction, setInteraction] = useState(0);
  useEffect(() => suspendAvailabilityProbes(), []);
  const touch = () => {
    setControls(true);
    setInteraction((n) => n + 1);
  };
  const exiting = useCallback(() => {
    if (leaving.current) return;
    leaving.current = true;
    generation.current += 1;
    void player.current?.destroy().catch(console.error);
    if (router.canGoBack()) router.back();
    else router.replace("/(auth)/(tabs)/(home)");
  }, [router]);

  useEffect(() => {
    const view = player.current;
    return () => {
      void view?.destroy().catch(console.error);
    };
  }, [source, episode, attempt]);
  useEffect(
    () => () => {
      generation.current += 1;
    },
    [],
  );

  useEffect(() => {
    const gen = ++generation.current;
    const playlistRequest = new AbortController();
    let playlistFile: File | undefined;
    originalUrl.current = "";
    setPreparing(true);
    setBuffering(true);
    setReady(false);
    setHasStarted(false);
    setSource(undefined);
    setAlternateSourceName(undefined);
    setNotice("");
    setError("");
    setAccessNeeded(false);
    setPosition(0);
    setDuration(0);
    setPaused(false);
    setSpeed(1);
    setZoomed(false);
    setSubtitles([]);
    setAudio([]);
    setControls(true);
    void (async () => {
      try {
        const account = await readMembership();
        if (gen !== generation.current) return;
        if (!account.loggedIn) {
          setError("登录已过期，请重新登录");
          setAccessNeeded(true);
          return;
        }
        if (!account.memberActive) {
          setError("领取并填写邀请码后即可观看");
          setAccessNeeded(true);
          return;
        }
        const resolvedUrl = await resolvePlaybackUrl(
          episodes[episode]?.url || "",
        );
        if (gen !== generation.current) return;
        if (!resolvedUrl)
          throw new Error("这条播放线路暂时不可用，请重试或选择其他片源");
        const alternate = directAlternateForBurnedInOverlay(resolvedUrl);
        const url = alternate?.url || resolvedUrl;
        const requiresFilter = requiresFfzyAdFilter(url);
        if (alternate) {
          setAlternateSourceName(alternate.sourceName);
          setNotice("已切换线路，避开原片源的画面广告");
        }
        originalUrl.current = url;
        let filteredUrl: string | undefined;
        const filterTimer = setTimeout(
          () => playlistRequest.abort(),
          adManifestTimeout(url),
        );
        try {
          const filtered = await fetchAdFilteredPlaylist(
            url,
            playlistRequest.signal,
          );
          if (gen !== generation.current) return;
          if (filtered && !playlistRequest.signal.aborted) {
            playlistFile = new File(
              Paths.cache,
              `minotv-filtered-${Date.now()}-${gen}.m3u8`,
            );
            playlistFile.writeSync(filtered);
            filteredUrl = playlistFile.uri;
          }
        } catch {
          // A source may reject the extra manifest read; mpv can still open the original URL.
        } finally {
          clearTimeout(filterTimer);
        }
        if (gen !== generation.current) return;
        if (requiresFilter && !filteredUrl)
          throw new Error("无法确认这条线路的广告已过滤，请重试或选择其他片源");
        setSource({
          url: filteredUrl || url,
          localHlsManifest: !!filteredUrl,
          disableHlsConnectionReuse: requiresFilter,
          autoplay: true,
          cacheConfig: {
            enabled: "yes",
            cacheSeconds: 30,
            maxBytes: 100,
            maxBackBytes: 25,
          },
        });
      } catch (e) {
        if (gen === generation.current)
          setError(e instanceof Error ? e.message : "暂时无法播放，请重试");
      } finally {
        if (gen === generation.current) setPreparing(false);
      }
    })();
    return () => {
      generation.current += 1;
      playlistRequest.abort();
      try {
        playlistFile?.delete();
      } catch {
        // Cache files may already have been removed by the OS.
      }
    };
  }, [episodes, episode, attempt]);

  const fallbackToOriginal = useCallback(() => {
    if (
      !source?.localHlsManifest ||
      !originalUrl.current ||
      requiresFfzyAdFilter(originalUrl.current) ||
      ready
    )
      return false;
    generation.current += 1;
    setSource({
      ...source,
      url: originalUrl.current,
      localHlsManifest: false,
    });
    setBuffering(true);
    setNotice("此线路无法使用广告过滤，正在尝试原始线路");
    return true;
  }, [source, ready]);

  useEffect(() => {
    if (
      !controls ||
      !hasStarted ||
      paused ||
      buffering ||
      preparing ||
      error ||
      sheet ||
      drag !== null
    )
      return;
    const timer = setTimeout(() => setControls(false), 4500);
    return () => clearTimeout(timer);
  }, [
    controls,
    hasStarted,
    paused,
    buffering,
    preparing,
    error,
    sheet,
    drag,
    interaction,
  ]);

  useEffect(() => {
    setSlow(false);
    if ((!preparing && !buffering && hasStarted) || error) return;
    const timer = setTimeout(() => {
      setSlow(true);
      if (!hasStarted && source && !fallbackToOriginal()) {
        setError("连接播放线路超时，请重试或返回选择其他片源");
        void player.current?.destroy().catch(console.error);
      }
    }, 20000);
    return () => clearTimeout(timer);
  }, [preparing, buffering, error, hasStarted, source, fallbackToOriginal]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 3000);
    return () => clearTimeout(timer);
  }, [notice]);

  const run = async (action: (view: MpvPlayerViewRef) => Promise<unknown>) => {
    touch();
    try {
      if (player.current) await action(player.current);
    } catch {
      setNotice("操作未完成，请重试");
    }
  };
  const reload = () => {
    void player.current?.destroy().catch(console.error);
    setAttempt((n) => n + 1);
  };
  const changeEpisode = (index: number) => {
    setSheet(null);
    if (index === episode) return;
    void player.current?.destroy().catch(console.error);
    setEpisode(index);
  };
  const scrub = (event: GestureResponderEvent) => {
    const value = seekPosition(
      event.nativeEvent.locationX,
      seekWidth,
      duration,
    );
    dragValue.current = value;
    setDrag(value);
    touch();
  };
  const progress =
    duration > 0 ? Math.min(1, (drag ?? position) / duration) : 0;
  const loading = !error && (preparing || buffering || !hasStarted);
  const showTracks = async () => {
    touch();
    try {
      const [subs, tracks] = await Promise.all([
        player.current?.getSubtitleTracks(),
        player.current?.getAudioTracks(),
      ]);
      setSubtitles(subs || []);
      setAudio(tracks || []);
      setSheet("tracks");
    } catch {
      setNotice("暂时无法读取字幕和音轨");
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: "black" }}>
      {source ? (
        <MpvPlayerView
          key={`${episode}-${attempt}-${source.localHlsManifest}`}
          ref={player}
          source={source}
          nowPlayingMetadata={{
            title: `${title}${episodes.length > 1 ? ` · ${episodes[episode]?.title}` : ""}`,
          }}
          backgroundPlayback
          style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}
          onPlaybackStateChange={({ nativeEvent: state }) => {
            if (leaving.current || playbackGeneration !== generation.current)
              return;
            if (typeof state.isPaused === "boolean") setPaused(state.isPaused);
            if (typeof state.isLoading === "boolean")
              setBuffering(state.isLoading);
            if (state.isReadyToSeek) {
              setReady(true);
              if (state.isLoading !== true) setBuffering(false);
            }
          }}
          onProgress={({ nativeEvent: info }) => {
            if (leaving.current || playbackGeneration !== generation.current)
              return;
            setPosition(info.position);
            setDuration(info.duration);
            if (info.position > 0) {
              setReady(true);
              setHasStarted(true);
            }
          }}
          onError={() => {
            if (leaving.current || playbackGeneration !== generation.current)
              return;
            if (fallbackToOriginal()) return;
            recordPlaybackFailure(
              alternateSourceName
                ? originalUrl.current
                : episodes[episode]?.url || "",
            );
            setError("播放失败，请重试或返回选择其他片源");
            setBuffering(false);
            setControls(true);
          }}
        />
      ) : null}
      {!hasStarted ? (
        <View
          testID='player-loading-backdrop'
          pointerEvents='none'
          style={{
            position: "absolute",
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            backgroundColor: "#171421",
            overflow: "hidden",
          }}
        >
          <View
            style={{
              position: "absolute",
              width: 360,
              height: 360,
              borderRadius: 180,
              backgroundColor: "#211a35",
              top: -160,
              right: -60,
            }}
          />
          <View
            style={{
              position: "absolute",
              width: 300,
              height: 300,
              borderRadius: 150,
              backgroundColor: "#1b2234",
              bottom: -160,
              left: -40,
            }}
          />
        </View>
      ) : null}
      <Pressable
        accessibilityLabel='显示播放控制'
        onPress={() => {
          setControls((shown) => !shown);
          setInteraction((n) => n + 1);
        }}
        style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}
      />
      {loading || error ? (
        <View
          pointerEvents='box-none'
          style={{
            position: "absolute",
            top: 0,
            right: insets.right + 60,
            bottom: 0,
            left: insets.left + 60,
            justifyContent: "center",
            alignItems: "center",
          }}
        >
          <View
            testID={loading ? "player-loading-card" : "player-error-card"}
            accessibilityRole='summary'
            accessibilityLiveRegion='polite'
            style={{
              maxWidth: 360,
              alignItems: "center",
              borderRadius: 20,
              paddingHorizontal: 24,
              paddingVertical: 20,
              backgroundColor: "rgba(27,24,40,0.94)",
            }}
          >
            {loading ? (
              <ActivityIndicator size='large' color='#c9a0ff' />
            ) : null}
            {!hasStarted ? (
              <Text
                numberOfLines={1}
                style={{
                  color: "white",
                  fontSize: 17,
                  fontWeight: "600",
                  marginTop: 14,
                }}
              >
                {title}
              </Text>
            ) : null}
            <Text
              style={{
                color: "#ddd",
                fontSize: 15,
                textAlign: "center",
                marginTop: 10,
              }}
            >
              {error || (preparing ? "正在准备播放…" : "正在缓冲…")}
            </Text>
            {loading ? (
              <Text
                style={{
                  color: "#a9a2bb",
                  fontSize: 12,
                  marginTop: 8,
                  textAlign: "center",
                }}
              >
                {hasStarted
                  ? "正在加载后续画面，请稍候"
                  : "画面加载完成后将自动播放"}
              </Text>
            ) : null}
          </View>
          {slow && !error ? (
            <Text style={{ color: "#bbb", marginTop: 8 }}>
              加载较慢，可以重试或返回选择其他片源
            </Text>
          ) : null}
          {error || slow ? (
            <View style={{ flexDirection: "row", marginTop: 12 }}>
              <Control
                label={accessNeeded ? "去填写邀请码 / 登录" : "重试"}
                onPress={
                  accessNeeded
                    ? () => {
                        leaving.current = true;
                        generation.current += 1;
                        void player.current?.destroy().catch(console.error);
                        router.replace("/(auth)/(tabs)/(mine)");
                      }
                    : reload
                }
              />
              <Control label='返回选片' onPress={exiting} />
            </View>
          ) : null}
        </View>
      ) : null}
      {controls || loading || error ? (
        <>
          <View
            testID='player-header'
            style={{
              position: "absolute",
              top: insets.top + 4,
              left: insets.left + 8,
              width: titleWidth,
              flexDirection: "row",
              alignItems: "center",
              backgroundColor: "rgba(0,0,0,0.32)",
              borderRadius: 12,
            }}
          >
            <Control label='返回' icon='chevron-back' onPress={exiting} />
            <View style={{ flex: 1, minWidth: 0, paddingRight: 12 }}>
              <Text
                numberOfLines={1}
                style={{ color: "white", fontSize: 17, fontWeight: "600" }}
              >
                {title}
              </Text>
              {sourceName ? (
                <Text
                  numberOfLines={1}
                  style={{ color: "#bbb", fontSize: 12, marginTop: 2 }}
                >
                  {sourceName}
                  {episodes.length > 1 ? ` · ${episodes[episode]?.title}` : ""}
                </Text>
              ) : null}
            </View>
          </View>
          {!error ? (
            <View
              testID='player-bottom-controls'
              style={{
                position: "absolute",
                bottom: insets.bottom + 6,
                left: insets.left + 12,
                right: insets.right + 12,
                backgroundColor: "rgba(0,0,0,0.38)",
                borderRadius: 12,
                paddingHorizontal: 8,
              }}
            >
              <View
                style={{ flexDirection: "row", alignItems: "center", gap: 12 }}
              >
                <Text style={{ color: "white", fontVariant: ["tabular-nums"] }}>
                  {clock(drag ?? position)}
                </Text>
                <View
                  accessibilityRole='adjustable'
                  accessibilityLabel='播放进度'
                  accessibilityValue={{
                    min: 0,
                    max: Math.floor(duration),
                    now: Math.floor(position),
                    text: `${clock(position)} / ${clock(duration)}`,
                  }}
                  accessibilityActions={[
                    { name: "increment", label: "快进 10 秒" },
                    { name: "decrement", label: "后退 10 秒" },
                  ]}
                  onAccessibilityAction={({ nativeEvent }) =>
                    void run((v) =>
                      v.seekBy(
                        nativeEvent.actionName === "increment" ? 10 : -10,
                      ),
                    )
                  }
                  onLayout={(e) => setSeekWidth(e.nativeEvent.layout.width)}
                  onStartShouldSetResponder={() => ready && duration > 0}
                  onMoveShouldSetResponder={() => ready && duration > 0}
                  onResponderGrant={scrub}
                  onResponderMove={scrub}
                  onResponderRelease={() => {
                    const value = dragValue.current;
                    dragValue.current = null;
                    setDrag(null);
                    if (value !== null) {
                      setPosition(value);
                      void run((v) => v.seekTo(value));
                    }
                  }}
                  onResponderTerminate={() => {
                    dragValue.current = null;
                    setDrag(null);
                  }}
                  style={{ flex: 1, height: 40, justifyContent: "center" }}
                >
                  <View
                    pointerEvents='none'
                    style={{
                      height: 4,
                      borderRadius: 2,
                      backgroundColor: "#666",
                    }}
                  >
                    <View
                      style={{
                        width: `${progress * 100}%`,
                        height: 4,
                        borderRadius: 2,
                        backgroundColor: "#c9a0ff",
                      }}
                    />
                    <View
                      style={{
                        position: "absolute",
                        left: `${progress * 100}%`,
                        marginLeft: -6,
                        top: -4,
                        width: 12,
                        height: 12,
                        borderRadius: 6,
                        backgroundColor: "white",
                      }}
                    />
                  </View>
                </View>
                <Text style={{ color: "#ccc", fontVariant: ["tabular-nums"] }}>
                  {clock(duration)}
                </Text>
              </View>
              <ScrollView
                testID='player-action-strip'
                style={{ flexGrow: 0 }}
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{
                  flexGrow: 1,
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <View
                  testID='player-transport'
                  style={{ flexDirection: "row" }}
                >
                  <Control
                    label='后退 10 秒'
                    icon='play-back'
                    disabled={!ready}
                    onPress={() => void run((v) => v.seekBy(-10))}
                  />
                  <Control
                    label={paused ? "继续播放" : "暂停"}
                    icon={paused ? "play" : "pause"}
                    onPress={() =>
                      void run(async (v) => {
                        if (paused) await v.play();
                        else await v.pause();
                        setPaused(!paused);
                      })
                    }
                  />
                  <Control
                    label='快进 10 秒'
                    icon='play-forward'
                    disabled={!ready}
                    onPress={() => void run((v) => v.seekBy(10))}
                  />
                </View>
                <Control
                  label={`${speed}× 倍速`}
                  disabled={!ready}
                  onPress={() => {
                    touch();
                    setSheet("speed");
                  }}
                />
                <Control
                  label='字幕 / 音轨'
                  disabled={!ready}
                  onPress={() => void showTracks()}
                />
                {episodes.length > 1 ? (
                  <Control
                    label='选集'
                    onPress={() => {
                      touch();
                      setSheet("episodes");
                    }}
                  />
                ) : null}
                {episode + 1 < episodes.length ? (
                  <Control
                    label='下一集'
                    onPress={() => changeEpisode(episode + 1)}
                  />
                ) : null}
                <Control
                  label={zoomed ? "适应画面" : "填满画面"}
                  disabled={!ready}
                  onPress={() =>
                    void run(async (v) => {
                      await v.setZoomedToFill(!zoomed);
                      setZoomed(!zoomed);
                    })
                  }
                />
                <Control
                  label='画中画'
                  icon='albums-outline'
                  disabled={!ready}
                  onPress={() =>
                    void run(async (v) => {
                      if (await v.isPictureInPictureSupported())
                        await v.startPictureInPicture();
                      else setNotice("当前设备暂不支持画中画");
                    })
                  }
                />
              </ScrollView>
            </View>
          ) : null}
        </>
      ) : null}
      {notice ? (
        <View
          pointerEvents='none'
          style={{
            position: "absolute",
            bottom: insets.bottom + 120,
            alignSelf: "center",
            backgroundColor: "#333",
            borderRadius: 8,
            padding: 12,
          }}
        >
          <Text style={{ color: "white" }}>{notice}</Text>
        </View>
      ) : null}
      <Modal
        visible={sheet !== null}
        transparent
        animationType='fade'
        supportedOrientations={["landscape", "portrait"]}
        onRequestClose={() => setSheet(null)}
      >
        <View
          style={{
            flex: 1,
            flexDirection: "row",
            backgroundColor: "rgba(0,0,0,0.55)",
          }}
        >
          <Pressable
            accessibilityLabel='关闭面板'
            onPress={() => setSheet(null)}
            style={{ flex: 1 }}
          />
          <View
            style={{
              width: "50%",
              maxWidth: 440,
              backgroundColor: "#19191f",
              paddingTop: insets.top,
              paddingBottom: insets.bottom,
              paddingRight: insets.right,
              paddingLeft: 12,
            }}
          >
            <View
              style={{
                flexDirection: "row",
                justifyContent: "space-between",
                alignItems: "center",
              }}
            >
              <Text style={{ color: "white", fontSize: 18, fontWeight: "600" }}>
                {sheet === "episodes"
                  ? "选集"
                  : sheet === "speed"
                    ? "播放速度"
                    : "字幕与音轨"}
              </Text>
              <Control
                label='关闭面板'
                icon='close'
                onPress={() => setSheet(null)}
              />
            </View>
            <ScrollView contentContainerStyle={{ paddingBottom: 16 }}>
              {sheet === "episodes"
                ? episodes.map((item, i) => (
                    <Pressable
                      key={`${i}-${item.url}`}
                      accessibilityRole='button'
                      accessibilityState={{ selected: i === episode }}
                      onPress={() => changeEpisode(i)}
                      style={{
                        padding: 14,
                        backgroundColor:
                          i === episode ? "#3b2b54" : "transparent",
                        borderRadius: 8,
                      }}
                    >
                      <Text
                        style={{ color: i === episode ? "#d5b7ff" : "white" }}
                      >
                        {item.title}
                        {i === episode ? " · 正在播放" : ""}
                      </Text>
                    </Pressable>
                  ))
                : null}
              {sheet === "speed"
                ? [0.5, 0.75, 1, 1.25, 1.5, 2].map((value) => (
                    <Control
                      key={value}
                      label={`${value}×${value === speed ? " ✓" : ""}`}
                      onPress={() =>
                        void run(async (v) => {
                          await v.setSpeed(value);
                          setSpeed(value);
                          setSheet(null);
                        })
                      }
                    />
                  ))
                : null}
              {sheet === "tracks" ? (
                <>
                  <Text style={{ color: "#aaa", margin: 12 }}>字幕</Text>
                  <Control
                    label='关闭字幕'
                    onPress={() =>
                      void run(async (v) => {
                        await v.disableSubtitles();
                        setSheet(null);
                      })
                    }
                  />
                  {subtitles.map((track) => (
                    <Control
                      key={track.id}
                      label={`${track.title || track.lang || `字幕 ${track.id}`}${track.selected ? " ✓" : ""}`}
                      onPress={() =>
                        void run(async (v) => {
                          await v.setSubtitleTrack(track.id);
                          setSheet(null);
                        })
                      }
                    />
                  ))}
                  {!subtitles.length ? (
                    <Text style={{ color: "#aaa", margin: 12 }}>
                      该视频没有可切换字幕（画面内字幕无法关闭）
                    </Text>
                  ) : null}
                  <Text style={{ color: "#aaa", margin: 12 }}>音轨</Text>
                  {audio.map((track) => (
                    <Control
                      key={track.id}
                      label={`${track.title || track.lang || `音轨 ${track.id}`}${track.selected ? " ✓" : ""}`}
                      onPress={() =>
                        void run(async (v) => {
                          await v.setAudioTrack(track.id);
                          setSheet(null);
                        })
                      }
                    />
                  ))}
                </>
              ) : null}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
}
