import {
  adManifestTimeout,
  directAlternateForBurnedInOverlay,
  fetchAdFilteredPlaylist,
  filterVodAds,
  requiresFfzyAdFilter,
} from "./hlsAdFilter";

const base = "https://cdn.example.org/show/e1/vod.m3u8";
const vod = (...segments: string[]) =>
  [
    "#EXTM3U",
    "#EXT-X-TARGETDURATION:6",
    "#EXT-X-MEDIA-SEQUENCE:10",
    "#EXT-X-DISCONTINUITY-SEQUENCE:20",
    ...segments.flatMap((uri) =>
      uri.startsWith("#") ? [uri] : ["#EXTINF:6,", uri],
    ),
    "#EXT-X-ENDLIST",
  ].join("\n");
const ffzyEntry =
  "https://vod.ffzy-plays50.com/20250425/40597_66f0212a/index.m3u8";
const ffzyMedia = new URL("2000k/hls/mixed.m3u8", ffzyEntry).href;
const ffzySamples = [
  [
    "19818de2f25fa2d5fe42705a726ddf5b",
    "4f103c469dd8545fb12b5388fb5fc68d",
    "f4be2f79dac4d7877cefd875f15cf702",
    "528f9e843433d688ad0dbb739489df0f",
    "2e1f0000d33ed3751d8dbce8776e1760",
    "f257c6af2d12a73321d4eb653d0f09f4",
    "c5426a785931ee355b57a15cf9b1515b",
  ],
  [
    "779080f320561c5a3702dcaddbdf00e1",
    "07ff9a5b20fa02d64e955fe5b35bb4c6",
    "ac3460fed9aff160c4dff681fb904563",
    "7417a7c3452fb0c9b04c4a7396799ff7",
    "be770e6d0083f30c17ebb3cf56472d59",
    "4a7e3ae63eab9901e6913d726111f5fa",
  ],
  [
    "f6622910903c66ae2fbc9b225fd0e36b",
    "e42f0cdaa8b72128639b78324569e11f",
    "c8ffc23e3c58201892eede3fd1cd9531",
    "99c0e53820cbd8f7837f799ba2536182",
    "12208a6486668907180241125aae0bc9",
    "e1227d53d4f91b2959456410d6851b4b",
    "5e8f7d1af2dc71cb832de2f7efb2ee45",
  ],
  [
    "1ddb18d8404578dfd5a7fc13dae5e412",
    "ea49d52e1123cda42c770a207d5e970e",
    "12282ab1c310f910ca9160556fe8ed5c",
    "2d21f068d84608d2191384728cbe7c7f",
    "43ca3edf074fd757d3cae19730155e85",
    "5b3d8a6fc65d432bffaf5fafaffca9d5",
  ],
].map((run) => run.map((name) => `${name}.ts`));
const discontinuity = "#EXT-X-DISCONTINUITY";
const ffzyManifest = vod(
  ...ffzySamples.flatMap((run) => [
    run[0],
    discontinuity,
    ...run.slice(1, -1),
    discontinuity,
    `${run.at(-1)}?token=unchanged`,
  ]),
  discontinuity,
  "/ads/unverified.ts",
);

describe("iOS HLS ad filter", () => {
  it("blocks standalone ad segments at the start, middle and end", () => {
    const playlist = vod(
      "#EXT-X-DISCONTINUITY",
      "/video/adjump/time/ad.ts",
      "#EXT-X-DISCONTINUITY",
      "../part1.ts?token=123",
      "/ads/middle.ts",
      "#EXT-X-DISCONTINUITY",
      "part2.ts",
      "/advertisements/end.ts",
    );
    expect(filterVodAds(playlist, base)).toBe(
      [
        "#EXTM3U",
        "#EXT-X-TARGETDURATION:6",
        "#EXT-X-MEDIA-SEQUENCE:11",
        "#EXT-X-DISCONTINUITY-SEQUENCE:21",
        "#EXT-X-DISCONTINUITY",
        "#EXTINF:6,",
        "https://cdn.example.org/show/part1.ts?token=123",
        "#EXT-X-DISCONTINUITY",
        "#EXTINF:6,",
        "https://cdn.example.org/show/e1/part2.ts",
        "#EXT-X-ENDLIST",
        "",
      ].join("\n"),
    );
  });

  it("removes only the repeated 360 insert fingerprint and accepts METHOD=NONE", () => {
    const episode = "https://vod1.maowushi.com/20250426/Bfjp3ERA/index.m3u8";
    const insert = "/20261119/ODbur2pn/hls/zmfm19ou.ts";
    const manifest = vod(
      "feature-a.ts",
      "#EXT-X-DISCONTINUITY",
      "#EXT-X-KEY:METHOD=NONE",
      insert,
      "https://vod.360zyx.vip/20261119/ODbur2pn/hls/ATEDLeE0.ts",
      "#EXT-X-DISCONTINUITY",
      "feature-b.ts",
      "/20261119/ODbur2pn/hls/other.ts",
    );
    const result = filterVodAds(manifest, episode);
    expect(result).toContain("feature-a.ts");
    expect(result).toContain("feature-b.ts");
    expect(result).toContain("/20261119/ODbur2pn/hls/other.ts");
    expect(result).not.toContain(insert);
    expect(result).not.toContain("ATEDLeE0.ts");
    const mirror = episode.replace("vod1.maowushi.com", "vod.360zyx.vip");
    const mirrored = filterVodAds(manifest, mirror);
    expect(mirrored).toContain("feature-b.ts");
    expect(mirrored).not.toContain(insert);
    expect(filterVodAds(vod("feat.ts", insert), base)).toBeUndefined();
    expect(adManifestTimeout(episode)).toBeGreaterThan(adManifestTimeout(base));
  });

  it("selects a direct alternate only for the episode with a baked-in overlay", () => {
    for (const host of ["vod1.maowushi.com", "vod.360zyx.vip"]) {
      expect(
        directAlternateForBurnedInOverlay(
          `https://${host}/20250426/Bfjp3ERA/index.m3u8`,
        ),
      ).toEqual({
        url: "https://vod.ffzy-plays50.com/20250425/40597_66f0212a/index.m3u8",
        sourceName: "非凡资源",
      });
    }
    expect(directAlternateForBurnedInOverlay(base)).toBeUndefined();
    expect(
      directAlternateForBurnedInOverlay(
        "https://vod1.maowushi.com/20250426/SGBurUIU/index.m3u8",
      ),
    ).toBeUndefined();
  });

  it("does not guess from the length, discontinuities, or auth query strings", () => {
    expect(
      filterVodAds(
        vod("a.ts?auth=/ads/not-a-path", "#EXT-X-DISCONTINUITY", "b.ts"),
        base,
      ),
    ).toBeUndefined();
  });

  it("removes exactly four confirmed 非凡 inserts and keeps adjacent program URLs", () => {
    const result = filterVodAds(ffzyManifest, ffzyMedia);
    expect(result).toBe(
      vod(
        ...ffzySamples.flatMap((run) => [
          new URL(run[0], ffzyMedia).href,
          discontinuity,
          new URL(`${run.at(-1)}?token=unchanged`, ffzyMedia).href,
        ]),
        discontinuity,
        new URL("/ads/unverified.ts", ffzyMedia).href,
      ) + "\n",
    );
    expect(requiresFfzyAdFilter(ffzyEntry)).toBe(true);
    expect(requiresFfzyAdFilter(`${ffzyMedia}?token=abc`)).toBe(true);
    expect(requiresFfzyAdFilter(ffzyEntry.replace("40597_", "40598_"))).toBe(
      false,
    );
  });

  it("does not partially cut 非凡 when a segment ID or insertion boundary changes", () => {
    expect(
      filterVodAds(
        ffzyManifest.replace(ffzySamples[1][1], "updated.ts"),
        ffzyMedia,
      ),
    ).toBeUndefined();
    expect(
      filterVodAds(ffzyManifest.replace(discontinuity + "\n", ""), ffzyMedia),
    ).toBeUndefined();
    const withoutGenericAd = ffzyManifest.replace(
      "/ads/unverified.ts",
      "feature.ts",
    );
    expect(filterVodAds(withoutGenericAd, base)).toBeUndefined();
    expect(
      filterVodAds(withoutGenericAd, ffzyMedia.replace("40597_", "40598_")),
    ).toBeUndefined();
  });

  it.each([
    '#EXT-X-KEY:METHOD=AES-128,URI="key"',
    '#EXT-X-MAP:URI="init.mp4"',
    "#EXT-X-BYTERANGE:999@0",
    "#EXT-X-PROGRAM-DATE-TIME:2026-12-06T00:00:00Z",
  ])("does not rewrite manifests with %s", (tag) => {
    expect(
      filterVodAds(vod("/ads/ad.ts", tag, "feature.ts"), base),
    ).toBeUndefined();
  });

  it("leaves live, all-ad, and non-HTTP manifests alone", () => {
    expect(filterVodAds(vod("/ads/a.ts"), base)).toBeUndefined();
    expect(
      filterVodAds(vod("/ads/a.ts", "file:///v.ts"), base),
    ).toBeUndefined();
    expect(
      filterVodAds(
        vod("/ads/a.ts", "v.ts").replace("#EXT-X-ENDLIST", ""),
        base,
      ),
    ).toBeUndefined();
  });

  const manifestResponse = (text: string, url: string) =>
    ({
      ok: true,
      url,
      headers: { get: () => null },
      text: async () => text,
    }) as unknown as Response;

  it("does not filter or request an unverified variant of the exact 非凡 episode", async () => {
    const fetcher = jest
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        manifestResponse(
          "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000\nunverified.m3u8",
          ffzyEntry,
        ),
      );
    await expect(
      fetchAdFilteredPlaylist(ffzyEntry, new AbortController().signal, fetcher),
    ).resolves.toBeUndefined();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("follows a simple master and resolves segments against the child's redirect", async () => {
    const fetcher = jest
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        manifestResponse(
          "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000\nmedia.m3u8",
          "https://new.example.org/redirect/master.m3u8",
        ),
      )
      .mockResolvedValueOnce(
        manifestResponse(
          vod("v.ts", "/ads/ad.ts", "v2.ts"),
          "https://media.example.org/another/v.m3u8",
        ),
      );
    const signal = new AbortController().signal;
    const result = await fetchAdFilteredPlaylist(base, signal, fetcher);
    expect(fetcher).toHaveBeenNthCalledWith(
      2,
      "https://new.example.org/redirect/media.m3u8",
      { signal },
    );
    expect(result).toContain("https://media.example.org/another/v.ts");
    expect(result).not.toContain("/ads/");
  });

  it("does not collapse a master with alternate audio or multiple variants", async () => {
    const fetcher = jest
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        manifestResponse(
          '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",URI="audio.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=1000,AUDIO="a"\nmedia.m3u8',
          base,
        ),
      )
      .mockResolvedValueOnce(
        manifestResponse(
          "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000\na.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=2000\nb.m3u8",
          base,
        ),
      );
    const signal = new AbortController().signal;
    await expect(
      fetchAdFilteredPlaylist(base, signal, fetcher),
    ).resolves.toBeUndefined();
    await expect(
      fetchAdFilteredPlaylist(base, signal, fetcher),
    ).resolves.toBeUndefined();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
