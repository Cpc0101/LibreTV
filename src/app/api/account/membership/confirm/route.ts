import { NextResponse } from 'next/server';
import { PerPayError, readOrder } from '@/lib/perpay';
import {
  LIBRETV_YEARLY_SKU,
  grantPaidYear,
  membershipOf,
  pendingOrderOf,
  phoneFromRequest,
} from '@/lib/users';

export const runtime = 'nodejs';

/** 核对最近一笔年费订单。只有 PerPay 确认收款后才延长 365 天。 */
export async function POST(req: Request) {
  const phone = phoneFromRequest(req);
  if (!phone) {
    return NextResponse.json({ success: false, error: '未登录或登录已过期' }, { status: 401 });
  }
  const pending = pendingOrderOf(phone);
  const current = membershipOf(phone);
  if (!pending) {
    return NextResponse.json({
      success: true,
      paid: current?.paid ?? false,
      memberActive: current?.memberActive ?? false,
      memberUntil: current?.memberUntil ?? null,
      sku: LIBRETV_YEARLY_SKU,
      error: current?.paid ? undefined : '您还没有支付订单',
    });
  }
  try {
    const order = await readOrder(pending.orderId);
    if (order.amountCents !== LIBRETV_YEARLY_SKU.amountCents) {
      return NextResponse.json({ success: false, error: '这笔付款和年费金额不一致' }, { status: 409 });
    }
    if (order.paymentStatus !== 'CONFIRMED') {
      return NextResponse.json({
        success: true,
        paid: false,
        memberActive: false,
        memberUntil: current?.memberUntil ?? null,
        sku: LIBRETV_YEARLY_SKU,
        error: '您还没有支付订单',
      });
    }
    const granted = grantPaidYear(phone, order.orderId);
    return NextResponse.json({
      success: true,
      paid: granted?.paid ?? false,
      memberActive: granted?.memberActive ?? false,
      memberUntil: granted?.memberUntil ?? null,
      sku: LIBRETV_YEARLY_SKU,
    });
  } catch (error) {
    const message = error instanceof PerPayError ? error.message : '暂时无法确认付款，请稍后再试';
    return NextResponse.json({ success: false, error: message }, { status: 502 });
  }
}
