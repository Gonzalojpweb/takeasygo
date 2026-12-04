import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { connectDB } from '@/lib/mongoose'
import Tenant from '@/models/Tenant'
import BillingCharge from '@/models/BillingCharge'
import { requireSuperAdmin } from '@/lib/apiAuth'
import { getIdentitySession } from '@/lib/tenant-access'
import { logAudit } from '@/lib/audit'
import { liftHold } from '@/lib/billing/hold'
import { findPayableCharge } from '@/lib/billing/manual-payment'
import { mpBillingFetch } from '@/lib/billing/mp-api'

// ============================================================================
// POST /api/superadmin/tenants/[tenantId]/billing/hold — pausa por falta de pago
// ============================================================================
// Cobro automático, etapa 3. Acciones del superadmin:
//   { action: 'mark_paid' } → el cobro impago queda «cobrado a mano» (p. ej.
//       pagó por transferencia) y se levanta la pausa. Si Mercado Pago seguía
//       reintentando ese cobro, se cancela la suscripción (para no cobrar dos
//       veces) y el comercio tiene que volver a autorizar.
//   { action: 'extend', hours? } → prórroga (default 48 h): se levanta la
//       pausa y no se vuelve a pausar antes de esa fecha.
// ============================================================================

type Params = { params: Promise<{ tenantId: string }> }

export async function POST(request: NextRequest, { params }: Params) {
  const authError = await requireSuperAdmin()
  if (authError) return authError
  const { tenantId } = await params
  if (!mongoose.isValidObjectId(tenantId)) return NextResponse.json({ error: 'Tenant no encontrado' }, { status: 404 })
  await connectDB()

  const body = await request.json().catch(() => ({}))
  const action = body?.action
  if (action !== 'mark_paid' && action !== 'extend') return NextResponse.json({ error: 'Acción inválida' }, { status: 400 })

  const tenant = await Tenant.findById(tenantId).select('_id billing.hold billing.mpSubscription').lean<{
    _id: mongoose.Types.ObjectId
    billing?: { hold?: { active?: boolean; chargeId?: string | null }; mpSubscription?: { preapprovalId?: string | null; status?: string | null } }
  }>()
  if (!tenant) return NextResponse.json({ error: 'Tenant no encontrado' }, { status: 404 })

  const now = new Date()
  const session = await getIdentitySession()
  let details: Record<string, unknown> = { action }

  if (action === 'mark_paid') {
    const charge = await findPayableCharge(tenant, now)
    if (!charge && !tenant.billing?.hold?.active) return NextResponse.json({ error: 'Este comercio no tiene cobros impagos.' }, { status: 400 })
    if (charge) {
      const wasRetrying = ['recycling', 'rejected', 'failed'].includes(charge.status)
      charge.status = 'paid_manual'
      charge.paidAt = now
      await charge.save()
      details = { ...details, chargeId: String(charge._id), cycleKey: charge.cycleKey, amountCents: charge.amountCents }
      const sub = tenant.billing?.mpSubscription
      if (wasRetrying && sub?.preapprovalId && sub.status === 'authorized') {
        await mpBillingFetch('PUT', `/preapproval/${encodeURIComponent(sub.preapprovalId)}`, { status: 'cancelled' })
          .catch((e) => console.error('[superadmin/billing/hold] cancelar suscripción:', (e as Error)?.message))
        await Tenant.updateOne({ _id: tenant._id }, { $set: { 'billing.mpSubscription.status': 'cancelled', 'billing.mpSubscription.needsReauth': true, 'billing.mpSubscription.updatedAt': now } })
        details.subscriptionCancelled = true
      }
    }
    await liftHold(tenant._id, now)
  } else {
    const hours = Math.min(24 * 30, Math.max(1, Number(body?.hours) || 48))
    const until = new Date(now.getTime() + hours * 60 * 60 * 1000)
    await Tenant.updateOne({ _id: tenant._id }, { $set: { 'billing.hold.extendedUntil': until } })
    await liftHold(tenant._id, now)
    details = { ...details, hours, extendedUntil: until.toISOString() }
  }

  await logAudit({
    tenantId,
    action: `superadmin.billing.hold.${action}`,
    entity: 'Tenant',
    entityId: tenantId,
    details,
    request,
    userId: session?.user?.id ?? null,
    userName: session?.user?.name ?? 'Superadmin',
    userRole: 'superadmin',
  })

  const fresh = await Tenant.findById(tenantId).select('billing.hold').lean<{ billing?: { hold?: { active?: boolean; extendedUntil?: Date | null } } }>()
  const unpaid = await BillingCharge.countDocuments({ tenantId: tenant._id, status: { $in: ['rejected', 'recycling', 'failed'] } })
  return NextResponse.json({
    ok: true,
    hold: { active: fresh?.billing?.hold?.active === true, extendedUntil: fresh?.billing?.hold?.extendedUntil ? new Date(fresh.billing.hold.extendedUntil).toISOString() : null },
    unpaidCharges: unpaid,
  })
}
