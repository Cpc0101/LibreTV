import {
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react-native";
import { Login } from "../components/login/Login";

const mockRouter = {
  canGoBack: () => true,
  back: jest.fn(),
  replace: jest.fn(),
};
const mockLogin = jest.fn();
const mockRedeem = jest.fn();

import { storage } from "@/utils/mmkv";

jest.mock("@/hooks/useAppRouter", () => ({
  __esModule: true,
  default: () => mockRouter,
}));
jest.mock("@/utils/libretv", () => ({
  loginLibreTV: (...args: unknown[]) => mockLogin(...args),
  redeemInviteCode: (...args: unknown[]) => mockRedeem(...args),
}));
beforeEach(() => {
  jest.clearAllMocks();
  storage.remove("libretvPendingInvite");
});
test("free invitation wording and an explicit return are visible", async () => {
  await render(<Login />);
  expect(
    screen.getByText("登录后填写领取的邀请码，即可免费观看。"),
  ).toBeTruthy();
  await fireEvent.press(screen.getByLabelText("返回浏览影片"));
  expect(mockRouter.back).toHaveBeenCalledTimes(1);
});
test("inactive accounts go straight to the invitation page after login", async () => {
  mockLogin.mockResolvedValue({
    token: "unit-test-token",
    phone: "13800000000",
    memberActive: false,
  });
  await render(<Login />);
  await fireEvent.press(screen.getByRole("button", { name: "登录" }));
  await waitFor(() =>
    expect(mockRouter.replace).toHaveBeenCalledWith("/(auth)/(tabs)/(mine)/"),
  );
});
test("active accounts retain the direct home path", async () => {
  mockLogin.mockResolvedValue({
    token: "unit-test-token",
    phone: "13800000000",
    memberActive: true,
  });
  await render(<Login />);
  await fireEvent.press(screen.getByRole("button", { name: "登录" }));
  await waitFor(() =>
    expect(mockRouter.replace).toHaveBeenCalledWith("/(auth)/(tabs)/(home)/"),
  );
});

test("login and registration never expose or automatically redeem an invitation", async () => {
  storage.set("libretvPendingInvite", "OLD-CODE");
  mockLogin.mockResolvedValue({
    token: "test",
    phone: "13800000000",
    memberActive: false,
  });
  await render(<Login />);
  expect(screen.queryByLabelText("邀请码")).toBeNull();
  await fireEvent.press(screen.getByText("没有账户，去注册"));
  expect(screen.queryByLabelText("邀请码")).toBeNull();
  await fireEvent.press(screen.getByRole("button", { name: "注册并登录" }));
  await waitFor(() =>
    expect(mockRouter.replace).toHaveBeenCalledWith("/(auth)/(tabs)/(mine)/"),
  );
  expect(mockRedeem).not.toHaveBeenCalled();
});
