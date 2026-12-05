import { storage } from "@/utils/mmkv";

export const LIBRETV_ORIGIN = "https://libretv.minocc.top";
export const PERPAY_SKU_URL =
  "https://pay.minocc.top/api/public/v1/skus?origin=https://libretv.minocc.top";

const SOURCE_TIMEOUT_MS = 20000;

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

function withDeadline<T>(work: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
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

/** 向账户接口核对是否已购买年费。核对失败时不允许播放，避免沿用旧的试用标记。 */
export async function readMembership(): Promise<{ memberActive: boolean }> {
  const token = storage.getString("libretvToken") || storage.getString("token") || "";
  if (!token) return { memberActive: false };
  const body = await withDeadline(
    fetch(`${LIBRETV_ORIGIN}/api/account/me`, {
      headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
    }).then(async (response) => (await response.json().catch(() => ({}))) as Record<string, unknown>),
    8000,
    null as Record<string, unknown> | null,
  );
  const memberActive = body?.memberActive === true;
  storage.set("libretvMember", memberActive ? "1" : "0");
  return { memberActive };
}

export function posterUri(pic: string): string {
  const url = normalizePic(pic);
  if (!url) return "";
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host === "jinyingimage.com" || host.endsWith(".jinyingimage.com")) {
      // 这个图床的证书链是新的 Let's Encrypt Root YE，手机不信任，封面会空白。
      // images.weserv.nl 使用 Google 证书，并且能取回原图。
      const bare = url.replace(/^https?:\/\//, "");
      return `https://images.weserv.nl/?url=${encodeURIComponent(bare)}`;
    }
  } catch {
    return url;
  }
  return url;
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
  const body = (await response.json()) as { data?: { skus?: { amountCents?: number; periodDays?: number }[] } };
  const sku = body.data?.skus?.[0];
  if (!sku?.amountCents || !sku.periodDays) return null;
  const yuan = (sku.amountCents / 100).toFixed(sku.amountCents % 100 === 0 ? 0 : 1);
  return { yearlyPriceYuan: yuan, yearlyDays: sku.periodDays };
}

export async function fetchSources(): Promise<LibreSource[]> {
  const body = await new Promise<Record<string, unknown>>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("服务器没有在时限内响应")), 15000);
    readJson(`${LIBRETV_ORIGIN}/api/status`).then(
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
  const rows = (body.defaultSources as { key?: string; name?: string; url?: string }[]) || [];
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

async function readCmsList(url: string): Promise<Record<string, unknown>[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SOURCE_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    if (!response.ok) return [];
    const body = (await response.json()) as { list?: Record<string, unknown>[] };
    return Array.isArray(body.list) ? body.list : [];
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

function toVideos(source: LibreSource, rows: Record<string, unknown>[], limit: number): LibreVideo[] {
  return rows.slice(0, limit).flatMap((item) => {
    const id = String(item.vod_id ?? "");
    const name = String(item.vod_name ?? "").trim();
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
}

export async function latestFrom(source: LibreSource): Promise<LibreVideo[]> {
  const rows = await withDeadline(readCmsList(cmsUrl(source, "ac=detail&pg=1")), SOURCE_TIMEOUT_MS, []);
  return toVideos(source, rows, 12);
}

export function compactTitle(text: string) {
  return text.replace(/\s+/g, "").toLowerCase();
}

export async function searchSource(source: LibreSource, keyword: string): Promise<LibreVideo[]> {
  const needle = compactTitle(keyword.trim());
  if (!needle) return [];
  const rows = await withDeadline(
    readCmsList(cmsUrl(source, `ac=detail&wd=${encodeURIComponent(keyword.trim())}`)),
    SOURCE_TIMEOUT_MS,
    [],
  );
  return toVideos(source, rows, 20).filter((video) => compactTitle(video.name).includes(needle));
}

export function firstPlayableUrl(playUrl: string) {
  const group = playUrl.split("$$$")[0] || "";
  const first = group.split("#")[0] || "";
  const parts = first.split("$");
  return parts.length >= 2 ? parts[1] : "";
}
