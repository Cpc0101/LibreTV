import { useEffect, useRef, useState } from "react";
import { checkAvailability, isUnavailable } from "@/utils/availability";
import type { LibreVideo } from "@/utils/libretv";
import { parseEpisodes } from "@/utils/playback";
export function useCatalogAvailability() {
  const [, redraw] = useState(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const urlOf = (video: LibreVideo) =>
    parseEpisodes(video.playUrl)[0]?.url || "";
  const onViewableItemsChanged = useRef(
    ({ viewableItems }: { viewableItems: { item: LibreVideo }[] }) => {
      for (const { item } of viewableItems) {
        const url = urlOf(item);
        if (!url) continue;
        void checkAvailability(url).then((state) => {
          if (mounted.current && state === "unavailable")
            redraw((value) => value + 1);
        });
      }
    },
  ).current;
  return {
    onViewableItemsChanged,
    keepVideo: (video: LibreVideo) => !isUnavailable(urlOf(video)),
  };
}
