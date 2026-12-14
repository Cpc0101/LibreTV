import {
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react-native";
import { storage } from "@/utils/mmkv";
import MinePage from "../app/(auth)/(tabs)/(mine)/index";

const mockPush = jest.fn();
const mockRead = jest.fn();
const mockRedeem = jest.fn();
jest.mock("@/hooks/useAppRouter", () => ({
  __esModule: true,
  default: () => ({ push: mockPush }),
}));
jest.mock("expo-router", () => ({
  useFocusEffect: (callback: () => unknown) => {
    require("react").useEffect(callback, [callback]);
  },
}));
jest.mock("@/utils/libretv", () => ({
  readMembership: () => mockRead(),
  redeemInviteCode: (...args: unknown[]) => mockRedeem(...args),
}));
beforeEach(() => {
  jest.clearAllMocks();
  storage.remove("libretvPendingInvite");
});
test("logged-out visitors cannot enter an invitation", async () => {
  mockRead.mockResolvedValue({ loggedIn: false, memberActive: false });
  await render(<MinePage />);
  await waitFor(() => expect(screen.getByText("登录 / 注册")).toBeTruthy());
  expect(screen.queryByLabelText("邀请码")).toBeNull();
  expect(screen.queryByText("购买年费会员")).toBeNull();
  expect(mockRedeem).not.toHaveBeenCalled();
});
test("logged-in inactive accounts can submit an invitation", async () => {
  mockRead.mockResolvedValue({ loggedIn: true, memberActive: false });
  mockRedeem.mockResolvedValue(undefined);
  await render(<MinePage />);
  await waitFor(() => expect(screen.getByLabelText("邀请码")).toBeTruthy());
  await fireEvent.changeText(screen.getByLabelText("邀请码"), "FREE");
  await fireEvent.press(screen.getByRole("button", { name: "激活邀请码" }));
  await waitFor(() => expect(mockRedeem).toHaveBeenCalledWith("FREE"));
});
