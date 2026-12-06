import { useEffect, useState } from "react";
import { Linking, Pressable, View } from "react-native";
import { Text } from "@/components/common/Text";
import { UNPAID_SENTENCE, confirmYearlyPayment, customerPaymentMessage, refreshSku, startYearlyCheckout } from "@/utils/libretv";

export function Purchase({ onClose, onPaid }: { onClose: () => void; onPaid: () => void }) {
  const [price, setPrice] = useState("19.9");
  const [days, setDays] = useState(365);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    refreshSku()
      .then((sku) => {
        if (!sku) return;
        setPrice(sku.yearlyPriceYuan);
        setDays(sku.yearlyDays);
      })
      .catch(() => {});
  }, []);

  const buy = async () => {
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

  const confirm = async () => {
    setBusy(true);
    setError("");
    try {
      if (await confirmYearlyPayment()) onPaid();
    } catch (e) {
      setError(customerPaymentMessage(e instanceof Error ? e.message : UNPAID_SENTENCE));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View
      style={{
        position: "absolute",
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        backgroundColor: "rgba(0,0,0,0.82)",
        justifyContent: "center",
        padding: 24,
      }}
    >
      <View style={{ backgroundColor: "#1c1c1f", borderRadius: 16, padding: 20 }}>
        <Text style={{ color: "white", fontSize: 22, fontWeight: "700" }}>MinoTV</Text>
        <Text style={{ color: "#ccc", marginTop: 10, lineHeight: 22 }}>
          {`${UNPAID_SENTENCE}。年费 ${price} 元 / ${days} 天，支付后可以播放。`}
        </Text>
        {error ? <Text style={{ color: "#f66", marginTop: 12 }}>{error}</Text> : null}
        <Pressable
          onPress={buy}
          disabled={busy}
          style={{ marginTop: 18, backgroundColor: "#7c4dff", borderRadius: 12, paddingVertical: 14, alignItems: "center" }}
        >
          <Text style={{ color: "white", fontWeight: "700" }}>{busy ? "请稍候…" : `购买年费 ${price} 元`}</Text>
        </Pressable>
        <Pressable
          onPress={confirm}
          disabled={busy}
          style={{ marginTop: 10, borderRadius: 12, paddingVertical: 14, alignItems: "center", borderWidth: 1, borderColor: "#555" }}
        >
          <Text style={{ color: "white" }}>我已完成支付</Text>
        </Pressable>
        <Pressable onPress={onClose} style={{ marginTop: 8, paddingVertical: 10, alignItems: "center" }}>
          <Text style={{ color: "#aaa" }}>返回</Text>
        </Pressable>
      </View>
    </View>
  );
}
