import { Image } from "expo-image";
import { useEffect, useMemo, useState } from "react";
import { Pressable, View } from "react-native";
import { Text } from "@/components/common/Text";
import { type LibreVideo, posterCandidates } from "@/utils/libretv";

export function Poster({
  video,
  onPress,
  caption,
  width = 122,
}: {
  video: LibreVideo;
  onPress: () => void;
  caption?: string;
  width?: number;
}) {
  const candidates = useMemo(() => posterCandidates(video.pic), [video.pic]);
  const [candidate, setCandidate] = useState(0);
  useEffect(() => {
    setCandidate(0);
  }, [video.pic]);
  const uri = candidates[candidate] || "";
  return (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={`播放 ${video.name}`}
      onPress={onPress}
      style={({ pressed }) => ({
        width,
        marginRight: 12,
        opacity: pressed ? 0.65 : 1,
      })}
    >
      <View
        style={{
          width,
          height: width * 1.43,
          borderRadius: 12,
          overflow: "hidden",
          backgroundColor: "#25252c",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Text
          style={{ color: "#777", padding: 12, textAlign: "center" }}
          numberOfLines={3}
        >
          {video.name}
        </Text>
        {uri ? (
          <Image
            source={{ uri }}
            recyclingKey={uri}
            onError={() => setCandidate((index) => index + 1)}
            style={{ position: "absolute", width: "100%", height: "100%" }}
            contentFit='cover'
            transition={150}
          />
        ) : null}
      </View>
      <Text
        numberOfLines={2}
        style={{
          color: "white",
          marginTop: 6,
          fontSize: 14,
          lineHeight: 20,
          minHeight: 40,
        }}
      >
        {video.name}
      </Text>
      {caption ? (
        <Text
          numberOfLines={1}
          style={{
            color: "#999",
            marginTop: 2,
            marginBottom: 12,
            fontSize: 12,
          }}
        >
          {caption}
        </Text>
      ) : null}
    </Pressable>
  );
}
