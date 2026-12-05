import { NextResponse } from 'next/server';
import { LIBRETV_YEARLY_SKU, loginUser, membershipEnabled, membershipOf, checkRateLimit, clearRateLimit, clientIp } from '@/lib/users';

export const runtime = 'nodejs';

/** 登录：手机号 + 密码 */
export async function POST(req: Request) {
  const ip = clientIp(req);
  if (!checkRateLimit(ip)) {
    return NextResponse.json({ success: false, error: '尝试次数过多，请 10 分钟后再试' }, { status: 429 });
  }

  let body: { phone?: string; password?: string };
  try {
    body = (await req.json()) as { phone?: string; password?: string };
  } catch {
    return NextResponse.json({ success: false, error: '请求格式错误' }, { status: 400 });
  }

  const result = loginUser(String(body.phone ?? ''), String(body.password ?? ''));
  if (!result.ok) {
    return NextResponse.json({ success: false, error: result.error }, { status: result.status });
  }

  clearRateLimit(ip);
  const membership = membershipOf(result.phone);
  return NextResponse.json({
    success: true,
    token: result.token,
    phone: result.phone,
    memberUntil: membership?.memberUntil ?? null,
    memberActive: membership?.memberActive ?? false,
    membershipEnabled: membership?.membershipEnabled ?? membershipEnabled(),
    sku: LIBRETV_YEARLY_SKU,
  });
}
