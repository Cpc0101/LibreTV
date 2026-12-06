import { useCallback, useState } from "react";
import { Linking, Pressable, ScrollView, TextInput } from "react-native";
import { useFocusEffect } from "expo-router";
import { Text } from "@/components/common/Text";
import useRouter from "@/hooks/useAppRouter";
import { UNPAID_SENTENCE, confirmYearlyPayment, customerPaymentMessage, readMembership, redeemInviteCode, startYearlyCheckout } from "@/utils/libretv";

function accessLabel(until: number | null, active: boolean) {
  if (active && until != null) {
    const when = new Date(until).toLocaleString("zh-CN", {
      timeZone: "Asia/Shanghai",
      hour12: false,
    });
    return `已购买至 ${when}`;
  }
  if (active) return "可以观看";
  return UNPAID_SENTENCE;
}

export default function MinePage() {
  const router = useRouter();
  const [loggedIn, setLoggedIn] = useState(false);
  const [phone, setPhone] = useState("");
  const [active, setActive] = useState(false);
  const [until, setUntil] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [invite, setInvite] = useState("");
  const [inviteError, setInviteError] = useState("");
  const [busy, setBusy] = useState(false);

  useFocusEffect(useCallback(() => {
    let alive = true;
    readMembership().then((account) => {
      if (!alive) return;
      setLoggedIn(account.loggedIn);
      setPhone(account.phone);
      setActive(account.memberActive);
      setUntil(account.memberUntil);
    });
    return () => {
      alive = false;
    };
  }, []));

  const refresh = () => readMembership().then((account) => {
    setLoggedIn(account.loggedIn);
    setPhone(account.phone);
    setActive(account.memberActive);
    setUntil(account.memberUntil);
  });

  const buy = async () => {
    if (!loggedIn) {
      router.replace("/login");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await Linking.openURL(await startYearlyCheckout());
    } catch (e) {
      setError(customerPaymentMessage(e instanceof Error ? e.message : UNPAID_SENTENCE));
    } finally {
      setBusy(false);
    }
  };

  const confirmPaid = async () => {
    setBusy(true);
    setError("");
    try {
      await confirmYearlyPayment();
      await refresh();
    } catch (e) {
      setError(customerPaymentMessage(e instanceof Error ? e.message : UNPAID_SENTENCE));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: "#0e0e10" }} contentContainerStyle={{ padding: 16, paddingTop: 72 }}>
      <Text style={{ color: "white", fontSize: 28, fontWeight: "700" }}>MinoTV</Text>
      <Text style={{ color: "#aaa", marginTop: 18 }}>登录状态</Text>
      <Text style={{ color: "white", fontSize: 18, marginTop: 4 }}>{loggedIn ? "已登录" : "未登录"}</Text>
      <Text style={{ color: "#aaa", marginTop: 18 }}>账号</Text>
      <Text style={{ color: "white", fontSize: 18, marginTop: 4 }}>{phone || "—"}</Text>
      <Text style={{ color: "#aaa", marginTop: 18 }}>会员</Text>
      <Text style={{ color: "white", fontSize: 18, marginTop: 4 }}>{accessLabel(until, active)}</Text>
      <Text style={{ color: "#aaa", marginTop: 8 }}>年费 19.9 元 / 365 天</Text>
      {loggedIn ? null : (
        <Pressable
          onPress={() => router.replace("/login")}
          style={{ marginTop: 20, backgroundColor: "#1c1c1f", borderRadius: 12, paddingVertical: 14, alignItems: "center" }}
        >
          <Text style={{ color: "white", fontWeight: "700" }}>去登录</Text>
        </Pressable>
      )}
      {error ? <Text style={{ color: "#f66", marginTop: 12 }}>{error}</Text> : null}
      <Pressable
        onPress={buy}
        disabled={busy}
        style={{ marginTop: 20, backgroundColor: "#fff", borderRadius: 12, paddingVertical: 14, alignItems: "center" }}
      >
        <Text style={{ color: "#111", fontWeight: "700" }}>{busy ? "请稍候…" : "购买年费会员 19.9 元 / 365 天"}</Text>
      </Pressable>
      <Pressable
        onPress={confirmPaid}
        disabled={busy}
        style={{ marginTop: 10, borderRadius: 12, paddingVertical: 14, alignItems: "center", borderWidth: 1, borderColor: "#555" }}
      >
        <Text style={{ color: "white" }}>我已完成支付</Text>
      </Pressable>
      {loggedIn ? (
        <>
          <Text style={{ color: "#aaa", marginTop: 28 }}>邀请码</Text>
          <TextInput
            value={invite}
            onChangeText={setInvite}
            autoCapitalize="characters"
            autoCorrect={false}
            placeholder="请输入邀请码"
            placeholderTextColor="#777"
            style={{ marginTop: 8, backgroundColor: "#1c1c1f", color: "white", borderRadius: 12, padding: 14 }}
          />
          {inviteError ? <Text style={{ color: "#f66", marginTop: 12 }}>{inviteError}</Text> : null}
          <Pressable
            onPress={async () => {
              setBusy(true);
              setInviteError("");
              try {
                await redeemInviteCode(invite);
                setInvite("");
                await refresh();
              } catch (e) {
                const message = e instanceof Error ? e.message : "";
                setInviteError(message === "请稍后再试" || message === "请先登录" ? message : "邀请码不正确");
              } finally {
                setBusy(false);
              }
            }}
            disabled={busy}
            style={{ marginTop: 10, borderRadius: 12, paddingVertical: 14, alignItems: "center", borderWidth: 1, borderColor: "#555" }}
          >
            <Text style={{ color: "white" }}>{busy ? "请稍候…" : "使用邀请码"}</Text>
          </Pressable>
        </>
      ) : null}
    </ScrollView>
  );
}
