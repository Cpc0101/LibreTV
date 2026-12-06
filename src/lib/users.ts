import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * 账户体系（手机号 + 密码），为 iOS/iPadOS 客户端提供登录与云同步。
 *
 * 存储：JSON 文件（默认 <cwd>/.data/users.json），适合 Docker / VPS 单机部署。
 * 如果跑在无状态 Serverless（EdgeOne / Vercel），需要把 readStore/writeStore
 * 换成 KV 实现，其它逻辑不用动。
 */

export interface SyncBlob {
  favorites: unknown[];
  history: unknown[];
  updatedAt: number;
}

export interface UserRecord {
  phone: string;
  salt: string;
  hash: string;
  createdAt: number;
  /** 年费到期时间（毫秒）。没有购买记录就不是付费会员，不发放试用。 */
  paidUntil?: number;
  /** 邀请码开通后可以观看，效果与已付费相同。 */
  inviteAccess?: boolean;
  lastPaidOrderId?: string;
  pendingMerchantNo?: string;
  pendingOrderId?: string;
  sync?: SyncBlob;
}

export const LIBRETV_YEARLY_SKU = {
  skuId: 'libretv-year',
  name: 'LibreTV 年费会员',
  amountCents: 1990,
  periodDays: 365,
  origin: 'https://libretv.minocc.top',
} as const;

type Store = Record<string, UserRecord>;

const TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 天
const MAX_SYNC_BYTES = 2 * 1024 * 1024;       // 单用户同步数据上限 2MB

function dataDir(): string {
  return process.env.DATA_DIR || path.join(process.cwd(), '.data');
}

function usersFile(): string {
  return path.join(dataDir(), 'users.json');
}

function ensureDir(): void {
  const dir = dataDir();
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function readStore(): Store {
  try {
    const raw = fs.readFileSync(usersFile(), 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Store) : {};
  } catch {
    return {};
  }
}

function writeStore(store: Store): void {
  ensureDir();
  const tmp = usersFile() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(store), 'utf8');
  fs.renameSync(tmp, usersFile());
}

/** 签名密钥：优先环境变量，否则在数据目录里生成并持久化一个随机密钥 */
function secret(): string {
  if (process.env.ACCOUNT_SECRET) return process.env.ACCOUNT_SECRET;
  ensureDir();
  const file = path.join(dataDir(), 'account-secret');
  try {
    const existing = fs.readFileSync(file, 'utf8').trim();
    if (existing) return existing;
  } catch {
    /* 文件不存在，下面生成 */
  }
  const generated = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(file, generated, { mode: 0o600 });
  return generated;
}

export function normalizePhone(input: string): string {
  return String(input || '').replace(/\D/g, '');
}

export function isValidPhone(phone: string): boolean {
  return /^1\d{10}$/.test(phone);
}

function hashPassword(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

export function isRegistered(phone: string): boolean {
  return Boolean(readStore()[phone]);
}

export type AuthResult = { ok: true; token: string; phone: string } | { ok: false; error: string; status: number };

export function registerUser(rawPhone: string, password: string): AuthResult {
  const phone = normalizePhone(rawPhone);
  if (!isValidPhone(phone)) return { ok: false, error: '手机号格式不对，需要 11 位数字', status: 400 };
  if (String(password || '').length < 6) return { ok: false, error: '密码至少 6 位', status: 400 };

  const store = readStore();
  if (store[phone]) return { ok: false, error: '该手机号已注册，请直接登录', status: 409 };

  const salt = crypto.randomBytes(16).toString('hex');
  const now = Date.now();
  const record: UserRecord = {
    phone,
    salt,
    hash: hashPassword(password, salt),
    createdAt: now,
    sync: { favorites: [], history: [], updatedAt: 0 },
  };
  store[phone] = record;
  writeStore(store);

  return { ok: true, token: issueToken(phone), phone };
}

export function loginUser(rawPhone: string, password: string): AuthResult {
  const phone = normalizePhone(rawPhone);
  if (!isValidPhone(phone)) return { ok: false, error: '手机号格式不对', status: 400 };

  const record = readStore()[phone];
  if (!record) return { ok: false, error: '该手机号还没注册', status: 404 };

  const expected = Buffer.from(record.hash, 'hex');
  const actual = Buffer.from(hashPassword(String(password || ''), record.salt), 'hex');
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
    return { ok: false, error: '密码不对', status: 401 };
  }

  return { ok: true, token: issueToken(phone), phone };
}

const YEAR_MS = 365 * 24 * 60 * 60 * 1000;

export type Membership = { memberUntil: number | null; memberActive: boolean; paid: boolean; invited: boolean };

/** 已付费或已使用邀请码都可以观看。旧的试用到期时间不能播放。 */
export function membershipOf(phone: string): Membership | null {
  const record = readStore()[phone];
  if (!record) return null;
  const until = typeof record.paidUntil === 'number' ? record.paidUntil : null;
  const paid = until != null && Date.now() < until;
  const invited = record.inviteAccess === true;
  return { memberUntil: until, memberActive: paid || invited, paid, invited };
}

export function rememberPendingOrder(phone: string, merchantNo: string, orderId: string): boolean {
  const store = readStore();
  const record = store[phone];
  if (!record) return false;
  record.pendingMerchantNo = merchantNo;
  record.pendingOrderId = orderId;
  writeStore(store);
  return true;
}

export function pendingOrderOf(phone: string): { merchantNo: string; orderId: string } | null {
  const record = readStore()[phone];
  if (!record?.pendingMerchantNo || !record.pendingOrderId) return null;
  return { merchantNo: record.pendingMerchantNo, orderId: record.pendingOrderId };
}

/** 确认一笔年费订单后延长 365 天。同一订单只入账一次。 */
export function grantPaidYear(phone: string, orderId: string): Membership | null {
  const store = readStore();
  const record = store[phone];
  if (!record) return null;
  if (record.lastPaidOrderId !== orderId) {
    const base = Math.max(Date.now(), record.paidUntil ?? 0);
    record.paidUntil = base + YEAR_MS;
    record.lastPaidOrderId = orderId;
    record.pendingMerchantNo = undefined;
    record.pendingOrderId = undefined;
    writeStore(store);
  }
  return membershipOf(phone);
}

function configuredInviteCodes(): string[] {
  return String(process.env.INVITE_CODES ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0 && item.length <= 64);
}

/** 邀请码只放在服务器环境里。对不上就拒绝，不说明服务器是否配过。 */
export function inviteCodeAccepted(raw: string): boolean {
  const code = String(raw ?? '').trim();
  if (!code || code.length > 64) return false;
  const attempt = Buffer.from(code);
  let matched = false;
  for (const valid of configuredInviteCodes()) {
    const expected = Buffer.from(valid);
    if (attempt.length === expected.length && crypto.timingSafeEqual(attempt, expected)) matched = true;
    else crypto.timingSafeEqual(attempt, attempt);
  }
  return matched;
}

export function grantInvite(phone: string): Membership | null {
  const store = readStore();
  const record = store[phone];
  if (!record) return null;
  if (!record.inviteAccess) {
    record.inviteAccess = true;
    writeStore(store);
  }
  return membershipOf(phone);
}

/** token = base64url(phone).exp.hmac */
export function issueToken(phone: string): string {
  const exp = Date.now() + TOKEN_TTL_MS;
  const payload = `${Buffer.from(phone).toString('base64url')}.${exp}`;
  const sig = crypto.createHmac('sha256', secret()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyToken(token: string | undefined | null): string | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [phoneB64, expStr, sig] = parts;

  const payload = `${phoneB64}.${expStr}`;
  const expected = crypto.createHmac('sha256', secret()).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  const exp = parseInt(expStr, 10);
  if (!Number.isFinite(exp) || Date.now() > exp) return null;

  try {
    const phone = Buffer.from(phoneB64, 'base64url').toString('utf8');
    return isValidPhone(phone) ? phone : null;
  } catch {
    return null;
  }
}

/** 从 Authorization: Bearer <token> 取手机号 */
export function phoneFromRequest(req: Request): string | null {
  const header = req.headers.get('authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!match) return null;
  return verifyToken(match[1]);
}

export function readSync(phone: string): SyncBlob {
  const record = readStore()[phone];
  return record?.sync ?? { favorites: [], history: [], updatedAt: 0 };
}

export function writeSync(phone: string, blob: SyncBlob): { ok: boolean; error?: string } {
  const size = Buffer.byteLength(JSON.stringify(blob), 'utf8');
  if (size > MAX_SYNC_BYTES) return { ok: false, error: '同步数据超过 2MB 上限' };

  const store = readStore();
  const record = store[phone];
  if (!record) return { ok: false, error: '账户不存在' };
  record.sync = { ...blob, updatedAt: Date.now() };
  writeStore(store);
  return { ok: true };
}

// 简单的内存限流：同一 IP 10 分钟最多 20 次登录/注册尝试
const attempts = new Map<string, { count: number; resetAt: number }>();

export function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = attempts.get(ip);
  if (!entry || now > entry.resetAt) {
    attempts.set(ip, { count: 1, resetAt: now + 10 * 60 * 1000 });
    return true;
  }
  entry.count += 1;
  return entry.count <= 20;
}

export function clearRateLimit(ip: string): void {
  attempts.delete(ip);
}

export function clientIp(req: Request): string {
  return (
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('x-real-ip') ||
    'unknown'
  );
}
