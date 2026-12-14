export type Episode = { title: string; url: string };
export function parseEpisodes(raw: string): Episode[] {
  const groups = raw.split("$$$").map((group) =>
    group.split("#").flatMap((entry, index) => {
      const split = entry.indexOf("$");
      const title =
        split >= 0 ? entry.slice(0, split).trim() : `第 ${index + 1} 集`;
      const url = (split >= 0 ? entry.slice(split + 1) : entry).trim();
      return /^https?:\/\//i.test(url)
        ? [{ title: title || `第 ${index + 1} 集`, url }]
        : [];
    }),
  );
  const direct = groups.find((episodes) =>
    episodes.some((episode) => /\.(m3u8|mp4|mkv|mov)(\?|$)/i.test(episode.url)),
  );
  return direct
    ? direct.filter((episode) =>
        /\.(m3u8|mp4|mkv|mov)(\?|$)/i.test(episode.url),
      )
    : groups.find((episodes) => episodes.length) || [];
}
export function clock(seconds: number): string {
  const total = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const minutes = Math.floor(total / 60);
  return `${minutes}:${String(total % 60).padStart(2, "0")}`;
}
export function seekPosition(
  x: number,
  width: number,
  duration: number,
): number {
  if (width <= 0 || !Number.isFinite(duration) || duration <= 0) return 0;
  return Math.max(0, Math.min(1, x / width)) * duration;
}
