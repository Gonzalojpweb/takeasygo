// ============================================================================
// Cobro automático — «Pagar ahora» (pago único del cobro impago, etapa 3)
// ============================================================================
// Rama automatico (PLAN-COBRO-AUTOMATICO.md). Checkout de Mercado Pago con la
// cuenta de TakeasyGO por el monto del BillingCharge impago.
//   · external_reference «billing-charge:<chargeId>»
//   · Webhook propio: /api/webhooks/mp-billing-payment (firma de plataforma).
//   · Al aprobarse: cobro pagado + se levanta la pausa. Si la suscripción
//     seguía reintentando ese cobro, se cancela (si no, Mercado Pago podría
//     cobrarlo otra vez) y se le pide al comercio volver a autorizar.
// ============================================================================

import type { Types } from 'mongoose'
import Tenant from '@/models/Tenant'
import BillingCharge from '@/models/BillingCharge'
import SystemAnnouncement from '@/models/SystemAnnouncement'
import { mpBillingFetch } from '@/lib/billing/mp-api'
import { liftHold } from '@/lib/billing/hold'

export const BILLING_CHARGE_REF_PREFIX = 'billing-charge:'
const UNPAID = ['scheduled', 'processing', 'rejected', 'recycling', 'failed']

export function chargeIdFromPaymentRef(ref: string | null | undefined): string | null {
  if (!ref || !ref.startsWith(BILLING_CHARGE_REF_PREFIX)) return null
  const id = ref.slice(BILLING_CHARGE_REF_PREFIX.length)
  return /^[a-f0-9]{24}$/i.test(id) ? id : null
}

/** Cobro que hay que pagar: el que causó la pausa o el impago vencido más viejo. */
export async function findPayableCharge(tenant: { _id: Types.ObjectId; billing?: { hold?: { active?: boolean; chargeId?: string | null } } }, now: Date = new Date()) {
  const heldId = tenant.billing?.hold?.active ? tenant.billing.hold.chargeId : null
  if (heldId) {
    const held = await BillingCharge.findOne({ _id: heldId, tenantId: tenant._id, status: { $in: UNPAID } })
    if (held) return held
  }
  // Rechazado / reintentando / sin pagar, o el día de cobro ya terminó sin
  // cobro. El mismo día de cobro no: Mercado Pago puede estar cobrando y el
  // comercio pagaría dos veces.
  const dayEnded = new Date(now.getTime() - 24 * 60 * 60 * 1000)
  return BillingCharge.findOne({
    tenantId: tenant._id,
    $or: [
      { status: { $in: ['rejected', 'recycling', 'failed'] } },
      { status: { $in: ['scheduled', 'processing'] }, dueAt: { $lte: dayEnded } },
    ],
  }).sort({ dueAt: 1 })
}

export async function createManualPaymentLink(tenantId: Types.ObjectId | string, appUrl: string): Promise<{ initPoint: string; amountCents: number }> {
  const tenant = await Tenant.findById(tenantId).select('_id slug billing.hold').lean<{ _id: Types.ObjectId; slug: string; billing?: { hold?: { active?: boolean; chargeId?: string | null } } }>()
  if (!tenant) throw new Error('Comercio no encontrado')
  const charge = await findPayableCharge(tenant)
  if (!charge) throw new Error('No tenés cobros pendientes de pago.')
  const back = `${appUrl}/${tenant.slug}/admin/billing`
  const pref = await mpBillingFetch<{ id: string; init_point?: string }>('POST', '/checkout/preferences', {
    items: [{
      id: String(charge._id),
      title: `TakeasyGO — plan mensual (${charge.cycleKey})`,
      quantity: 1,
      unit_price: charge.amountCents / 100,
      currency_id: 'ARS',
    }],
    external_reference: `${BILLING_CHARGE_REF_PREFIX}${charge._id}`,
    notification_url: `${appUrl}/api/webhooks/mp-billing-payment`,
    back_urls: { success: `${back}?pago=ok`, pending: `${back}?pago=pendiente`, failure: `${back}?pago=error` },
    auto_return: 'approved',
  })
  if (!pref?.init_point) throw new Error('Mercado Pago no devolvió el link de pago')
  return { initPoint: pref.init_point, amountCents: charge.amountCents }
}

export interface MpPaymentLite {
  id: number | string
  status?: string
  external_reference?: string
  transaction_amount?: number
}

/** Webhook: pago único aprobado → cobro pagado y pausa levantada. Idempotente. */
export async function applyManualBillingPayment(payment: MpPaymentLite, now: Date = new Date()): Promise<boolean> {
  const chargeId = chargeIdFromPaymentRef(payment.external_reference)
  if (!chargeId || payment.status !== 'approved') return false
  const charge = await BillingCharge.findById(chargeId)
  if (!charge) return false
  if (charge.status === 'approved' || charge.status === 'paid_manual') return true
  const paidCents = Math.round((payment.transaction_amount ?? 0) * 100)
  if (paidCents + 1 < charge.amountCents) {
    console.error(`[billing] pago ${payment.id} menor al cobro ${chargeId}: ${paidCents} < ${charge.amountCents}`)
    return false
  }
  const wasRetrying = charge.status === 'recycling' || charge.status === 'rejected' || charge.status === 'failed'
  charge.status = 'approved'
  charge.paidAt = now
  charge.lastPaymentStatus = 'approved_manual'
  if (!charge.mpPaymentIds.includes(String(payment.id))) charge.mpPaymentIds.push(String(payment.id))
  await charge.save()

  if (wasRetrying) await stopSubscriptionRetries(charge.tenantId, now)
  await liftHold(charge.tenantId, now)
  return true
}

/**
 * Un cobro que Mercado Pago seguía reintentando se pagó por otro lado («Pagar
 * ahora», descuento en ventas o el superadmin): se corta la suscripción para
 * que no lo cobre dos veces y el comercio la vuelve a autorizar para los
 * meses siguientes (aviso en el panel).
 */
export async function stopSubscriptionRetries(tenantId: Types.ObjectId | string, now: Date = new Date()): Promise<boolean> {
  const tenant = await Tenant.findById(tenantId).select('_id billing.mpSubscription').lean<{ _id: Types.ObjectId; billing?: { mpSubscription?: { preapprovalId?: string | null; status?: string | null } } }>()
  const sub = tenant?.billing?.mpSubscription
  if (!tenant || !sub?.preapprovalId || sub.status !== 'authorized') return false
  await mpBillingFetch('PUT', `/preapproval/${encodeURIComponent(sub.preapprovalId)}`, { status: 'cancelled' })
    .catch((e) => console.error('[billing] no se pudo cancelar la suscripción:', (e as Error)?.message))
  await Tenant.updateOne({ _id: tenant._id }, { $set: { 'billing.mpSubscription.status': 'cancelled', 'billing.mpSubscription.needsReauth': true, 'billing.mpSubscription.updatedAt': now } })
  await SystemAnnouncement.create({
    title: 'Volvé a autorizar el cobro automático',
    content: '<p>Recibimos el pago de tu plan, ¡gracias! Para que los próximos meses se cobren solos, entrá a <b>Facturación</b> y volvé a autorizar el cobro automático en Mercado Pago.</p>',
    type: 'alert',
    status: 'published',
    targetTenantIds: [tenant._id],
    expiresAt: new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000),
  })
  return true
}
