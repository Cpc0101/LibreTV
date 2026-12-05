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
  /** 会员到期时间（毫秒）。首次登录才写入 5 天试用，过期后不再自动续。 */
  memberUntil?: number;
  sync?: SyncBlob;
}

const TRIAL_MS = 5 * 24 * 60 * 60 * 1000;

/**
 * 会员开关。未设置或任何非关闭值都视为开启，避免漏配后把现网会员关掉。
 * 关闭仅接受 0 / false / off / no。
 */
export function membershipEnabled(): boolean {
  const raw = String(process.env['MEMBERSHIP_ENABLED'] ?? '').trim().toLowerCase();
  return raw !== '0' && raw !== 'false' && raw !== 'off' && raw !== 'no';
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
  if (membershipEnabled()) record.memberUntil = now + TRIAL_MS;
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

  if (membershipEnabled()) ensureTrial(phone);
  return { ok: true, token: issueToken(phone), phone };
}

/** 没有会员记录时发 5 天试用。已过期的不延长。开关关闭时不发放、不改记录。 */
export function ensureTrial(phone: string): number | null {
  if (!membershipEnabled()) return null;
  const store = readStore();
  const record = store[phone];
  if (!record) return null;
  if (record.memberUntil == null) {
    record.memberUntil = Date.now() + TRIAL_MS;
    writeStore(store);
  }
  return record.memberUntil;
}

export function membershipOf(phone: string): { memberUntil: number | null; memberActive: boolean; membershipEnabled: boolean } | null {
  const record = readStore()[phone];
  if (!record) return null;
  if (!membershipEnabled()) {
    return { memberUntil: null, memberActive: true, membershipEnabled: false };
  }
  const until = ensureTrial(phone);
  if (until == null) return null;
  return { memberUntil: until, memberActive: Date.now() < until, membershipEnabled: true };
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
