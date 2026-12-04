import { NextRequest, NextResponse } from 'next/server'
import Tenant from '@/models/Tenant'
import { logAudit } from '@/lib/audit'
import { attributeManual, InfluencerError } from '@/lib/influencers/service'
import { influencerErrorResponse, superadminActor } from '@/lib/influencers/http'

// POST { influencerId, tenantSlug, reason } — asignación manual de un comercio
// (por ejemplo, el influencer pasó el contacto por WhatsApp). Gana el primero:
// si el comercio ya tiene influencer, se rechaza.
export async function POST(request: NextRequest) {
  const ctx = await superadminActor()
  if (!ctx.ok) return ctx.response
  try {
    const body = await request.json().catch(() => ({})) as Record<string, unknown>
    const slug = typeof body.tenantSlug === 'string' ? body.tenantSlug.trim().toLowerCase().slice(0, 60) : ''
    const tenant = slug ? await Tenant.findOne({ slug }).select('_id').lean<{ _id: unknown }>() : null
    if (!tenant) throw new InfluencerError(404, 'No encontramos ese comercio (revisá el slug)')
    const att = await attributeManual({ tenantId: String(tenant._id), influencerId: String(body.influencerId ?? ''), reason: body.reason, actorName: ctx.name })
    await logAudit({ tenantId: String(tenant._id), userName: ctx.name, userRole: 'superadmin', action: 'influencer.assigned', entity: 'influencer_attribution', entityId: String(att._id), details: { influencerId: String(body.influencerId) } })
    return NextResponse.json({ ok: true, id: String(att._id) }, { status: 201 })
  } catch (err) {
    return influencerErrorResponse(err, 'assign')
  }
}
