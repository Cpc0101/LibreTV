import { storage } from "@/utils/mmkv";
import { parseEpisodes } from "@/utils/playback";

export const LIBRETV_ORIGIN = "https://libretv.minocc.top";
export const PERPAY_BUY_URL =
  "https://pay.minocc.top/shop?hostname=libretv.minocc.top";
export const PERPAY_SKU_URL =
  "https://pay.minocc.top/api/public/v1/skus?origin=https://libretv.minocc.top";

export function readLibreTVToken(): string {
  return (
    storage.getString("libretvToken") ||
    (storage.getString("libretvMode") === "1"
      ? storage.getString("token")
      : "") ||
    ""
  );
}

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
  else if (digits.startsWith("86") && digits.length > 11)
    digits = digits.slice(2);
  return digits;
}

async function readJson(url: string, init?: RequestInit) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  const cancel = () => controller.abort();
  init?.signal?.addEventListener("abort", cancel, { once: true });
  if (init?.signal?.aborted) controller.abort();
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    const body = (await response.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    if (!response.ok)
      throw new Error(String(body.error || `服务器返回 ${response.status}`));
    return body;
  } catch (e) {
    if (controller.signal.aborted) throw new Error("网络连接超时，请重试");
    throw e;
  } finally {
    clearTimeout(timer);
    init?.signal?.removeEventListener("abort", cancel);
  }
}

export async function loginLibreTV(
  phone: string,
  password: string,
  register: boolean,
) {
  const digits = nationalMobile(phone);
  if (digits.length !== 11 || !digits.startsWith("1")) {
    throw new Error("手机号格式不对，需要 11 位数字");
  }
  if (password.length < 6) throw new Error("密码至少 6 位");
  const body = await readJson(
    `${LIBRETV_ORIGIN}/api/account/${register ? "register" : "login"}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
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

export type LibreAccount = {
  loggedIn: boolean;
  phone: string;
  memberActive: boolean;
  memberUntil: number | null;
  invited: boolean;
};

/** 向账户接口核对是否已购买年费。核对失败时不允许播放，避免沿用旧的试用标记。 */
export async function readMembership(): Promise<LibreAccount> {
  const token = readLibreTVToken();
  let phone = "";
  try {
    phone = String(
      (JSON.parse(storage.getString("user") || "{}") as { Name?: string })
        .Name || "",
    );
  } catch {
    phone = "";
  }
  if (!token)
    return {
      loggedIn: false,
      phone,
      memberActive: false,
      memberUntil: null,
      invited: false,
    };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  let body: Record<string, unknown>;
  try {
    const response = await fetch(`${LIBRETV_ORIGIN}/api/account/me`, {
      signal: controller.signal,
      headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
    });
    if (response.status === 401 || response.status === 403) {
      return {
        loggedIn: false,
        phone,
        memberActive: false,
        memberUntil: null,
        invited: false,
      };
    }
    if (!response.ok) throw new Error("账户暂时无法验证，请重试");
    body = await response.json();
  } catch {
    throw new Error("账户暂时无法验证，请检查网络后重试");
  } finally {
    clearTimeout(timer);
  }
  // 旧服务端会带 membershipEnabled，并且把 5 天试用当成已开通。那种响应不能播放。
  const legacyTrial = typeof body?.membershipEnabled === "boolean";
  const invited = body?.invited === true;
  const memberActive =
    !legacyTrial &&
    (body?.paid === true || body?.memberActive === true || invited);
  const memberUntil =
    typeof body?.memberUntil === "number" ? body.memberUntil : null;
  if (typeof body?.phone === "string" && body.phone) phone = body.phone;
  storage.set("libretvMember", memberActive ? "1" : "0");
  return { loggedIn: true, phone, memberActive, memberUntil, invited };
}

export async function redeemInviteCode(code: string): Promise<void> {
  const token = readLibreTVToken();
  if (!token) throw new Error("请先登录");
  let response: Response;
  try {
    response = await fetch(`${LIBRETV_ORIGIN}/api/account/invite`, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ code: code.trim() }),
    });
  } catch {
    throw new Error("请稍后再试");
  }
  if (response.status === 429) throw new Error("请稍后再试");
  if (!response.ok) throw new Error("邀请码不正确");
}

export const UNPAID_SENTENCE = "您还没有支付订单";

/** 会员和播放路径只对顾客说话，不提配置、密钥或内部编号。 */
export function customerPaymentMessage(raw: unknown): string {
  const text = String(raw ?? "").trim();
  if (
    !text ||
    /配置|密钥|sku|client|secret|内部|收银台|m3u8|不正确|不完整/i.test(text)
  )
    return UNPAID_SENTENCE;
  if (/还没有|未支付|没有支付|不是会员|没有付费/.test(text))
    return UNPAID_SENTENCE;
  if (/无法|失败|无效|不一致/.test(text)) return "暂时无法完成付款，请稍后再试";
  return text;
}

export async function startYearlyCheckout(): Promise<string> {
  const token = storage.getString("libretvToken") || "";
  const response = await fetch(
    `${LIBRETV_ORIGIN}/api/account/membership/checkout`,
    {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: "{}",
    },
  );
  const body = (await response.json().catch(() => ({}))) as Record<
    string,
    unknown
  >;
  if (!response.ok)
    throw new Error(customerPaymentMessage(body.error || UNPAID_SENTENCE));
  const url = String(body.checkoutUrl || "");
  if (!url.startsWith("https://"))
    throw new Error(customerPaymentMessage("收银台地址无效"));
  return url;
}

export async function confirmYearlyPayment(): Promise<boolean> {
  const token = storage.getString("libretvToken") || "";
  const response = await fetch(
    `${LIBRETV_ORIGIN}/api/account/membership/confirm`,
    {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: "{}",
    },
  );
  const body = (await response.json().catch(() => ({}))) as Record<
    string,
    unknown
  >;
  if (!response.ok)
    throw new Error(customerPaymentMessage(body.error || UNPAID_SENTENCE));
  const paid = body.paid === true || body.memberActive === true;
  storage.set("libretvMember", paid ? "1" : "0");
  if (!paid)
    throw new Error(customerPaymentMessage(body.error || UNPAID_SENTENCE));
  return true;
}

export function posterCandidates(pic: string): string[] {
  const url = normalizePic(pic);
  if (!url) return [];
  const converted = `https://images.weserv.nl/?url=${encodeURIComponent(url.replace(/^https?:\/\//, ""))}&w=300&h=430&fit=cover&output=jpg`;
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return [];
  }
  // JPEG conversion gives the native decoder a bounded-size fallback for failed image hosts.
  const preferConverted = /(^|\.)(jinyingimage\.com|mdzypic\.com)$/.test(host);
  return preferConverted ? [converted, url] : [url, converted];
}
export function posterUri(pic: string): string {
  return posterCandidates(pic)[0] || "";
}

function normalizePic(raw: string): string {
  const text = raw.trim().replace(/\\\//g, "/");
  const match = text.match(/https?:\/\/[^\s"'<>]+/i);
  if (!match) return "";
  return match[0].replace(/[),;]+$/, "");
}

export async function refreshSku() {
  const response = await fetch(PERPAY_SKU_URL);
  if (!response.ok) return null;
  const body = (await response.json()) as {
    data?: { skus?: { amountCents?: number; periodDays?: number }[] };
  };
  const sku = body.data?.skus?.[0];
  if (!sku?.amountCents || !sku.periodDays) return null;
  const yuan = (sku.amountCents / 100).toFixed(
    sku.amountCents % 100 === 0 ? 0 : 1,
  );
  return { yearlyPriceYuan: yuan, yearlyDays: sku.periodDays };
}

export async function fetchSources(
  signal?: AbortSignal,
): Promise<LibreSource[]> {
  const body = await new Promise<Record<string, unknown>>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("服务器没有在时限内响应")),
      15000,
    );
    readJson(`${LIBRETV_ORIGIN}/api/status`, { signal }).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error("加载失败"));
      },
    );
  });
  const rows =
    (body.defaultSources as { key?: string; name?: string; url?: string }[]) ||
    [];
  return rows.flatMap((row, index) => {
    const name = row.name?.trim() || "";
    const url = row.url?.trim() || "";
    if (!name || !/^https?:\/\//.test(url)) return [];
    return [{ key: row.key || `env_${index}`, name, url }];
  });
}

function cmsUrl(source: LibreSource, query: string) {
  return `${source.url}${source.url.includes("?") ? "&" : "?"}${query}`;
}

function toVideos(
  source: LibreSource,
  rows: Record<string, unknown>[],
  limit: number,
): LibreVideo[] {
  return rows.slice(0, limit).flatMap((item) => {
    const id = String(item.vod_id ?? "");
    const name = String(item.vod_name ?? "").trim();
    const playUrl = String(item.vod_play_url ?? "");
    if (
      !id ||
      !name ||
      !playUrl ||
      !parseEpisodes(playUrl).some((episode) =>
        /\.(m3u8|mp4|mkv|mov)(\?|$)/i.test(episode.url),
      )
    )
      return [];
    return [
      {
        id,
        name,
        pic: String(item.vod_pic ?? ""),
        sourceKey: source.key,
        sourceName: source.name,
        playUrl,
      },
    ];
  });
}

export type CatalogPage = { videos: LibreVideo[]; hasMore: boolean };
export function compactTitle(text: string) {
  return text.replace(/\s+/g, "").toLowerCase();
}

export async function catalogPage(
  source: LibreSource,
  keyword = "",
  page = 1,
  signal?: AbortSignal,
): Promise<CatalogPage> {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal?.addEventListener("abort", cancel, { once: true });
  if (signal?.aborted) controller.abort();
  const timer = setTimeout(cancel, 8000);
  try {
    const query = `ac=detail&pg=${page}${keyword ? `&wd=${encodeURIComponent(keyword.trim())}` : ""}`;
    const response = await fetch(cmsUrl(source, query), {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    if (!response.ok) throw new Error("片源暂时未响应，请重试");
    const body = await response.json();
    const rows = Array.isArray(body.list) ? body.list : [];
    const needle = compactTitle(keyword);
    const videos = toVideos(source, rows, rows.length).filter(
      (video) => !needle || compactTitle(video.name).includes(needle),
    );
    videos.sort(
      (a, b) =>
        Number(compactTitle(b.name) === needle) -
        Number(compactTitle(a.name) === needle),
    );
    return {
      videos,
      hasMore: page < Number(body.pagecount || 1) && rows.length > 0,
    };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}

export async function latestFrom(
  source: LibreSource,
  signal?: AbortSignal,
): Promise<LibreVideo[]> {
  try {
    return (await catalogPage(source, "", 1, signal)).videos.slice(0, 12);
  } catch {
    return [];
  }
}
export async function searchSource(
  source: LibreSource,
  keyword: string,
): Promise<LibreVideo[]> {
  if (!keyword.trim()) return [];
  try {
    return (await catalogPage(source, keyword)).videos;
  } catch {
    return [];
  }
}

export function firstPlayableUrl(playUrl: string) {
  return parseEpisodes(playUrl)[0]?.url || "";
}

/** 采集站经常给播放页。应用内播放器只播 m3u8。 */
export async function resolvePlaybackUrl(playUrl: string): Promise<string> {
  const raw = firstPlayableUrl(playUrl);
  if (!raw || !/^https?:\/\//i.test(raw)) return "";
  if (/\.(m3u8|mp4|mkv|mov)(\?|$)/i.test(raw)) return raw;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(raw, {
      signal: controller.signal,
      headers: {
        Accept: "text/html,application/vnd.apple.mpegurl,*/*",
        "User-Agent": "Mozilla/5.0",
      },
    });
    if (!response.ok) return "";
    const type = response.headers.get("content-type") || "";
    if (type.includes("mpegurl")) return raw;
    const text = await response.text();
    const match = text.match(/https?:\/\/[^'"\s<>]+\.m3u8[^'"\s<>]*/i);
    if (match) return match[0];
  } catch {
    // 播放页打不开时再试 /index.m3u8
  } finally {
    clearTimeout(timer);
  }
  if (/\/play\/[^/]+$/i.test(raw))
    return `${raw.replace(/\/$/, "")}/index.m3u8`;
  return "";
}
