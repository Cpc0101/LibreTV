import { Image } from "expo-image";
import { useState } from "react";
import { Pressable } from "react-native";
import { Text } from "@/components/common/Text";
import { type LibreVideo, posterUri } from "@/utils/libretv";

export function Poster({ video, onPress, caption }: { video: LibreVideo; onPress: () => void; caption?: string }) {
  const uri = posterUri(video.pic);
  const [shown, setShown] = useState("");
  if (!uri || shown === "fail") return null;
  const visible = shown === uri;
  return (
    <Pressable
      onPress={visible ? onPress : undefined}
      style={{ width: visible ? 122 : 0, marginRight: visible ? 12 : 0, overflow: "hidden" }}
    >
      <Image
        source={{ uri }}
        style={{ width: 122, height: visible ? 174 : 0, borderRadius: 12 }}
        contentFit="cover"
        onLoad={() => setShown(uri)}
        onError={() => setShown("fail")}
      />
      {visible ? (
        <Text numberOfLines={2} style={{ color: "white", marginTop: 6 }}>
          {video.name}
        </Text>
        {caption ? (
          <Text numberOfLines={1} style={{ color: "#888", marginTop: 2 }}>{caption}</Text>
        ) : null}
      ) : null}
    </Pressable>
  );
}
