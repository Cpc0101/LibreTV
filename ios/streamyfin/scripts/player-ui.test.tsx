jest.mock("@expo/vector-icons/Ionicons", () => () => null);

import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react-native";
import Player from "../app/(auth)/player/libretv";

const mockApi = {
  destroy: jest.fn(async () => {}),
  play: jest.fn(async () => {}),
  pause: jest.fn(async () => {}),
  seekBy: jest.fn(async () => {}),
  seekTo: jest.fn(async () => {}),
  setSpeed: jest.fn(async () => {}),
  setZoomedToFill: jest.fn(async () => {}),
  getSubtitleTracks: jest.fn(async () => []),
  getAudioTracks: jest.fn(async () => []),
};
let mockProps: any;
const mockRouter = {
  canGoBack: () => true,
  back: jest.fn(),
  replace: jest.fn(),
};
const mockMembership = jest.fn();
const mockResolve = jest.fn();
jest.mock("expo-router", () => ({
  useLocalSearchParams: () => ({
    title: "影片",
    playUrl: "第1集$https://a.test/1.m3u8#第2集$https://a.test/2.m3u8",
  }),
  useRouter: () => mockRouter,
}));
jest.mock("@/utils/libretv", () => ({
  readMembership: (...args: unknown[]) => mockMembership(...args),
  resolvePlaybackUrl: (...args: unknown[]) => mockResolve(...args),
}));
jest.mock("@/modules/mpv-player", () => {
  const React = require("react");
  const { View } = require("react-native");
  return {
    MpvPlayerView: React.forwardRef((props: any, ref: any) => {
      mockProps = props;
      React.useImperativeHandle(ref, () => mockApi);
      return <View testID='mpv-surface' />;
    }),
  };
});
beforeEach(() => {
  jest.clearAllMocks();
  mockMembership.mockResolvedValue({ loggedIn: true, memberActive: true });
  mockResolve.mockImplementation(async (url: string) => url);
});
async function ready() {
  await render(<Player />);
  await screen.findByTestId("mpv-surface");
  await act(async () =>
    mockProps.onPlaybackStateChange({
      nativeEvent: { isReadyToSeek: true, isLoading: false },
    }),
  );
  await act(async () =>
    mockProps.onProgress({ nativeEvent: { position: 20, duration: 100 } }),
  );
}
test("shows feedback and a working return button during account verification", async () => {
  mockMembership.mockReturnValue(new Promise(() => {}));
  await render(<Player />);
  expect(screen.getByText("正在准备播放…")).toBeTruthy();
  await fireEvent.press(screen.getByLabelText("返回"));
  expect(mockRouter.back).toHaveBeenCalledTimes(1);
});
test("pause and seek buttons drive the retained MPV engine", async () => {
  await ready();
  await fireEvent.press(screen.getByLabelText("暂停"));
  expect(mockApi.pause).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByLabelText("继续播放"));
  expect(mockApi.play).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByLabelText("快进 10 秒"));
  expect(mockApi.seekBy).toHaveBeenCalledWith(10);
});
test("exit destroys the player before returning and ignores repeated presses", async () => {
  await ready();
  await fireEvent.press(screen.getByLabelText("返回"));
  await fireEvent.press(screen.getByLabelText("返回"));
  expect(mockApi.destroy).toHaveBeenCalled();
  expect(mockRouter.back).toHaveBeenCalledTimes(1);
});
test("failure has retry feedback rather than a bare black screen", async () => {
  mockResolve.mockResolvedValue("");
  await render(<Player />);
  await screen.findByText("这条播放线路暂时不可用，请重试或选择其他片源");
  mockResolve.mockResolvedValue("https://a.test/1.m3u8");
  await fireEvent.press(screen.getByLabelText("重试"));
  await screen.findByTestId("mpv-surface");
});
test("next episode is resolved and remounts the video surface", async () => {
  await ready();
  await fireEvent.press(screen.getByLabelText("下一集"));
  await waitFor(() =>
    expect(mockResolve).toHaveBeenLastCalledWith("https://a.test/2.m3u8"),
  );
  await waitFor(() =>
    expect(mockProps.source.url).toBe("https://a.test/2.m3u8"),
  );
});
test("unactivated accounts get invitation instructions and never start a stream", async () => {
  mockMembership.mockResolvedValue({ loggedIn: true, memberActive: false });
  await render(<Player />);
  await screen.findByText("领取并填写邀请码后即可观看");
  expect(mockResolve).not.toHaveBeenCalled();
});

test("keeps transport in the compact bottom toolbar rather than covering video", async () => {
  await ready();
  const bottom = screen.getByTestId("player-bottom-controls");
  expect(within(bottom).getByLabelText("暂停")).toBeTruthy();
  expect(within(bottom).getByLabelText("后退 10 秒")).toBeTruthy();
  expect(within(bottom).getByLabelText("快进 10 秒")).toBeTruthy();
  expect(screen.getByTestId("player-header")).toHaveStyle({ width: 420 });
  expect(screen.getByTestId("player-action-strip").props.horizontal).toBe(true);
  for (const label of [
    "1× 倍速",
    "字幕 / 音轨",
    "选集",
    "下一集",
    "填满画面",
    "画中画",
  ]) {
    expect(within(bottom).getByLabelText(label)).toBeTruthy();
  }
});
test("tapping the video hides all control overlays and restores them", async () => {
  await ready();
  await fireEvent.press(screen.getByLabelText("显示播放控制"));
  expect(screen.queryByTestId("player-header")).toBeNull();
  expect(screen.queryByTestId("player-bottom-controls")).toBeNull();
  expect(screen.getByTestId("mpv-surface")).toBeTruthy();
  await fireEvent.press(screen.getByLabelText("显示播放控制"));
  expect(screen.getByLabelText("暂停")).toBeTruthy();
});
test("the retained seek bar commits dragged positions", async () => {
  await ready();
  const bar = screen.getByLabelText("播放进度");
  await fireEvent(bar, "layout", { nativeEvent: { layout: { width: 200 } } });
  await fireEvent(bar, "responderGrant", { nativeEvent: { locationX: 100 } });
  await fireEvent(bar, "responderRelease");
  expect(mockApi.seekTo).toHaveBeenCalledWith(50);
});

test("startup shows a non-black loading page until progress begins, not just seek readiness", async () => {
  await render(<Player />);
  await screen.findByTestId("mpv-surface");
  expect(screen.getByTestId("player-loading-backdrop")).toHaveStyle({
    backgroundColor: "#171421",
  });
  await act(async () =>
    mockProps.onPlaybackStateChange({
      nativeEvent: { isReadyToSeek: true, isLoading: false },
    }),
  );
  expect(screen.getByTestId("player-loading-card")).toBeTruthy();
  await act(async () =>
    mockProps.onProgress({ nativeEvent: { position: 1, duration: 100 } }),
  );
  expect(screen.queryByTestId("player-loading-card")).toBeNull();
  expect(screen.queryByTestId("player-loading-backdrop")).toBeNull();
});
test("mid-stream buffering shows loading without replacing the video with a backdrop", async () => {
  await ready();
  await act(async () =>
    mockProps.onPlaybackStateChange({
      nativeEvent: { isLoading: true, isReadyToSeek: true },
    }),
  );
  expect(screen.getByTestId("player-loading-card")).toBeTruthy();
  expect(screen.getByText("正在加载后续画面，请稍候")).toBeTruthy();
  expect(screen.queryByTestId("player-loading-backdrop")).toBeNull();
  expect(screen.getByTestId("mpv-surface")).toBeTruthy();
  await act(async () =>
    mockProps.onPlaybackStateChange({ nativeEvent: { isLoading: false } }),
  );
  expect(screen.queryByTestId("player-loading-card")).toBeNull();
});
test("switching episodes restores the loading page", async () => {
  await ready();
  mockResolve.mockReturnValue(new Promise(() => {}));
  await fireEvent.press(screen.getByLabelText("下一集"));
  expect(screen.getByTestId("player-loading-backdrop")).toBeTruthy();
  expect(screen.getByText("正在准备播放…")).toBeTruthy();
});
