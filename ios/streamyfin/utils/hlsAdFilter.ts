const hlsPath = /\.m3u8(?:[?#]|$)/i;
const adPath = /\/(?:adjump|ads?|adverts?|advertisements?)(?:\/|$)/i;
const runSeason9Upstreams = new Set(["vod1.maowushi.com", "vod.360zyx.vip"]);
const runSeason9Episode = /^\/20250426\/Bfjp3ERA\//;
const repeated360Insert = new Set(
  ["zmfm19ou", "ATEDLeE0", "JjZMYaX7", "m8lzKbp8"].map(
    (name) => `/20261119/ODbur2pn/hls/${name}.ts`,
  ),
);
const ffzyEpisode = "https://vod.ffzy-plays50.com/20250425/40597_66f0212a/";
const ffzyEntry = `${ffzyEpisode}index.m3u8`;
const ffzyMedia = `${ffzyEpisode}2000k/hls/mixed.m3u8`;
const ffzySegmentBase = `${ffzyEpisode}2000k/hls/`;
// Ordered URI fingerprints for discontinuity-bounded inserts verified in the source video.
const ffzyAdRuns = [
  [
    "4f103c469dd8545fb12b5388fb5fc68d",
    "f4be2f79dac4d7877cefd875f15cf702",
    "528f9e843433d688ad0dbb739489df0f",
    "2e1f0000d33ed3751d8dbce8776e1760",
    "f257c6af2d12a73321d4eb653d0f09f4",
  ],
  [
    "07ff9a5b20fa02d64e955fe5b35bb4c6",
    "ac3460fed9aff160c4dff681fb904563",
    "7417a7c3452fb0c9b04c4a7396799ff7",
    "be770e6d0083f30c17ebb3cf56472d59",
  ],
  [
    "e42f0cdaa8b72128639b78324569e11f",
    "c8ffc23e3c58201892eede3fd1cd9531",
    "99c0e53820cbd8f7837f799ba2536182",
    "12208a6486668907180241125aae0bc9",
    "e1227d53d4f91b2959456410d6851b4b",
  ],
  [
    "ea49d52e1123cda42c770a207d5e970e",
    "12282ab1c310f910ca9160556fe8ed5c",
    "2d21f068d84608d2191384728cbe7c7f",
    "43ca3edf074fd757d3cae19730155e85",
  ],
].map((run) => run.map((id) => `${ffzySegmentBase}${id}.ts`));

function withoutQueryOrFragment(url: string) {
  return url.replace(/[?#].*$/, "");
}

export function requiresFfzyAdFilter(url: string) {
  const path = withoutQueryOrFragment(url);
  return path === ffzyEntry || path === ffzyMedia;
}

export function directAlternateForBurnedInOverlay(url: string) {
  try {
    const source = new URL(url);
    if (
      source.protocol === "https:" &&
      runSeason9Upstreams.has(source.hostname) &&
      source.pathname === "/20250426/Bfjp3ERA/index.m3u8"
    ) {
      return {
        url: ffzyEntry,
        sourceName: "非凡资源",
      };
    }
  } catch {
    // Non-URL inputs cannot match the source rule.
  }
}

export function adManifestTimeout(url: string) {
  if (requiresFfzyAdFilter(url)) return 8000;
  try {
    const source = new URL(url);
    if (
      runSeason9Upstreams.has(source.hostname) &&
      runSeason9Episode.test(source.pathname)
    )
      return 8000;
  } catch {
    // Non-URL inputs fall back to the default budget.
  }
  return 2500;
}
const globalTag =
  /^#EXT-X-(?:VERSION:|TARGETDURATION:|PLAYLIST-TYPE:VOD$|INDEPENDENT-SEGMENTS$)/;
const mediaSequence = "#EXT-X-MEDIA-SEQUENCE:";
const discSequence = "#EXT-X-DISCONTINUITY-SEQUENCE:";
const disc = "#EXT-X-DISCONTINUITY";
const end = "#EXT-X-ENDLIST";

type Segment = {
  info: string;
  url: string;
  discontinuity: boolean;
  ad: boolean;
};

function markFfzyAds(segments: Segment[]) {
  const paths = segments.map((segment) => withoutQueryOrFragment(segment.url));
  for (const run of ffzyAdRuns) {
    const start = paths.indexOf(run[0]);
    if (
      start <= 0 ||
      paths.lastIndexOf(run[0]) !== start ||
      !segments[start].discontinuity ||
      !segments[start + run.length]?.discontinuity ||
      !run.every(
        (path, offset) =>
          paths[start + offset] === path &&
          (offset === 0 || !segments[start + offset].discontinuity),
      )
    )
      return false;
    for (const segment of segments.slice(start, start + run.length))
      segment.ad = true;
  }
  return true;
}

function httpUrl(value: string, base: string) {
  if (/[\s\\{}]/.test(value)) return undefined;
  try {
    const url = new URL(value, base);
    if (/^https?:$/.test(url.protocol) && !url.username && !url.password)
      return url;
  } catch {
    // Invalid playlist URI.
  }
}

function linesOf(text: string) {
  const lines = text
    .trim()
    .split(/\r?\n/)
    .map((line) => line.trim());
  return lines[0] === "#EXTM3U" ? lines.filter(Boolean) : [];
}

/** Filter only simple, unencrypted VOD. Unrecognized stateful tags fail open. */
export function filterVodAds(text: string, base: string): string | undefined {
  const lines = linesOf(text);
  if (lines.at(-1) !== end) return;
  const ffzy = withoutQueryOrFragment(base) === ffzyMedia;
  const header = ["#EXTM3U"];
  const segments: Segment[] = [];
  let pendingDiscontinuity = false;
  let sequence = 0;
  let discontinuities = 0;
  for (let i = 1; i < lines.length - 1; i++) {
    const line = lines[i];
    if (!segments.length && !pendingDiscontinuity) {
      if (globalTag.test(line)) {
        header.push(line);
        continue;
      }
      const sequenceLine = line.match(
        /^#EXT-X-(MEDIA|DISCONTINUITY)-SEQUENCE:(\d+)$/,
      );
      if (sequenceLine) {
        const number = Number(sequenceLine[2]);
        if (!Number.isSafeInteger(number)) return;
        if (sequenceLine[1] === "MEDIA") sequence = number;
        else discontinuities = number;
        continue;
      }
    }
    // METHOD=NONE declares unencrypted segments without changing key state.
    if (line === "#EXT-X-KEY:METHOD=NONE") continue;
    if (line === disc && !pendingDiscontinuity) {
      pendingDiscontinuity = true;
      continue;
    }
    if (!/^#EXTINF:\d+(?:\.\d+)?,/.test(line)) return;
    const uri = lines[++i];
    if (!uri || uri.startsWith("#")) return;
    const url = httpUrl(uri, base);
    if (!url) return;
    let path: string;
    try {
      path = decodeURIComponent(url.pathname);
    } catch {
      return;
    }
    segments.push({
      info: line,
      url: url.href,
      discontinuity: pendingDiscontinuity,
      ad:
        !ffzy &&
        (adPath.test(path) ||
          (runSeason9Upstreams.has(url.hostname) &&
            repeated360Insert.has(path))),
    });
    pendingDiscontinuity = false;
  }
  if (ffzy && !markFfzyAds(segments)) return;
  const first = segments.findIndex((segment) => !segment.ad);
  if (
    pendingDiscontinuity ||
    first < 0 ||
    !segments.some((segment) => segment.ad)
  )
    return;

  const removedBoundaries = segments
    .slice(0, first)
    .filter((segment) => segment.discontinuity).length;
  if (
    !Number.isSafeInteger(sequence + first) ||
    !Number.isSafeInteger(discontinuities + removedBoundaries)
  )
    return;
  header.push(
    mediaSequence + (sequence + first),
    discSequence + (discontinuities + removedBoundaries),
  );
  let gap = false;
  for (const segment of segments.slice(first)) {
    if (segment.ad) {
      gap = true;
      continue;
    }
    if (gap || segment.discontinuity) header.push(disc);
    header.push(segment.info, segment.url);
    gap = false;
  }
  return [...header, end, ""].join("\n");
}

function singleVariant(text: string, base: string) {
  const lines = linesOf(text);
  const variant = lines.findIndex((line) =>
    line.startsWith("#EXT-X-STREAM-INF:"),
  );
  // Flattening a master with alternate renditions would lose audio/subtitles.
  if (
    variant < 1 ||
    variant !== lines.length - 2 ||
    !lines.slice(1, variant).every((line) => globalTag.test(line)) ||
    /(?:^|,)(?:AUDIO|VIDEO|SUBTITLES|CLOSED-CAPTIONS)="[^"]+"/.test(
      lines[variant].slice("#EXT-X-STREAM-INF:".length),
    ) ||
    lines[variant + 1].startsWith("#")
  )
    return;
  return httpUrl(lines[variant + 1], base)?.href;
}

export async function fetchAdFilteredPlaylist(
  url: string,
  signal: AbortSignal,
  fetcher = fetch,
) {
  if (!hlsPath.test(url) || signal.aborted) return;
  const read = async (target: string) => {
    const response = await fetcher(target, { signal });
    if (!response.ok || signal.aborted) return;
    const base = httpUrl(response.url || target, target)?.href;
    const length = Number(response.headers.get("content-length"));
    if (!base || length > 1_000_000) return;
    const text = await response.text();
    if (signal.aborted || text.length > 1_000_000) return;
    return { text, base };
  };
  const main = await read(url);
  if (!main) return;
  const ffzy = requiresFfzyAdFilter(url);
  if (ffzy && !requiresFfzyAdFilter(main.base)) return;
  const direct =
    !ffzy || withoutQueryOrFragment(main.base) === ffzyMedia
      ? filterVodAds(main.text, main.base)
      : undefined;
  if (direct) return direct;
  const variant = singleVariant(main.text, main.base);
  if (
    !variant ||
    signal.aborted ||
    (ffzy && withoutQueryOrFragment(variant) !== ffzyMedia)
  )
    return;
  const media = await read(variant);
  if (!media || (ffzy && withoutQueryOrFragment(media.base) !== ffzyMedia))
    return;
  return filterVodAds(media.text, media.base);
}
