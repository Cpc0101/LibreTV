export const LIBRETV_ORIGIN = "https://libretv.minocc.top";
export const PERPAY_SKU_URL =
  "https://pay.minocc.top/api/public/v1/skus?origin=https://libretv.minocc.top";

export type LibreSource = { key: string; name: string; url: string };
export type LibreVideo = {
  id: string;
  name: string;
  pic: string;
  sourceKey: string;
  sourceName: string;
  playUrl: string;
};

export function nationalMobile(raw: string) {
  let digits = raw.replace(/\D/g, "");
  if (digits.startsWith("0086")) digits = digits.slice(4);
  else if (digits.startsWith("86") && digits.length > 11) digits = digits.slice(2);
  return digits;
}

async function readJson(url: string, init?: RequestInit) {
  const response = await fetch(url, init);
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    throw new Error(String(body.error || `服务器返回 ${response.status}`));
  }
  return body;
}

export async function loginLibreTV(phone: string, password: string, register: boolean) {
  const digits = nationalMobile(phone);
  if (digits.length !== 11 || !digits.startsWith("1")) {
    throw new Error("手机号格式不对，需要 11 位数字");
  }
  if (password.length < 6) throw new Error("密码至少 6 位");
  const body = await readJson(
    `${LIBRETV_ORIGIN}/api/account/${register ? "register" : "login"}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ phone: digits, password }),
    },
  );
  const token = String(body.token || "");
  if (!token) throw new Error("服务器返回数据异常");
  return {
    token,
    phone: String(body.phone || digits),
    memberActive: body.memberActive === true,
    yearlyPriceYuan: "19.9",
    yearlyDays: 365,
  };
}

export async function refreshSku() {
  const response = await fetch(PERPAY_SKU_URL);
  if (!response.ok) return null;
  const body = (await response.json()) as { data?: { skus?: { amountCents?: number; periodDays?: number }[] } };
  const sku = body.data?.skus?.[0];
  if (!sku?.amountCents || !sku.periodDays) return null;
  const yuan = (sku.amountCents / 100).toFixed(sku.amountCents % 100 === 0 ? 0 : 1);
  return { yearlyPriceYuan: yuan, yearlyDays: sku.periodDays };
}

export async function fetchSources(): Promise<LibreSource[]> {
  const body = await readJson(`${LIBRETV_ORIGIN}/api/status`);
  const rows = (body.defaultSources as { key?: string; name?: string; url?: string }[]) || [];
  return rows.flatMap((row, index) => {
    const name = row.name?.trim() || "";
    const url = row.url?.trim() || "";
    if (!name || !/^https?:\/\//.test(url)) return [];
    return [{ key: row.key || `env_${index}`, name, url }];
  });
}

export async function latestFrom(source: LibreSource): Promise<LibreVideo[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const target = `${source.url}${source.url.includes("?") ? "&" : "?"}ac=detail&pg=1`;
    const response = await fetch(target, { signal: controller.signal });
    if (!response.ok) return [];
    const body = (await response.json()) as { list?: Record<string, unknown>[] };
    return (body.list || []).slice(0, 12).flatMap((item) => {
      const id = String(item.vod_id ?? "");
      const name = String(item.vod_name ?? "");
      const playUrl = String(item.vod_play_url ?? "");
      if (!id || !name || !playUrl) return [];
      return [{
        id,
        name,
        pic: String(item.vod_pic ?? ""),
        sourceKey: source.key,
        sourceName: source.name,
        playUrl,
      }];
    });
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export function firstPlayableUrl(playUrl: string) {
  const group = playUrl.split("$$$")[0] || "";
  const first = group.split("#")[0] || "";
  const parts = first.split("$");
  return parts.length >= 2 ? parts[1] : "";
}
