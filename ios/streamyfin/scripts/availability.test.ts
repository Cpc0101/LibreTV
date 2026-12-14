import {
  checkAvailability,
  clearAvailabilityCache,
  isUnavailable,
} from "../utils/availability";

beforeEach(() => {
  clearAvailabilityCache();
  Object.defineProperty(global, "fetch", {
    configurable: true,
    writable: true,
    value: jest.fn(),
  });
});
afterEach(() => jest.restoreAllMocks());
test("confirmed missing playlists are briefly excluded and cached", async () => {
  const fetch = jest
    .spyOn(global, "fetch")
    .mockResolvedValue({ status: 404, ok: false } as Response);
  expect(await checkAvailability("https://v.test/missing.m3u8")).toBe(
    "unavailable",
  );
  expect(isUnavailable("https://v.test/missing.m3u8")).toBe(true);
  await checkAvailability("https://v.test/missing.m3u8");
  expect(fetch).toHaveBeenCalledTimes(1);
});
test("network timeouts and throttling remain unknown, not bad resources", async () => {
  jest.spyOn(global, "fetch").mockRejectedValue(new Error("offline"));
  expect(await checkAvailability("https://v.test/timeout.m3u8")).toBe(
    "unknown",
  );
  expect(isUnavailable("https://v.test/timeout.m3u8")).toBe(false);
});
test("HTML responses masquerading as HLS are excluded", async () => {
  jest.spyOn(global, "fetch").mockResolvedValue({
    status: 200,
    ok: true,
    text: async () => "<html>not a stream</html>",
  } as Response);
  expect(await checkAvailability("https://v.test/html.m3u8")).toBe(
    "unavailable",
  );
});
test("checks a master, media playlist, encryption key and first segment without reading media bodies", async () => {
  const readBody = jest.fn();
  const fetch = jest
    .spyOn(global, "fetch")
    .mockResolvedValueOnce({
      ok: true,
      url: "https://v.test/main.m3u8",
      text: async () =>
        "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=100\nmedia/list.m3u8",
    } as Response)
    .mockResolvedValueOnce({
      ok: true,
      url: "https://v.test/media/list.m3u8",
      text: async () =>
        '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key.bin"\n#EXTINF:10\nfirst.ts',
    } as Response)
    .mockResolvedValue({ ok: true, text: readBody } as unknown as Response);
  expect(await checkAvailability("https://v.test/main.m3u8")).toBe("available");
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    "https://v.test/main.m3u8",
    "https://v.test/media/list.m3u8",
    "https://v.test/media/key.bin",
    "https://v.test/media/first.ts",
  ]);
  expect(readBody).not.toHaveBeenCalled();
});
test("at most two checks run concurrently, including a duplicate URL", async () => {
  let count = 0,
    maximum = 0;
  jest.spyOn(global, "fetch").mockImplementation(async () => {
    count += 1;
    maximum = Math.max(maximum, count);
    await new Promise((resolve) => setTimeout(resolve, 5));
    count -= 1;
    return { ok: false, status: 404 } as Response;
  });
  await Promise.all(
    ["a", "a", "b", "c", "d"].map((v) =>
      checkAvailability(`https://v.test/${v}.m3u8`),
    ),
  );
  expect(maximum).toBe(2);
});
