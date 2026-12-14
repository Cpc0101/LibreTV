import {
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react-native";
import { Home } from "../components/home/Home";

const mockPush = jest.fn();
const mockLatest = jest.fn();
const mockFetchSources = jest.fn();
const video = {
  id: "1",
  name: "没有封面也能播放",
  pic: "",
  sourceKey: "a",
  sourceName: "片源",
  playUrl: "https://a.test/1.m3u8",
};
jest.mock("@/hooks/useAppRouter", () => ({
  __esModule: true,
  default: () => ({ push: mockPush }),
}));
jest.mock("@/utils/libretv", () => ({
  fetchSources: () => mockFetchSources(),
  latestFrom: () => mockLatest(),
  readLibreTVToken: () => "unit-test-token",
  posterCandidates: (pic: string) => (pic ? [pic] : []),
}));
beforeEach(() => {
  jest.clearAllMocks();
  mockLatest.mockResolvedValue([video]);
  mockFetchSources.mockResolvedValue([
    { key: "a", name: "片源", url: "https://a.test" },
  ]);
});
test("film cards stay visible and playable even if their poster is unavailable", async () => {
  await render(<Home />);
  const poster = await screen.findByLabelText("播放 没有封面也能播放");
  await fireEvent.press(poster);
  expect(mockPush).toHaveBeenCalledWith({
    pathname: "/(auth)/player/libretv",
    params: {
      playUrl: video.playUrl,
      title: video.name,
      sourceName: video.sourceName,
    },
  });
});
test("failed refresh retains cached cards instead of blanking the list", async () => {
  mockLatest.mockResolvedValue([]);
  await render(<Home />);
  await screen.findByText("片源暂时未响应，可以下拉刷新重试 · 点击重试");
  expect(screen.getByLabelText("播放 没有封面也能播放")).toBeTruthy();
});
test("retry updates loaded cards when sources recover", async () => {
  mockLatest.mockResolvedValue([]);
  await render(<Home />);
  await screen.findByLabelText("重新加载片源");
  mockLatest.mockResolvedValue([{ ...video, id: "2", name: "恢复后影片" }]);
  await fireEvent.press(screen.getByLabelText("重新加载片源"));
  await screen.findByLabelText("播放 恢复后影片");
  await waitFor(() =>
    expect(screen.queryByLabelText("重新加载片源")).toBeNull(),
  );
});
test("home fetches two sources first and fetches the next pair only on demand", async () => {
  mockFetchSources.mockResolvedValue(
    Array.from({ length: 7 }, (_, i) => ({
      key: `lazy${i}`,
      name: `懒加载${i}`,
      url: `https://s${i}.test`,
    })),
  );
  await render(<Home />);
  await screen.findByText("加载更多片源");
  expect(mockLatest).toHaveBeenCalledTimes(2);
  await fireEvent.press(screen.getByText("加载更多片源"));
  await waitFor(() => expect(mockLatest).toHaveBeenCalledTimes(4));
});
