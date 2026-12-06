import { NextResponse } from 'next/server';
import { createYearlyOrder, PerPayError } from '@/lib/perpay';
import { LIBRETV_YEARLY_SKU, phoneFromRequest, rememberPendingOrder } from '@/lib/users';

export const runtime = 'nodejs';

/** 为当前账户创建一笔年费收银台。未支付前不能播放。 */
export async function POST(req: Request) {
  const phone = phoneFromRequest(req);
  if (!phone) {
    return NextResponse.json({ success: false, error: '未登录或登录已过期' }, { status: 401 });
  }
  try {
    const order = await createYearlyOrder(phone);
    rememberPendingOrder(phone, order.merchantOrderNo, order.orderId);
    return NextResponse.json({
      success: true,
      checkoutUrl: order.checkoutUrl,
      orderId: order.orderId,
      sku: LIBRETV_YEARLY_SKU,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : '您还没有支付订单';
    const status = error instanceof PerPayError && message === '您还没有支付订单' ? 503 : 502;
    return NextResponse.json({ success: false, error: message }, { status });
  }
}
