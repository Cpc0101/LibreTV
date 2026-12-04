import { NextResponse } from 'next/server';
import { phoneFromRequest, readSync, writeSync, type SyncBlob } from '@/lib/users';

export const runtime = 'nodejs';

/** 拉取该账户的收藏与观看历史 */
export async function GET(req: Request) {
  const phone = phoneFromRequest(req);
  if (!phone) {
    return NextResponse.json({ success: false, error: '未登录或登录已过期' }, { status: 401 });
  }
  return NextResponse.json({ success: true, ...readSync(phone) });
}

/** 覆盖写入该账户的收藏与观看历史 */
export async function PUT(req: Request) {
  const phone = phoneFromRequest(req);
  if (!phone) {
    return NextResponse.json({ success: false, error: '未登录或登录已过期' }, { status: 401 });
  }

  let body: Partial<SyncBlob>;
  try {
    body = (await req.json()) as Partial<SyncBlob>;
  } catch {
    return NextResponse.json({ success: false, error: '请求格式错误' }, { status: 400 });
  }

  const current = readSync(phone);
  const blob: SyncBlob = {
    favorites: Array.isArray(body.favorites) ? body.favorites : current.favorites,
    history: Array.isArray(body.history) ? body.history : current.history,
    updatedAt: Date.now(),
  };

  const result = writeSync(phone, blob);
  if (!result.ok) {
    return NextResponse.json({ success: false, error: result.error }, { status: 400 });
  }

  return NextResponse.json({ success: true, updatedAt: blob.updatedAt });
}
