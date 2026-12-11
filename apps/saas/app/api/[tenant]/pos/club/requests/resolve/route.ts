import { NextResponse } from 'next/server'
import mongoose from 'mongoose'
import StoreRedemption from '@/models/StoreRedemption'
import { rateLimit } from '@/lib/rateLimit'
import { posRoute, readPosBody, requireFields } from '@/lib/pos-online/route'
import { PosError } from '@/lib/pos-online/errors'
import { parseRedemptionCredential } from '@/lib/club/redemption-code'

// ============================================================================
// POST /api/[tenant]/pos/club/requests/resolve { code } — ¿de qué canje es?
// ============================================================================
// La caja escanea el QR (o tipea el código manual / fijo) desde la bandeja.
// Devuelve el id del canje para cargarlo en la venta; NO lo entrega: la
// verificación del código y la entrega atómica las hace el alta de la venta
// (POST /pos/orders con reward { redemptionId, code }).
// ============================================================================

export const POST = posRoute('orders.pay', async (ctx) => {
  const limit = await rateLimit(`pos-redeem-resolve:${ctx.tenantId}:${ctx.user.id}`, 30, 60_000)
  if (!limit.success) throw PosError.rateLimited()
  const body = await readPosBody(ctx.request)
  requireFields(body, ['code'])
  const cred = parseRedemptionCredential(body.code)
  if (!cred) throw PosError.validation('No es un código de canje del Club')

  const tenantId = new mongoose.Types.ObjectId(ctx.tenantId)
  const filter =
    cred.kind === 'qr'
      ? { _id: new mongoose.Types.ObjectId(cred.redemptionId) }
      : { redemptionCode: cred.kind === 'fixed' ? cred.redemptionCode : `TGO-${cred.ref.slice(0, 4)}-${cred.ref.slice(4)}` }
  const r = await StoreRedemption.findOne({ tenantId, ...filter })
    .select('_id status locationId source')
    .lean<{ _id: mongoose.Types.ObjectId; status: string; locationId?: mongoose.Types.ObjectId | null; source?: string | null }>()
  if (!r || r.source === 'checkout' || r.source === 'pos') throw PosError.notFound('No encontramos ese canje')
  if (r.locationId && String(r.locationId) !== ctx.locationId) throw PosError.conflict('Este canje es para otra sede')
  if (r.status !== 'pending') throw PosError.conflict(r.status === 'claimed' ? 'Este canje ya se validó' : 'Este canje ya no está vigente')
  return NextResponse.json({ id: String(r._id), kind: cred.kind })
})
