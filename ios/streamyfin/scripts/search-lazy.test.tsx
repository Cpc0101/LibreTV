import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react-native";
import SearchPage from "../app/(auth)/(tabs)/(search)/index";

const mockCatalog = jest.fn();
const mockSources = jest.fn();
const mockPush = jest.fn();
jest.mock("@/hooks/useAppRouter", () => ({
  __esModule: true,
  default: () => ({ push: mockPush }),
}));
jest.mock("@/utils/libretv", () => ({
  fetchSources: (...args: unknown[]) => mockSources(...args),
  catalogPage: (...args: unknown[]) => mockCatalog(...args),
  readLibreTVToken: () => "test",
  posterCandidates: () => [],
}));
beforeEach(() => {
  jest.clearAllMocks();
  mockSources.mockResolvedValue(
    Array.from({ length: 7 }, (_, i) => ({
      key: `${i}`,
      name: `${i}`,
      url: `https://s${i}.test/api`,
    })),
  );
  mockCatalog.mockImplementation(async (source) => ({
    hasMore: false,
    videos: Array.from({ length: 20 }, (_, i) => ({
      id: `${i}`,
      name: `狂飙${source.key}-${i}`,
      sourceKey: source.key,
      sourceName: source.name,
      playUrl: "https://v.test/movie.m3u8",
      pic: "",
    })),
  }));
});
test("popular search starts with twelve results and loads from its buffer on demand", async () => {
  await render(<SearchPage />);
  await fireEvent.changeText(screen.getByPlaceholderText("搜片名"), "狂飙");
  await fireEvent.press(screen.getByRole("button", { name: "搜索" }));
  await screen.findByText(/已显示 12 个结果/);
  expect(mockCatalog).toHaveBeenCalledTimes(2);
  await fireEvent.press(screen.getByText("加载更多"));
  await screen.findByText(/已显示 24 个结果/);
  expect(mockCatalog).toHaveBeenCalledTimes(2);
});
test("editing a new keyword aborts the old query and suppresses late results", async () => {
  const resolves: ((value: { videos: never[]; hasMore: boolean }) => void)[] =
    [];
  mockCatalog.mockImplementation(
    () =>
      new Promise((done) => {
        resolves.push(done);
      }),
  );
  await render(<SearchPage />);
  await fireEvent.changeText(screen.getByPlaceholderText("搜片名"), "旧片名");
  await act(() => {
    void screen.getByPlaceholderText("搜片名").props.onSubmitEditing();
  });
  await waitFor(() => expect(mockCatalog).toHaveBeenCalledTimes(2));
  const signal = mockCatalog.mock.calls[0][3] as AbortSignal;
  await fireEvent.changeText(screen.getByPlaceholderText("搜片名"), "新片名");
  expect(signal.aborted).toBe(true);
  await act(() => {
    resolves.forEach((done) => {
      done({ videos: [], hasMore: false });
    });
  });
  expect(screen.queryByText(/已显示/)).toBeNull();
});
