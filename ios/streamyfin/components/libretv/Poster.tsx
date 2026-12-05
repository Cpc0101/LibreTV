import { Image } from "expo-image";
import { useEffect, useRef, useState } from "react";
import { Pressable } from "react-native";
import { Text } from "@/components/common/Text";
import { type LibreVideo, posterUri } from "@/utils/libretv";

export function Poster({
  video,
  onPress,
  caption,
  onReady,
}: {
  video: LibreVideo;
  onPress: () => void;
  caption?: string;
  onReady?: () => void;
}) {
  const uri = posterUri(video.pic);
  const [ready, setReady] = useState(false);
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;

  useEffect(() => {
    if (!uri) return;
    let alive = true;
    Image.prefetch(uri)
      .then((ok) => {
        if (!alive || !ok) return;
        setReady(true);
        onReadyRef.current?.();
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [uri]);

  if (!uri || !ready) return null;
  return (
    <Pressable onPress={onPress} style={{ width: 122, marginRight: 12 }}>
      <Image
        source={{ uri }}
        style={{ width: 122, height: 174, borderRadius: 12 }}
        contentFit="cover"
      />
      <Text numberOfLines={2} style={{ color: "white", marginTop: 6 }}>
        {video.name}
      </Text>
      {caption ? (
        <Text numberOfLines={1} style={{ color: "#888", marginTop: 2 }}>{caption}</Text>
      ) : null}
    </Pressable>
  );
}
