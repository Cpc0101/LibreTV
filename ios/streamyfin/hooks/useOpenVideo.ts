import { useCallback } from "react";
import useRouter from "@/hooks/useAppRouter";
import { type LibreVideo, readLibreTVToken } from "@/utils/libretv";

export function useOpenVideo() {
  const router = useRouter();
  return useCallback(
    (video: LibreVideo) => {
      if (!readLibreTVToken()) {
        router.push("/login");
        return;
      }
      router.push({
        pathname: "/(auth)/player/libretv",
        params: {
          playUrl: video.playUrl,
          title: video.name,
          sourceName: video.sourceName,
        },
      });
    },
    [router],
  );
}
