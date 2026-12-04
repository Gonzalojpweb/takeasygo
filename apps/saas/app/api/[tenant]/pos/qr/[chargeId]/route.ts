import { NextResponse } from 'next/server'
import mongoose from 'mongoose'
import QrCharge from '@/models/QrCharge'
import { posRoute } from '@/lib/pos-online/route'
import { PosError } from '@/lib/pos-online/errors'
import { MpQrError, cancelQrOrder, qrOrderStatus, qrTokenFor } from '@/lib/mp-qr'

// ============================================================================
// GET    /api/[tenant]/pos/qr/[chargeId] — estado del cobro QR
// DELETE /api/[tenant]/pos/qr/[chargeId] — cancelar el cobro QR
// ============================================================================
// Acotado a tenant + sede. `approved` sale de verificar la order en
// MercadoPago por el monto guardado acá (el POS no decide).
// ============================================================================

async function findCharge(ctx: { tenantId: string; locationId: string }, chargeId: string) {
  if (!mongoose.isValidObjectId(chargeId)) throw PosError.notFound('Cobro no encontrado')
  const charge = await QrCharge.findOne({ _id: chargeId, tenantId: ctx.tenantId, locationId: ctx.locationId })
  if (!charge) throw PosError.notFound('Cobro no encontrado')
  return charge
}

export const GET = posRoute<{ tenant: string; chargeId: string }>('orders.pay', async (ctx, params) => {
  const charge = await findCharge(ctx, params.chargeId)
  if (charge.state !== 'waiting') {
    return NextResponse.json({ state: charge.state, paymentId: charge.paymentId, detail: charge.detail })
  }
  try {
    const { token } = await qrTokenFor(ctx.tenantId, ctx.locationId)
    const status = await qrOrderStatus(token, charge.mpOrderId, charge.amountCents)
    if (status.state !== 'waiting') {
      charge.state = status.state
      charge.paymentId = status.paymentId
      charge.detail = status.detail
      await charge.save()
    }
    return NextResponse.json(status)
  } catch (err) {
    // Sin respuesta de MP: se sigue esperando (el POS vuelve a preguntar).
    if (err instanceof MpQrError) return NextResponse.json({ state: 'waiting', paymentId: null, detail: err.message })
    throw err
  }
})

export const DELETE = posRoute<{ tenant: string; chargeId: string }>('orders.pay', async (ctx, params) => {
  const charge = await findCharge(ctx, params.chargeId)
  if (charge.state === 'approved') throw PosError.conflict('El cobro ya fue aprobado: anulalo desde la venta')
  try {
    const { token } = await qrTokenFor(ctx.tenantId, ctx.locationId)
    await cancelQrOrder(token, charge.mpOrderId)
  } catch {
    // Puede haber vencido solo: igual se marca cancelado acá.
  }
  charge.state = 'canceled'
  charge.detail = 'Cancelado desde la caja'
  await charge.save()
  return NextResponse.json({ state: 'canceled' })
})
