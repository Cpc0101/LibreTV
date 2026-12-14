import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import {
  ActivityIndicator,
  Linking,
  Pressable,
  ScrollView,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Text } from "@/components/common/Text";
import useRouter from "@/hooks/useAppRouter";
import {
  confirmYearlyPayment,
  customerPaymentMessage,
  type LibreAccount,
  readMembership,
  redeemInviteCode,
  startYearlyCheckout,
} from "@/utils/libretv";

export default function MinePage() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [account, setAccount] = useState<LibreAccount | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [invite, setInvite] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(
    async () => setAccount(await readMembership()),
    [],
  );
  useFocusEffect(
    useCallback(() => {
      let alive = true;
      setLoading(true);
      setError("");
      readMembership()
        .then((next) => {
          if (alive) setAccount(next);
        })
        .catch((e) => {
          if (alive)
            setError(e instanceof Error ? e.message : "账户加载失败，请重试");
        })
        .finally(() => {
          if (alive) setLoading(false);
        });
      return () => {
        alive = false;
      };
    }, []),
  );
  const action = async (work: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : "操作未完成，请重试");
    } finally {
      setBusy(false);
    }
  };
  const buttonStyle = {
    marginTop: 12,
    backgroundColor: "#3b2b54",
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: "center" as const,
    minHeight: 48,
  };
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: "#0e0e10" }}
      keyboardShouldPersistTaps='handled'
      contentContainerStyle={{
        padding: 20,
        paddingTop: insets.top + 12,
        paddingBottom: 32,
      }}
    >
      <Text style={{ color: "white", fontSize: 28, fontWeight: "700" }}>
        我的
      </Text>
      <View
        style={{
          marginTop: 24,
          padding: 18,
          borderRadius: 16,
          backgroundColor: "#1c1c23",
        }}
      >
        <Text style={{ color: "white", fontSize: 18, fontWeight: "600" }}>
          {account?.phone || "未登录"}
        </Text>
        <Text style={{ color: "#b7a3d3", marginTop: 10, lineHeight: 22 }}>
          {loading
            ? "正在核对观看权限…"
            : account?.memberActive
              ? account.invited
                ? "邀请码已激活 · 可以免费观看"
                : "已开通观看权限"
              : "找我领取邀请码，激活后即可免费观看"}
        </Text>
        {loading ? (
          <ActivityIndicator color='#c9a0ff' style={{ marginTop: 12 }} />
        ) : null}
      </View>
      {!account?.loggedIn && !loading ? (
        <Pressable
          accessibilityRole='button'
          onPress={() => router.push("/login")}
          style={buttonStyle}
        >
          <Text style={{ color: "white", fontWeight: "700" }}>登录 / 注册</Text>
        </Pressable>
      ) : null}
      {error ? (
        <Text style={{ color: "#ffb1a8", marginTop: 16 }}>{error}</Text>
      ) : null}
      {message ? (
        <Text style={{ color: "#a4e0b7", marginTop: 16 }}>{message}</Text>
      ) : null}
      {!loading && account?.loggedIn && !account.memberActive ? (
        <>
          <Text
            style={{
              color: "white",
              fontSize: 18,
              fontWeight: "600",
              marginTop: 24,
            }}
          >
            免费邀请码
          </Text>
          <Text style={{ color: "#aaa", marginTop: 8 }}>
            输入领取的邀请码，立即激活观看权限
          </Text>
          <TextInput
            accessibilityLabel='邀请码'
            value={invite}
            onChangeText={setInvite}
            autoCapitalize='characters'
            autoCorrect={false}
            placeholder='请输入邀请码'
            placeholderTextColor='#777'
            returnKeyType='done'
            style={{
              marginTop: 12,
              backgroundColor: "#1c1c23",
              color: "white",
              borderRadius: 12,
              padding: 14,
            }}
          />
          <Pressable
            accessibilityRole='button'
            disabled={busy || !invite.trim()}
            onPress={() =>
              void action(async () => {
                await redeemInviteCode(invite);
                await refresh();
                setInvite("");
                setMessage("邀请码已激活，可以去选片啦");
              })
            }
            style={[buttonStyle, { opacity: busy || !invite.trim() ? 0.5 : 1 }]}
          >
            <Text style={{ color: "white", fontWeight: "700" }}>
              {busy ? "正在激活…" : "激活邀请码"}
            </Text>
          </Pressable>
        </>
      ) : null}
      {account?.loggedIn && !account.memberActive ? (
        <>
          <Text style={{ color: "#888", marginTop: 28 }}>
            没有邀请码？也可以购买年费会员：19.9 元 / 365 天
          </Text>
          <Pressable
            accessibilityRole='button'
            disabled={busy}
            style={[buttonStyle, { backgroundColor: "#1c1c23" }]}
            onPress={() =>
              void action(async () => {
                try {
                  await Linking.openURL(await startYearlyCheckout());
                } catch (e) {
                  throw new Error(
                    customerPaymentMessage(e instanceof Error ? e.message : ""),
                  );
                }
              })
            }
          >
            <Text style={{ color: "#bbb" }}>购买年费会员</Text>
          </Pressable>
          <Pressable
            accessibilityRole='button'
            disabled={busy}
            style={[buttonStyle, { backgroundColor: "#1c1c23" }]}
            onPress={() =>
              void action(async () => {
                await confirmYearlyPayment();
                await refresh();
                setMessage("观看权限已更新");
              })
            }
          >
            <Text style={{ color: "#bbb" }}>我已完成支付，刷新权限</Text>
          </Pressable>
        </>
      ) : null}
      {!loading ? (
        <Pressable
          accessibilityRole='button'
          disabled={busy}
          onPress={() => void action(refresh)}
          style={{ paddingVertical: 16, marginTop: 12 }}
        >
          <Text style={{ color: "#aaa", textAlign: "center" }}>
            刷新账户状态
          </Text>
        </Pressable>
      ) : null}
    </ScrollView>
  );
}
