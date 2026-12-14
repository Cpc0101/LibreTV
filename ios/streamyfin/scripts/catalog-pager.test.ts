import { CatalogPager } from "../utils/catalogPager";
import { catalogPage } from "../utils/libretv";

const sources = Array.from({ length: 7 }, (_, i) => ({
  key: `${i}`,
  name: `Source${i}`,
  url: `https://s${i}.test/api`,
}));
const videos = (key: string, size = 20) =>
  Array.from({ length: size }, (_, i) => ({
    id: `${i}`,
    sourceKey: key,
    sourceName: key,
    name: "狂飙",
    pic: "",
    playUrl: `https://v.test/${i}.m3u8`,
  }));
test("initial request uses two sources and publishes twelve items, not all seven sources", async () => {
  const read = jest.fn(async (source) => ({
    videos: videos(source.key),
    hasMore: false,
  }));
  const pager = new CatalogPager(sources, read);
  const publish = jest.fn();
  await pager.next(12, publish, () => true);
  expect(read).toHaveBeenCalledTimes(2);
  expect(publish.mock.calls.flatMap(([items]) => items)).toHaveLength(12);
  expect(pager.hasMore).toBe(true);
  const next = jest.fn();
  await pager.next(12, next, () => true);
  expect(read).toHaveBeenCalledTimes(2);
  expect(next.mock.calls.flatMap(([items]) => items)).toHaveLength(12);
});
test("fast source publishes while slow peer is still pending", async () => {
  let complete!: (value: {
    videos: ReturnType<typeof videos>;
    hasMore: boolean;
  }) => void;
  const slow = new Promise<{
    videos: ReturnType<typeof videos>;
    hasMore: boolean;
  }>((resolve) => {
    complete = resolve;
  });
  const read = jest.fn((source) =>
    source.key === "0"
      ? Promise.resolve({ videos: videos("0"), hasMore: false })
      : slow,
  );
  const pager = new CatalogPager(sources.slice(0, 2), read);
  const publish = jest.fn();
  const pending = pager.next(12, publish, () => true);
  await Promise.resolve();
  await Promise.resolve();
  expect(publish).toHaveBeenCalled();
  complete({ videos: [], hasMore: false });
  await pending;
});
test("new query prevents late data from reaching the current list", async () => {
  let current = true;
  const read = jest.fn(async () => {
    current = false;
    return { videos: videos("0"), hasMore: true };
  });
  const pager = new CatalogPager(sources, read);
  const publish = jest.fn();
  await pager.next(12, publish, () => current);
  expect(publish).not.toHaveBeenCalled();
  expect(read).toHaveBeenCalledTimes(2);
});
test("failed pages are retryable rather than reported as no matches", async () => {
  const read = jest
    .fn()
    .mockRejectedValueOnce(new Error("timeout"))
    .mockResolvedValue({ videos: videos("0", 1), hasMore: false });
  const pager = new CatalogPager(sources.slice(0, 1), read);
  const publish = jest.fn();
  await pager.next(12, publish, () => true);
  expect(pager.canRetry).toBe(true);
  pager.retry();
  await pager.next(12, publish, () => true);
  expect(publish).toHaveBeenCalled();
  expect(pager.canRetry).toBe(false);
});
test("duplicate pages terminate without an endless pagination loop", async () => {
  const read = jest.fn(async () => ({ videos: videos("0", 1), hasMore: true }));
  const pager = new CatalogPager(sources.slice(0, 1), read);
  const publish = jest.fn();
  await pager.next(12, publish, () => true);
  expect(pager.hasMore).toBe(false);
  expect(read).toHaveBeenCalledTimes(2);
  expect(publish.mock.calls.flatMap(([items]) => items)).toHaveLength(1);
});
test("CMS page metadata, exact-title priority and unsupported URLs are handled", async () => {
  const fetch = jest.spyOn(global, "fetch").mockResolvedValue({
    ok: true,
    json: async () => ({
      pagecount: 3,
      list: [
        {
          vod_id: 1,
          vod_name: "狂飙番外",
          vod_play_url: "第1集$https://v.test/a.m3u8",
        },
        {
          vod_id: 2,
          vod_name: "狂飙",
          vod_play_url: "第1集$https://v.test/b.m3u8",
        },
        {
          vod_id: 3,
          vod_name: "狂飙",
          vod_play_url: "第1集$https://v.test/share/3",
        },
        {
          vod_id: 4,
          vod_name: "其他",
          vod_play_url: "第1集$https://v.test/c.m3u8",
        },
      ],
    }),
  } as Response);
  const page = await catalogPage(sources[0], "狂飙", 2);
  expect(fetch.mock.calls[0][0]).toContain("pg=2");
  expect(page.videos.map((v) => v.id)).toEqual(["2", "1"]);
  expect(page.hasMore).toBe(true);
  fetch.mockRestore();
});
