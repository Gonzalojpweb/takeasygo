import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import Location from '@/models/Location'
import { logAudit } from '@/lib/audit'
import { fiscalAdminContext } from '@/lib/fiscal/admin-context'
import { MpQrError, ensureQrPos, qrTokenFor } from '@/lib/mp-qr'

// ============================================================================
// GET/PUT /api/[tenant]/admin/mp-qr — QR presencial de MercadoPago por sede
// ============================================================================
// 03/12/2026. GET: sedes con el QR activado o no. PUT { locationId, enabled }:
// al activar crea (o reusa) la sucursal y la caja en la cuenta de MercadoPago
// del comercio. Permiso: payments.configure (igual que el posnet Point).
// ============================================================================

export async function GET(request: NextRequest, { params }: { params: Promise<{ tenant: string }> }) {
  const ctx = await fiscalAdminContext(request, (await params).tenant, 'payments.configure')
  if ('error' in ctx) return ctx.error
  const locations = await Location.find({ tenantId: ctx.tenant._id, isActive: true })
    .select('_id name settings.mpQr').sort({ name: 1 })
    .lean<Array<{ _id: unknown; name: string; settings?: { mpQr?: { enabled?: boolean } | null } }>>()
  return NextResponse.json({ locations: locations.map(l => ({ id: String(l._id), name: l.name, enabled: l.settings?.mpQr?.enabled === true })) })
}

const bodySchema = z.object({ locationId: z.string().regex(/^[a-f0-9]{24}$/), enabled: z.boolean() })

export async function PUT(request: NextRequest, { params }: { params: Promise<{ tenant: string }> }) {
  const ctx = await fiscalAdminContext(request, (await params).tenant, 'payments.configure')
  if ('error' in ctx) return ctx.error
  const parsed = bodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 })
  const { locationId, enabled } = parsed.data
  const location = await Location.findOne({ _id: locationId, tenantId: ctx.tenant._id }).select('_id name address geo settings.mpQr').lean<any>()
  if (!location) return NextResponse.json({ error: 'Sede no encontrada' }, { status: 404 })

  if (!enabled) {
    await Location.updateOne({ _id: locationId, tenantId: ctx.tenant._id }, { $set: { 'settings.mpQr.enabled': false } })
  } else {
    try {
      const { token } = await qrTokenFor(ctx.tenantId, locationId)
      const pos = await ensureQrPos(token, location)
      await Location.updateOne({ _id: locationId, tenantId: ctx.tenant._id }, { $set: { 'settings.mpQr': { enabled: true, ...pos } } })
    } catch (err) {
      const message = err instanceof MpQrError ? err.message : 'No se pudo activar el QR de MercadoPago'
      return NextResponse.json({ error: message }, { status: 502 })
    }
  }
  await logAudit({ tenantId: ctx.tenantId, action: 'mp.qr.toggle', entity: 'Location', entityId: locationId, details: { enabled }, request, userId: ctx.user?.id, userRole: ctx.user?.role })
  return NextResponse.json({ ok: true })
}
