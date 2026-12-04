import { NextRequest, NextResponse } from 'next/server'
import { logAudit } from '@/lib/audit'
import { InfluencerError, markPaid, reactivateAttribution, recordImplementation, refreshInstallStatus, rejectAttribution } from '@/lib/influencers/service'
import InfluencerAttribution from '@/models/InfluencerAttribution'
import { influencerErrorResponse, superadminActor } from '@/lib/influencers/http'

// POST { action, ... } sobre un comercio atribuido:
//   reactivate                       link vencido → vuelve a contar
//   reject { reason }                no cuenta (con motivo)
//   verify                           recalcula aprobado / Mercado Pago real
//   implementation { amountCents }   implementación cobrada → fija la comisión
//   paid { method, reference? }      comisión pagada al influencer
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await superadminActor()
  if (!ctx.ok) return ctx.response
  try {
    const { id } = await params
    const body = await request.json().catch(() => ({})) as Record<string, unknown>
    let result
    switch (body.action) {
      case 'reactivate': result = await reactivateAttribution(id, ctx.name); break
      case 'reject': result = await rejectAttribution(id, body.reason, ctx.name); break
      case 'verify': {
        const att = await InfluencerAttribution.findById(id).select('tenantId').lean<{ tenantId: unknown }>()
        if (!att) throw new InfluencerError(404, 'Atribución no encontrada')
        result = await refreshInstallStatus(String(att.tenantId), { by: ctx.name })
        break
      }
      case 'implementation': result = await recordImplementation(id, { amountCents: body.amountCents, actorName: ctx.name }); break
      case 'paid': result = await markPaid(id, { method: body.method, reference: body.reference, actorName: ctx.name }); break
      default: throw new InfluencerError(400, 'Acción inválida')
    }
    await logAudit({ tenantId: null, userName: ctx.name, userRole: 'superadmin', action: `influencer.attribution.${String(body.action)}`, entity: 'influencer_attribution', entityId: id, details: { amountCents: body.amountCents ?? null } })
    return NextResponse.json({ ok: true, status: result?.status ?? null })
  } catch (err) {
    return influencerErrorResponse(err, 'attribution')
  }
}
