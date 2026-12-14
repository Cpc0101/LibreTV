import {
  posterCandidates,
  readMembership,
  resolvePlaybackUrl,
} from "../utils/libretv";
import { storage } from "../utils/mmkv";
import { clock, parseEpisodes, seekPosition } from "../utils/playback";

beforeEach(() => {
  storage.clearAll();
  Object.defineProperty(global, "fetch", {
    configurable: true,
    writable: true,
    value: jest.fn(),
  });
});
afterEach(() => {
  jest.restoreAllMocks();
});
test("selects a direct video group instead of an HTML-only first group", () => {
  expect(
    parseEpisodes(
      "第1集$https://a.test/play/1$$$第1集$https://b.test/1.m3u8#第2集$https://b.test/2.m3u8",
    ),
  ).toEqual([
    { title: "第1集", url: "https://b.test/1.m3u8" },
    { title: "第2集", url: "https://b.test/2.m3u8" },
  ]);
});
test("rejects non-http playlists and accepts direct single URLs", () => {
  expect(
    parseEpisodes("坏地址$javascript:alert(1)#https://a.test/movie.mp4"),
  ).toEqual([{ title: "第 2 集", url: "https://a.test/movie.mp4" }]);
  expect(parseEpisodes("")).toEqual([]);
});
test("clamps timeline position and formats invalid timestamps", () => {
  expect(seekPosition(120, 100, 60)).toBe(60);
  expect(seekPosition(-1, 100, 60)).toBe(0);
  expect(seekPosition(50, 100, 60)).toBe(30);
  expect(seekPosition(50, 0, 60)).toBe(0);
  expect(clock(NaN)).toBe("0:00");
  expect(clock(125.9)).toBe("2:05");
});
test("network failure is not misreported as unpaid membership", async () => {
  storage.set("libretvToken", "unit-test-token");
  jest.spyOn(global, "fetch").mockRejectedValue(new Error("offline"));
  await expect(readMembership()).rejects.toThrow("账户暂时无法验证");
});
test("expired login returns loggedOut instead of a payment prompt", async () => {
  storage.set("libretvToken", "unit-test-token");
  jest
    .spyOn(global, "fetch")
    .mockResolvedValue({ status: 401, ok: false } as Response);
  expect((await readMembership()).loggedIn).toBe(false);
});
test("active invitation still grants playback access", async () => {
  storage.set("libretvToken", "unit-test-token");
  jest.spyOn(global, "fetch").mockResolvedValue({
    status: 200,
    ok: true,
    json: async () => ({ invited: true }),
  } as Response);
  expect((await readMembership()).memberActive).toBe(true);
});
test("direct MP4 plays without first downloading the movie as text", async () => {
  const fetch = jest.spyOn(global, "fetch");
  expect(await resolvePlaybackUrl("https://a.test/movie.mp4?token=unit")).toBe(
    "https://a.test/movie.mp4?token=unit",
  );
  expect(fetch).not.toHaveBeenCalled();
});

test("broken image hosts get a bounded JPEG fallback", () => {
  const urls = posterCandidates("https://www.mdzypic.com/a.webp");
  expect(urls[0]).toContain("output=jpg");
  expect(urls[1]).toBe("https://www.mdzypic.com/a.webp");
  expect(posterCandidates("http://[broken")).toEqual([]);
});
