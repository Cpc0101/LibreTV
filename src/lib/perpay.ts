import { createHash, createHmac, randomBytes } from 'node:crypto';
import { LIBRETV_YEARLY_SKU } from '@/lib/users';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export class PerPayError extends Error {}

function credentials(): { origin: string; clientId: string; secret: Buffer } {
  const clientId = String(process.env.PERPAY_CLIENT_ID ?? '').trim();
  const secretText = String(process.env.PERPAY_API_SECRET ?? '').trim();
  const origin = String(process.env.PERPAY_URL ?? 'https://pay.minocc.top').trim().replace(/\/+$/, '');
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{2,63}$/.test(clientId) || !/^[A-Za-z0-9_-]{43}$/.test(secretText)) {
    throw new PerPayError('您还没有支付订单');
  }
  const secret = Buffer.from(secretText, 'base64url');
  if (secret.length !== 32) throw new PerPayError('您还没有支付订单');
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    throw new PerPayError('您还没有支付订单');
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new PerPayError('您还没有支付订单');
  }
  return { origin: url.origin, clientId, secret };
}

function sign(secret: Buffer, clientId: string, method: string, target: string, body: Buffer) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const nonce = randomBytes(32).toString('base64url');
  const digest = createHash('sha256').update(body).digest('hex');
  const material = ['PERPAY-HMAC-SHA256', 'v1', method, target, timestamp, nonce, clientId, digest].join('\n');
  return {
    'content-type': 'application/json',
    'x-perpay-client-id': clientId,
    'x-perpay-timestamp': timestamp,
    'x-perpay-nonce': nonce,
    'x-perpay-signature-version': 'v1',
    'x-perpay-signature': createHmac('sha256', secret).update(material, 'utf8').digest('hex'),
  };
}

async function request(method: 'GET' | 'POST', target: string, data?: unknown): Promise<Record<string, unknown>> {
  const { origin, clientId, secret } = credentials();
  const body = data === undefined ? Buffer.alloc(0) : Buffer.from(JSON.stringify(data), 'utf8');
  const response = await fetch(origin + target, {
    method,
    headers: sign(secret, clientId, method, target, body),
    body: method === 'GET' ? undefined : body,
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  const payload = (await response.json().catch(() => null)) as { data?: Record<string, unknown>; error?: { message?: string } } | null;
  if (!response.ok || !payload?.data) {
    throw new PerPayError((payload?.error?.message || `PerPay ${response.status}`).slice(0, 200));
  }
  return payload.data;
}

export async function createYearlyOrder(phone: string): Promise<{ orderId: string; merchantOrderNo: string; checkoutUrl: string }> {
  const merchantOrderNo = `ltv${phone.slice(-4)}${Date.now().toString(36)}`;
  const data = await request('POST', '/api/v1/orders', {
    idempotency_key: merchantOrderNo,
    merchant_order_no: merchantOrderNo,
    amount_cents: LIBRETV_YEARLY_SKU.amountCents,
    product_name: LIBRETV_YEARLY_SKU.name,
  });
  const orderId = String(data.order_id ?? '');
  const checkout = data.checkout as { checkout_url?: string } | undefined;
  const checkoutUrl = String(checkout?.checkout_url ?? '');
  if (!UUID.test(orderId) || !checkoutUrl.startsWith('https://') || data.requested_amount_cents !== LIBRETV_YEARLY_SKU.amountCents) {
    throw new PerPayError('您还没有支付订单');
  }
  return { orderId, merchantOrderNo, checkoutUrl };
}

export async function readOrder(orderId: string): Promise<{ orderId: string; paymentStatus: string; amountCents: number }> {
  if (!UUID.test(orderId)) throw new PerPayError('订单 ID 不正确');
  const data = await request('GET', `/api/v1/orders/${orderId}`);
  const payment = data.payment as { status?: string } | undefined;
  const amount = data.requested_amount_cents;
  if (typeof amount !== 'number' || !payment?.status) throw new PerPayError('订单数据不完整');
  return { orderId: String(data.order_id ?? orderId), paymentStatus: payment.status, amountCents: amount };
}
