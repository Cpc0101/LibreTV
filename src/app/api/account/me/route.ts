import { NextResponse } from 'next/server';
import { LIBRETV_YEARLY_SKU, membershipEnabled, membershipOf, phoneFromRequest, readSync } from '@/lib/users';

export const runtime = 'nodejs';

/** 当前登录账户信息（Bearer token） */
export async function GET(req: Request) {
  const phone = phoneFromRequest(req);
  if (!phone) {
    return NextResponse.json(
      { success: false, error: '未登录或登录已过期', membershipEnabled: membershipEnabled() },
      { status: 401 },
    );
  }

  const sync = readSync(phone);
  const membership = membershipOf(phone);
  return NextResponse.json({
    success: true,
    phone,
    memberUntil: membership?.memberUntil ?? null,
    memberActive: membership?.memberActive ?? false,
    membershipEnabled: membership?.membershipEnabled ?? membershipEnabled(),
    sku: LIBRETV_YEARLY_SKU,
    sync: {
      favorites: Array.isArray(sync.favorites) ? sync.favorites.length : 0,
      history: Array.isArray(sync.history) ? sync.history.length : 0,
      updatedAt: sync.updatedAt,
    },
  });
}
