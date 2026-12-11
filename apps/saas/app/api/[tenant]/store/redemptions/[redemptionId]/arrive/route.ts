import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/mongoose'
import Tenant from '@/models/Tenant'
import { rateLimit } from '@/lib/rateLimit'
import { resolveMemberId } from '@/lib/club/member-auth'
import { RedemptionFlowError, markRedemptionArrived, onRedemptionArrived } from '@/lib/club/redemption-flow'

// ============================================================================
// POST /api/[tenant]/store/redemptions/[redemptionId]/arrive — «Ya estoy en el local»
// ============================================================================
// El socio avisa que llegó a retirar su canje sin compra (10/12/2026). Sale el
// ticket de canje en caja, el aviso por WhatsApp a la sede (si el superadmin
// lo activó) y el canje sube a la bandeja «Canjes» del POS. Con comanda
// automática, la venta a $0 se crea acá mismo. Idempotente.
// Body opcional: { locationId } solo para canjes viejos sin sede.
// ============================================================================

export async function POST(request: NextRequest, { params }: { params: Promise<{ tenant: string; redemptionId: string }> }) {
  try {
    const { tenant: tenantSlug, redemptionId } = await params
    await connectDB()
    const tenant = await Tenant.findOne({ slug: tenantSlug, isActive: true }).select('_id').lean<{ _id: import('mongoose').Types.ObjectId }>()
    if (!tenant) return NextResponse.json({ error: 'Tenant no encontrado' }, { status: 404 })

    const memberId = await resolveMemberId(request, tenant._id)
    if (memberId instanceof NextResponse) return memberId

    const rl = await rateLimit(`redeem-arrive:${tenantSlug}:${memberId}`, 6, 60_000)
    if (!rl.success) return NextResponse.json({ error: 'Demasiados intentos. Esperá un momento.' }, { status: 429 })

    const body = await request.json().catch(() => ({}))
    const { redemption, already } = await markRedemptionArrived({ tenantId: tenant._id, memberId, redemptionId, locationId: body?.locationId })
    const effects = already ? null : await onRedemptionArrived(redemption)

    return NextResponse.json({
      ok: true,
      already,
      stage: 'arrived',
      expiresAt: redemption.expiresAt ?? null,
      kitchenSent: Boolean(effects?.autoOrder),
    })
  } catch (error) {
    if (error instanceof RedemptionFlowError) return NextResponse.json({ error: error.message }, { status: error.status })
    console.error('[Store Redemptions arrive] Error:', error)
    return NextResponse.json({ error: 'No se pudo avisar al local' }, { status: 500 })
  }
}
