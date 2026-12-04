// ============================================================================
// Cobro automático — suscripción de Mercado Pago (etapa 2)
// ============================================================================
// Rama automatico (PLAN-COBRO-AUTOMATICO.md, sección 5.d). Probado en el
// entorno de prueba de Mercado Pago el 03/12/2026:
//   · Suscripción SIN plan y PENDIENTE: el comercio autoriza en el link de
//     Mercado Pago (saldo o tarjeta); no manejamos datos de tarjeta.
//   · start_date = día elegido a las 12:00 ART → Mercado Pago cobra ese día
//     (usa la zona -04:00 y cobra durante el día, no a las 00:00).
//   · Cambiar el monto = PUT (sin reautorizar). Cambiar el día = Mercado Pago
//     lo ignora → se cancela y el comercio vuelve a autorizar.
//   · external_reference «billing:<tenantId>» (el flujo viejo de cambio de
//     plan usa «<tenantId>:<plan>» y sigue igual).
// ============================================================================

import type { Types } from 'mongoose'
import Tenant from '@/models/Tenant'
import User from '@/models/User'
import BillingCharge, { type BillingChargeStatus } from '@/models/BillingCharge'
import SystemAnnouncement from '@/models/SystemAnnouncement'
import { escapeHtml, sendEmail } from '@/lib/email'
import { cycleKeyOf, dueAtFor, nextDueAt } from '@/lib/billing/schedule'
import { mpBillingFetch, type MpAuthorizedPayment, type MpPreapproval } from '@/lib/billing/mp-api'

export const BILLING_EXTERNAL_PREFIX = 'billing:'
const NOON_OFFSET_MS = 12 * 60 * 60 * 1000

export function billingExternalReference(tenantId: unknown): string {
  return `${BILLING_EXTERNAL_PREFIX}${String(tenantId)}`
}

export function tenantIdFromExternalReference(ref: string | null | undefined): string | null {
  if (!ref || !ref.startsWith(BILLING_EXTERNAL_PREFIX)) return null
  const id = ref.slice(BILLING_EXTERNAL_PREFIX.length)
  return /^[a-f0-9]{24}$/i.test(id) ? id : null
}

/** Día elegido a las 12:00 ART del próximo vencimiento: cae el mismo día también en -04:00. */
export function billingStartDate(chargeDay: number, now: Date = new Date()): Date {
  return new Date(nextDueAt(chargeDay, now).getTime() + NOON_OFFSET_MS)
}

export function buildBillingPreapprovalBody(p: {
  tenantId: unknown
  tenantName: string
  tenantSlug: string
  payerEmail: string
  chargeDay: number
  amountCents: number
  appUrl: string
  now?: Date
}) {
  return {
    reason: `TakeasyGO — plan mensual (${p.tenantName})`.slice(0, 250),
    external_reference: billingExternalReference(p.tenantId),
    payer_email: p.payerEmail,
    auto_recurring: {
      frequency: 1,
      frequency_type: 'months',
      start_date: billingStartDate(p.chargeDay, p.now).toISOString(),
      transaction_amount: Math.round(p.amountCents) / 100,
      currency_id: 'ARS',
    },
    back_url: `${p.appUrl}/${p.tenantSlug}/admin/billing?autorizacion=ok`,
    status: 'pending',
  }
}

interface TenantForBilling {
  _id: Types.ObjectId
  name: string
  slug: string
  subscription?: { preapprovalId?: string | null; status?: string | null }
  billing?: {
    chargeDay?: number | null
    monthlyAmountCents?: number | null
    autoCharge?: boolean
    mpSubscription?: {
      preapprovalId?: string | null
      status?: string | null
      chargeDay?: number | null
      amountCents?: number | null
      needsReauth?: boolean
    }
  }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

async function cancelPreapproval(id: string): Promise<void> {
  await mpBillingFetch('PUT', `/preapproval/${encodeURIComponent(id)}`, { status: 'cancelled' })
}

/**
 * El admin del comercio pide autorizar el cobro automático. Cancela la
 * autorización anterior (si había) y la suscripción del flujo viejo (para no
 * cobrar dos veces), crea la nueva pendiente y devuelve el link.
 */
export async function startBillingAuthorization(tenantId: unknown, payerEmailRaw: string, appUrl: string): Promise<{ initPoint: string }> {
  const tenant = await Tenant.findById(tenantId).select('_id name slug subscription billing').lean<TenantForBilling>()
  if (!tenant) throw new Error('Comercio no encontrado')
  const b = tenant.billing
  if (!b?.autoCharge || !b.chargeDay || !b.monthlyAmountCents || b.monthlyAmountCents <= 0) {
    throw new Error('El cobro automático no está configurado para tu comercio. Escribinos y lo activamos.')
  }
  const payerEmail = String(payerEmailRaw ?? '').trim().toLowerCase()
  if (!EMAIL_RE.test(payerEmail)) throw new Error('Ingresá el mail de tu cuenta de Mercado Pago.')

  const prev = b.mpSubscription
  if (prev?.preapprovalId && prev.status !== 'cancelled') {
    await cancelPreapproval(prev.preapprovalId).catch((e) => console.warn('[billing] no se pudo cancelar la autorización anterior:', (e as Error)?.message))
  }
  if (tenant.subscription?.preapprovalId && tenant.subscription.status === 'authorized') {
    await cancelPreapproval(tenant.subscription.preapprovalId).catch((e) => console.warn('[billing] no se pudo cancelar la suscripción vieja:', (e as Error)?.message))
    await Tenant.updateOne({ _id: tenant._id }, { $set: { 'subscription.status': 'cancelled', 'subscription.lastUpdated': new Date() } })
  }

  const created = await mpBillingFetch<MpPreapproval>('POST', '/preapproval', buildBillingPreapprovalBody({
    tenantId: tenant._id,
    tenantName: tenant.name,
    tenantSlug: tenant.slug,
    payerEmail,
    chargeDay: b.chargeDay,
    amountCents: b.monthlyAmountCents,
    appUrl,
  }))
  if (!created?.id || !created.init_point) throw new Error('Mercado Pago no devolvió el link de autorización')

  await Tenant.updateOne({ _id: tenant._id }, {
    $set: {
      'billing.mpSubscription': {
        preapprovalId: created.id,
        status: 'pending',
        payerEmail,
        chargeDay: b.chargeDay,
        amountCents: b.monthlyAmountCents,
        authorizedAt: null,
        needsReauth: false,
        lastSyncError: null,
        updatedAt: new Date(),
      },
    },
  })
  return { initPoint: created.init_point }
}

async function notifyReauthNeeded(tenant: { _id: Types.ObjectId; name: string; slug: string }, chargeDay: number) {
  const appUrl = process.env.NEXTAUTH_URL ?? 'https://takeasygo.com'
  const text = `Cambiamos el día de cobro de tu plan al <b>${chargeDay} de cada mes</b>. Para que el cobro siga siendo automático, entrá a <b>Facturación</b> y volvé a autorizarlo en Mercado Pago (es un minuto).`
  await SystemAnnouncement.create({
    title: 'Volvé a autorizar el cobro automático de tu plan',
    content: `<p>${text}</p>`,
    type: 'alert',
    status: 'published',
    targetTenantIds: [tenant._id],
    expiresAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000),
  })
  const admins = await User.find({ tenantId: tenant._id, role: 'admin' }).select('email').lean<Array<{ email?: string }>>()
  const html = `<div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;padding:32px;border:1px solid #ede9e5;border-radius:16px;">
    <p style="font-weight:700;margin:0 0 16px;">TakeasyGO</p>
    <p style="font-size:14px;line-height:1.6;">Hola <b>${escapeHtml(tenant.name)}</b>,</p>
    <p style="font-size:14px;line-height:1.6;">${text}</p>
    <a href="${appUrl}/${tenant.slug}/admin/billing" style="display:inline-block;background:#0d0b0a;color:#fff;padding:12px 24px;border-radius:100px;text-decoration:none;font-size:13px;font-weight:600;">Ir a Facturación</a>
  </div>`
  for (const a of admins) {
    if (!a.email) continue
    await sendEmail(a.email, 'Volvé a autorizar el cobro automático de tu plan', html).catch((e) => console.error('[billing] mail reautorizar:', (e as Error)?.message))
  }
}

/**
 * Después de que el superadmin guarda la configuración: lleva Mercado Pago a
 * lo que quedó cargado. Nunca tira (anota el error en lastSyncError).
 *   · Cobro automático apagado → cancela la autorización.
 *   · Cambió el día → cancela y pide volver a autorizar (Mercado Pago no
 *     deja mover el día).
 *   · Cambió el monto → lo actualiza en Mercado Pago (sin reautorizar).
 */
export async function syncBillingSubscription(tenantId: unknown): Promise<void> {
  const tenant = await Tenant.findById(tenantId).select('_id name slug billing').lean<TenantForBilling>()
  const b = tenant?.billing
  const sub = b?.mpSubscription
  if (!tenant || !b || !sub?.preapprovalId || sub.status === 'cancelled') return
  const now = new Date()
  try {
    if (!b.autoCharge) {
      await cancelPreapproval(sub.preapprovalId)
      await Tenant.updateOne({ _id: tenant._id }, { $set: { 'billing.mpSubscription.status': 'cancelled', 'billing.mpSubscription.lastSyncError': null, 'billing.mpSubscription.updatedAt': now } })
      return
    }
    if (b.chargeDay && sub.chargeDay !== b.chargeDay) {
      await cancelPreapproval(sub.preapprovalId)
      await Tenant.updateOne({ _id: tenant._id }, { $set: { 'billing.mpSubscription.status': 'cancelled', 'billing.mpSubscription.needsReauth': true, 'billing.mpSubscription.lastSyncError': null, 'billing.mpSubscription.updatedAt': now } })
      await notifyReauthNeeded(tenant, b.chargeDay)
      return
    }
    if (b.monthlyAmountCents && b.monthlyAmountCents > 0 && sub.amountCents !== b.monthlyAmountCents) {
      await mpBillingFetch('PUT', `/preapproval/${encodeURIComponent(sub.preapprovalId)}`, {
        auto_recurring: { transaction_amount: b.monthlyAmountCents / 100, currency_id: 'ARS' },
      })
      await Tenant.updateOne({ _id: tenant._id }, { $set: { 'billing.mpSubscription.amountCents': b.monthlyAmountCents, 'billing.mpSubscription.lastSyncError': null, 'billing.mpSubscription.updatedAt': now } })
    }
  } catch (e) {
    const msg = (e as Error)?.message ?? 'Error con Mercado Pago'
    console.error(`[billing] sync ${tenant.slug}:`, msg)
    await Tenant.updateOne({ _id: tenant._id }, { $set: { 'billing.mpSubscription.lastSyncError': msg, 'billing.mpSubscription.updatedAt': now } })
  }
}

/** Webhook subscription_preapproval de una suscripción del cobro automático. */
export async function applyBillingPreapproval(pre: MpPreapproval): Promise<boolean> {
  const tenantId = tenantIdFromExternalReference(pre.external_reference)
  if (!tenantId) return false
  const tenant = await Tenant.findById(tenantId).select('_id billing').lean<TenantForBilling>()
  // Solo la autorización vigente: un aviso de una suscripción vieja (ya reemplazada) no pisa nada.
  if (!tenant || tenant.billing?.mpSubscription?.preapprovalId !== pre.id) return true
  const set: Record<string, unknown> = { 'billing.mpSubscription.status': pre.status, 'billing.mpSubscription.updatedAt': new Date() }
  if (pre.status === 'authorized') {
    set['billing.mpSubscription.authorizedAt'] = new Date()
    set['billing.mpSubscription.needsReauth'] = false
  }
  await Tenant.updateOne({ _id: tenant._id }, { $set: set })
  return true
}

/** Estado del cobro según lo que informa Mercado Pago (nunca retrocede un cobro ya pagado). */
export function chargeStatusFromAuthorizedPayment(ap: MpAuthorizedPayment): BillingChargeStatus {
  const pay = ap.payment?.status
  if (pay === 'approved') return 'approved'
  if (pay === 'rejected' || pay === 'cancelled') return ap.status === 'recycling' ? 'recycling' : 'rejected'
  if (ap.status === 'recycling') return 'recycling'
  return 'processing'
}

/** Webhook subscription_authorized_payment: registra el cobro del mes en BillingCharge. */
export async function applyBillingAuthorizedPayment(ap: MpAuthorizedPayment, now: Date = new Date()): Promise<boolean> {
  const tenant = await Tenant.findOne({ 'billing.mpSubscription.preapprovalId': ap.preapproval_id })
    .select('_id billing').lean<TenantForBilling>()
  if (!tenant) return false

  const debit = ap.debit_date ? new Date(ap.debit_date) : now
  const cycleKey = cycleKeyOf(debit)
  const [y, m] = cycleKey.split('-').map(Number)
  const chargeDay = tenant.billing?.mpSubscription?.chargeDay ?? tenant.billing?.chargeDay ?? 1
  const amountCents = typeof ap.transaction_amount === 'number' ? Math.round(ap.transaction_amount * 100) : (tenant.billing?.monthlyAmountCents ?? 0)

  const charge = await BillingCharge.findOneAndUpdate(
    { tenantId: tenant._id, cycleKey },
    { $setOnInsert: { tenantId: tenant._id, cycleKey, dueAt: dueAtFor(y, m, chargeDay), amountCents, status: 'scheduled' } },
    { upsert: true, new: true },
  )
  if (charge.status === 'approved' || charge.status === 'paid_manual') return true

  const status = chargeStatusFromAuthorizedPayment(ap)
  charge.status = status
  charge.lastPaymentStatus = ap.payment?.status ?? ap.status ?? null
  charge.lastStatusDetail = ap.payment?.status_detail ?? null
  const paymentId = ap.payment?.id != null ? String(ap.payment.id) : String(ap.id)
  if (!charge.mpPaymentIds.includes(paymentId)) charge.mpPaymentIds.push(paymentId)
  if (status === 'approved') charge.paidAt = now
  if ((status === 'rejected' || status === 'recycling') && !charge.failedAt) charge.failedAt = now
  await charge.save()
  // Etapa 3: un cobro aprobado reactiva la tienda si estaba pausada por falta de pago.
  if (status === 'approved') {
    const { liftHold } = await import('@/lib/billing/hold')
    await liftHold(tenant._id, now)
  }
  return true
}
