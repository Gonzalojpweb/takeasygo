import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/mongoose'
import Tenant from '@/models/Tenant'
import { rateLimit } from '@/lib/rateLimit'
import { resolveMemberId } from '@/lib/club/member-auth'
import { RedemptionFlowError, memberRedemptionCode } from '@/lib/club/redemption-flow'

// ============================================================================
// GET /api/[tenant]/store/redemptions/[redemptionId]/code — QR dinámico del canje
// ============================================================================
// Solo el dueño del canje. Devuelve { qr, manual, secondsLeft }: el código
// cambia cada 30 s (una captura reenviada deja de servir). El secreto nunca
// sale del servidor.
// ============================================================================

export async function GET(request: NextRequest, { params }: { params: Promise<{ tenant: string; redemptionId: string }> }) {
  try {
    const { tenant: tenantSlug, redemptionId } = await params
    await connectDB()
    const tenant = await Tenant.findOne({ slug: tenantSlug, isActive: true }).select('_id').lean<{ _id: import('mongoose').Types.ObjectId }>()
    if (!tenant) return NextResponse.json({ error: 'Tenant no encontrado' }, { status: 404 })

    const memberId = await resolveMemberId(request, tenant._id)
    if (memberId instanceof NextResponse) return memberId

    const rl = await rateLimit(`redeem-code:${tenantSlug}:${memberId}`, 30, 60_000)
    if (!rl.success) return NextResponse.json({ error: 'Demasiados intentos. Esperá un momento.' }, { status: 429 })

    const code = await memberRedemptionCode({ tenantId: tenant._id, memberId, redemptionId })
    return NextResponse.json(code, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    if (error instanceof RedemptionFlowError) return NextResponse.json({ error: error.message }, { status: error.status })
    console.error('[Store Redemptions code] Error:', error)
    return NextResponse.json({ error: 'No se pudo generar el código' }, { status: 500 })
  }
}
