import { NextResponse } from 'next/server'
import Order from '@/models/Order'
import QrCharge from '@/models/QrCharge'
import { posRoute, readPosBody } from '@/lib/pos-online/route'
import { PosError } from '@/lib/pos-online/errors'
import { assertPosId } from '@/lib/pos-online/orderRepo'
import { logAudit } from '@/lib/audit'
import { MpQrError, createQrOrder, qrPosFor, qrTokenFor } from '@/lib/mp-qr'
import { posOrderBenefitLedger } from '@/lib/network/engine'

// ============================================================================
// /api/[tenant]/pos/qr — QR presencial de MercadoPago desde el POS (03/12/2026)
// ============================================================================
//   GET  → { enabled }: la sede tiene el QR de MercadoPago activado.
//   POST { orderId, amount } → crea el QR dinámico; devuelve { chargeId, qrData }.
//        El monto no puede superar el total de la orden. Si la cuenta tiene
//        un beneficio de la red y el comercio está conectado por OAuth, la
//        comisión de la red viaja en el split (marketplace_fee).
// El estado se consulta en /pos/qr/[chargeId].
// ============================================================================

export const GET = posRoute('orders.pay', async (ctx) => {
  return NextResponse.json({ enabled: Boolean(await qrPosFor(ctx.tenantId, ctx.locationId)) })
})

export const POST = posRoute('orders.pay', async (ctx) => {
  if (ctx.offline) throw PosError.conflict('El QR de MercadoPago necesita internet')
  const body = await readPosBody<{ orderId?: unknown; amount?: unknown }>(ctx.request)
  const orderPosId = assertPosId(body.orderId)
  const amount = body.amount
  if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount < 1) {
    throw PosError.validation('amount debe ser un entero en centavos ≥ 1')
  }
  const pos = await qrPosFor(ctx.tenantId, ctx.locationId)
  if (!pos) throw PosError.conflict('Esta sede no tiene el QR de MercadoPago activado')

  const order = await Order.findOne({ tenantId: ctx.tenantId, locationId: ctx.locationId, posId: orderPosId })
    .select('tenantId orderNumber total status posPayments items.posDiscount')
    .lean<{ tenantId: unknown; orderNumber?: string; total: number; status: string; posPayments?: unknown[]; items?: Array<{ posDiscount?: { note?: string | null } | null }> }>()
  if (!order) throw PosError.notFound('Orden no encontrada')
  if (order.status === 'cancelled') throw PosError.conflict('La orden está cancelada')
  if ((order.posPayments?.length ?? 0) > 0) throw PosError.conflict('La orden ya está cobrada')
  if (amount > order.total) throw PosError.validation('El monto supera el total de la orden')

  try {
    const { token, oauth } = await qrTokenFor(ctx.tenantId, ctx.locationId)
    // Comisión de la red en el split: solo con OAuth y si el QR cobra la cuenta entera.
    const benefit = oauth && amount === order.total ? await posOrderBenefitLedger(order) : null
    const feeCents = benefit ? Math.min(benefit.commissionCents, amount - 1) : 0
    const mpOrder = await createQrOrder(token, {
      posExternalId: pos.posExternalId,
      amountCents: amount,
      externalReference: `${orderPosId}`.slice(0, 64),
      description: `Cobro en caja ${order.orderNumber ?? ''}`.trim(),
      feeCents,
    })
    const charge = await QrCharge.create({
      tenantId: ctx.tenantId, locationId: ctx.locationId, orderPosId, mpOrderId: mpOrder.id,
      amountCents: amount, feeCents, ledgerId: benefit?.ledgerId ?? null, qrData: mpOrder.qrData, createdBy: ctx.user.id,
    })
    await logAudit({
      tenantId: ctx.tenantId, action: 'pos.qr.charge', entity: 'Order', entityId: orderPosId,
      details: { amount, feeCents }, request: ctx.request, userId: ctx.user.id, userRole: ctx.user.role,
    })
    return NextResponse.json({ chargeId: String(charge._id), qrData: mpOrder.qrData }, { status: 201 })
  } catch (err) {
    if (err instanceof MpQrError) throw PosError.conflict(err.message)
    throw err
  }
})
