import { useSetAtom } from "jotai";
import { useEffect, useState } from "react";
import { TextInput, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Text } from "@/components/common/Text";
import useRouter from "@/hooks/useAppRouter";
import { userAtom } from "@/providers/JellyfinProvider";
import { loginLibreTV, readMembership, refreshSku } from "@/utils/libretv";
import { storage } from "@/utils/mmkv";

export function Login() {
  const router = useRouter();
  const setUser = useSetAtom(userAtom);
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [register, setRegister] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [price, setPrice] = useState("19.9");
  const [days, setDays] = useState(365);
  const [membershipOn, setMembershipOn] = useState(true);

  useEffect(() => {
    readMembership().then((gate) => setMembershipOn(gate.enabled)).catch(() => {});
  }, []);

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      const session = await loginLibreTV(phone, password, register);
      setMembershipOn(session.membershipEnabled);
      const sku = session.membershipEnabled ? await refreshSku() : null;
      if (sku) {
        setPrice(sku.yearlyPriceYuan);
        setDays(sku.yearlyDays);
      }
      storage.set("libretvMode", "1");
      storage.set("token", session.token);
      storage.set("libretvToken", session.token);
      storage.set("libretvMembership", session.membershipEnabled ? "1" : "0");
      storage.set("libretvMember", !session.membershipEnabled || session.memberActive ? "1" : "0");
      storage.set("libretvPrice", sku?.yearlyPriceYuan || price);
      storage.set("libretvDays", String(sku?.yearlyDays || days));
      storage.set("user", JSON.stringify({ Id: session.phone, Name: session.phone }));
      setUser({ Id: session.phone, Name: session.phone });
      router.replace("/(auth)/(tabs)/(home)/");
    } catch (e) {
      setError(e instanceof Error ? e.message : "登录失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: "#0e0e10", padding: 24 }}>
      <Text style={{ fontSize: 28, fontWeight: "700", color: "white" }}>
        {register ? "注册" : "登录"}
      </Text>
      <Text style={{ color: "#aaa", marginTop: 8, marginBottom: 24 }}>
        {membershipOn ? `首次登录有 5 天会员。之后年费 ${price} 元 / ${days} 天。` : "登录后即可播放。"}
      </Text>
      <TextInput
        value={phone}
        onChangeText={setPhone}
        keyboardType="number-pad"
        placeholder="11 位手机号"
        placeholderTextColor="#777"
        style={field}
      />
      <TextInput
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        placeholder="密码，至少 6 位"
        placeholderTextColor="#777"
        style={field}
      />
      {error ? <Text style={{ color: "#f66", marginBottom: 12 }}>{error}</Text> : null}
      <TouchableOpacity onPress={submit} disabled={busy} style={button}>
        <Text style={{ color: "white", fontWeight: "700" }}>
          {busy ? "请稍候…" : register ? "注册并登录" : "登录"}
        </Text>
      </TouchableOpacity>
      <TouchableOpacity onPress={() => setRegister((value) => !value)} style={{ marginTop: 16 }}>
        <Text style={{ color: "#c9a0ff" }}>
          {register ? "已有账户，去登录" : "没有账户，去注册"}
        </Text>
      </TouchableOpacity>
    </SafeAreaView>
  );
}

const field = {
  backgroundColor: "#1c1c1f",
  color: "white",
  borderRadius: 12,
  paddingHorizontal: 14,
  paddingVertical: 14,
  marginBottom: 12,
};

const button = {
  backgroundColor: "#7c4dff",
  borderRadius: 12,
  alignItems: "center" as const,
  paddingVertical: 14,
};
