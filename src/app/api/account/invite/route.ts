import { NextResponse } from 'next/server';
import {
  checkRateLimit,
  clientIp,
  grantInvite,
  inviteCodeAccepted,
  phoneFromRequest,
} from '@/lib/users';

export const runtime = 'nodejs';

const INVALID = '邀请码不正确';

/** 登录后提交邀请码。正确则可以观看，错误只回复一句。 */
export async function POST(req: Request) {
  const phone = phoneFromRequest(req);
  if (!phone) {
    return NextResponse.json({ success: false, error: '请先登录' }, { status: 401 });
  }
  if (!checkRateLimit(clientIp(req))) {
    return NextResponse.json({ success: false, error: '请稍后再试' }, { status: 429 });
  }
  let code = '';
  try {
    const body = await req.json();
    code = typeof body?.code === 'string' ? body.code : '';
  } catch {
    code = '';
  }
  if (!inviteCodeAccepted(code)) {
    return NextResponse.json({ success: false, error: INVALID }, { status: 400 });
  }
  const membership = grantInvite(phone);
  if (!membership) {
    return NextResponse.json({ success: false, error: '请先登录' }, { status: 401 });
  }
  return NextResponse.json({
    success: true,
    memberActive: membership.memberActive,
    paid: membership.paid,
    invited: membership.invited,
    memberUntil: membership.memberUntil,
  });
}
