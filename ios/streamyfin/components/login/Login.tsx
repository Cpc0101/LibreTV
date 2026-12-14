import { useEffect, useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  TextInput,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Text } from "@/components/common/Text";
import useRouter from "@/hooks/useAppRouter";
import { loginLibreTV } from "@/utils/libretv";
import { storage } from "@/utils/mmkv";

export function Login() {
  const router = useRouter();
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [register, setRegister] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const session = await loginLibreTV(phone, password, register);
      if (!alive.current) return;
      storage.set("libretvMode", "1");
      storage.set("token", session.token);
      storage.set("libretvToken", session.token);
      storage.set("libretvMember", session.memberActive ? "1" : "0");
      storage.set("user", JSON.stringify({ Name: session.phone }));
      router.replace(
        session.memberActive
          ? "/(auth)/(tabs)/(home)/"
          : "/(auth)/(tabs)/(mine)/",
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "登录失败，请重试");
    } finally {
      setBusy(false);
    }
  };
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: "#0e0e10" }}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          keyboardShouldPersistTaps='handled'
          contentContainerStyle={{ padding: 24, paddingBottom: 48 }}
        >
          <Pressable
            accessibilityRole='button'
            accessibilityLabel='返回浏览影片'
            onPress={() => {
              if (router.canGoBack()) router.back();
              else router.replace("/(auth)/(tabs)/(home)");
            }}
            style={{
              minHeight: 48,
              justifyContent: "center",
              marginBottom: 12,
            }}
          >
            <Text style={{ color: "#c9a0ff" }}>‹ 返回浏览影片</Text>
          </Pressable>
          <Text style={{ fontSize: 28, fontWeight: "700", color: "white" }}>
            {register ? "注册 MinoTV" : "登录 MinoTV"}
          </Text>
          <Text
            style={{
              color: "#aaa",
              marginTop: 12,
              marginBottom: 24,
              lineHeight: 22,
            }}
          >
            登录后填写领取的邀请码，即可免费观看。
          </Text>
          <TextInput
            accessibilityLabel='手机号'
            value={phone}
            onChangeText={setPhone}
            keyboardType='phone-pad'
            textContentType='telephoneNumber'
            placeholder='11 位手机号'
            placeholderTextColor='#777'
            style={field}
          />
          <TextInput
            accessibilityLabel='密码'
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoCapitalize='none'
            autoCorrect={false}
            textContentType={register ? "newPassword" : "password"}
            placeholder='密码，至少 6 位'
            placeholderTextColor='#777'
            returnKeyType='go'
            onSubmitEditing={() => void submit()}
            style={field}
          />
          {error ? (
            <Text style={{ color: "#f66", marginBottom: 12 }}>{error}</Text>
          ) : null}
          <Pressable
            accessibilityRole='button'
            onPress={() => void submit()}
            disabled={busy}
            style={button}
          >
            <Text style={{ color: "white", fontWeight: "700" }}>
              {busy ? "正在登录…" : register ? "注册并登录" : "登录"}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole='button'
            disabled={busy}
            onPress={() => {
              setRegister((value) => !value);
              setError("");
            }}
            style={{ marginTop: 12, minHeight: 48, justifyContent: "center" }}
          >
            <Text style={{ color: "#c9a0ff" }}>
              {register ? "已有账户，去登录" : "没有账户，去注册"}
            </Text>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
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
  minHeight: 48,
};
