// ============================================================================
// Cobro automático — pausa por falta de pago (etapa 3)
// ============================================================================
// Rama automatico (PLAN-COBRO-AUTOMATICO.md, decisiones 2 y 5).
//   · Gracia: 48 h desde que Mercado Pago informa el rechazo (failedAt). Si no
//     hubo ningún cobro (p. ej. el comercio nunca autorizó), 48 h desde el fin
//     del día de cobro.
//   · Al vencer: la tienda pública se cierra (mensaje neutro), el admin entra
//     solo a Facturación para pagar, y el POS se bloquea en el próximo cierre
//     de caja — cuando no queden cajas ni mesas abiertas — con mail al admin.
//   · Al aprobarse el pago (suscripción o «Pagar ahora») se reactiva todo solo.
//   · Prórroga del superadmin: hold.extendedUntil.
// Distinto de la pausa manual (`status: 'paused'`), que no se toca.
// ============================================================================

import type { Types } from 'mongoose'
import Tenant from '@/models/Tenant'
import User from '@/models/User'
import Order from '@/models/Order'
import CashRegister from '@/models/CashRegister'
import BillingCharge from '@/models/BillingCharge'
import SystemAnnouncement from '@/models/SystemAnnouncement'
import { escapeHtml, sendEmail } from '@/lib/email'
import { BILLING_GRACE_HOURS, formatPesos } from '@/lib/billing/schedule'

export const BILLING_GRACE_MS = BILLING_GRACE_HOURS * 60 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000
const UNPAID_STATUSES = ['scheduled', 'processing', 'rejected', 'recycling', 'failed'] as const

/** Mensaje para clientes finales: no se cuenta el motivo. */
export const STORE_UNAVAILABLE_MESSAGE = 'Este local no está tomando pedidos en este momento.'
/** Mensaje para el POS bloqueado. */
export const POS_BILLING_HOLD_MESSAGE = 'La cuenta de este comercio está pausada por falta de pago. Pedile al dueño que entre al panel → Facturación para pagar y reactivarla.'

export interface HoldLike {
  billing?: { hold?: { active?: boolean; posBlockedAt?: Date | null } | null } | null
}

export function isBillingHoldActive(t: HoldLike | null | undefined): boolean {
  return t?.billing?.hold?.active === true
}

export function isPosBlockedByBilling(t: HoldLike | null | undefined): boolean {
  return isBillingHoldActive(t) && !!t?.billing?.hold?.posBlockedAt
}

/** ¿Se terminó la gracia de este cobro? (no cuenta cobros pagados ni anulados). */
export function graceExpired(
  charge: { status: string; dueAt: Date; failedAt?: Date | null },
  now: Date = new Date(),
): boolean {
  if (!(UNPAID_STATUSES as readonly string[]).includes(charge.status)) return false
  if (charge.failedAt) return now.getTime() - new Date(charge.failedAt).getTime() >= BILLING_GRACE_MS
  // Sin noticias de Mercado Pago: fin del día de cobro + 48 h.
  return now.getTime() >= new Date(charge.dueAt).getTime() + DAY_MS + BILLING_GRACE_MS
}

async function adminEmails(tenantId: Types.ObjectId | string): Promise<string[]> {
  const admins = await User.find({ tenantId, role: 'admin' }).select('email').lean<Array<{ email?: string }>>()
  return admins.map((a) => a.email).filter((e): e is string => !!e)
}

function mailHtml(tenantName: string, title: string, paragraphs: string[], ctaUrl: string, ctaText: string): string {
  return `<div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;padding:32px;background:#fff;border:1px solid #ede9e5;border-radius:16px;">
    <p style="font-weight:700;color:#0d0b0a;margin:0 0 16px;">TakeasyGO</p>
    <h1 style="font-size:20px;color:#0d0b0a;margin:0 0 12px;">${escapeHtml(title)}</h1>
    <p style="font-size:14px;color:#3c3a38;line-height:1.6;margin:0 0 8px;">Hola <b>${escapeHtml(tenantName)}</b>,</p>
    ${paragraphs.map((p) => `<p style="font-size:14px;color:#3c3a38;line-height:1.6;margin:0 0 8px;">${p}</p>`).join('')}
    <a href="${ctaUrl}" style="display:inline-block;margin-top:12px;background:#0d0b0a;color:#fff;font-size:13px;font-weight:600;text-decoration:none;padding:12px 24px;border-radius:100px;">${escapeHtml(ctaText)}</a>
  </div>`
}

async function notify(tenant: { _id: Types.ObjectId; name: string; slug: string }, title: string, paragraphs: string[], days = 14) {
  const appUrl = process.env.NEXTAUTH_URL ?? 'https://takeasygo.com'
  const billingUrl = `${appUrl}/${tenant.slug}/admin/billing`
  await SystemAnnouncement.create({
    title,
    content: paragraphs.map((p) => `<p>${p}</p>`).join(''),
    type: 'alert',
    status: 'published',
    targetTenantIds: [tenant._id],
    expiresAt: new Date(Date.now() + days * DAY_MS),
  })
  const html = mailHtml(tenant.name, title, paragraphs, billingUrl, 'Ir a Facturación')
  for (const email of await adminEmails(tenant._id)) {
    await sendEmail(email, title, html).catch((e) => console.error('[billing/hold] mail:', (e as Error)?.message))
  }
}

/**
 * Bloquea el POS si la pausa está activa y no quedan cajas abiertas ni mesas
 * abiertas (nunca se corta un servicio en curso). Devuelve true si bloqueó.
 */
export async function tryBlockPos(tenantId: Types.ObjectId | string, now: Date = new Date()): Promise<boolean> {
  const tenant = await Tenant.findById(tenantId).select('_id name slug billing.hold').lean<{ _id: Types.ObjectId; name: string; slug: string; billing?: { hold?: { active?: boolean; posBlockPending?: boolean } } }>()
  if (!tenant?.billing?.hold?.active || !tenant.billing.hold.posBlockPending) return false
  const [openRegisters, openTables] = await Promise.all([
    CashRegister.countDocuments({ tenantId: tenant._id, status: 'open' }),
    Order.countDocuments({ tenantId: tenant._id, status: 'open', deletedAt: null }),
  ])
  if (openRegisters > 0 || openTables > 0) return false
  const res = await Tenant.updateOne(
    { _id: tenant._id, 'billing.hold.active': true, 'billing.hold.posBlockPending': true },
    { $set: { 'billing.hold.posBlockPending': false, 'billing.hold.posBlockedAt': now } },
  )
  if (res.modifiedCount === 0) return false
  await notify(tenant, 'El POS quedó bloqueado por falta de pago', [
    'Cerraste la caja y, como tu plan sigue sin pagarse, <b>el POS quedó bloqueado</b> hasta que se pague.',
    'Entrá a <b>Facturación</b> y tocá <b>Pagar ahora</b>: apenas se acredita, el POS y tu tienda vuelven a funcionar solos.',
  ])
  return true
}

/** Activa la pausa por falta de pago (idempotente). */
export async function activateHold(tenantId: Types.ObjectId | string, chargeId: string, now: Date = new Date()): Promise<boolean> {
  const tenant = await Tenant.findById(tenantId).select('_id name slug features.posEnabled').lean<{ _id: Types.ObjectId; name: string; slug: string; features?: { posEnabled?: boolean } }>()
  if (!tenant) return false
  const res = await Tenant.updateOne(
    { _id: tenant._id, 'billing.hold.active': { $ne: true } },
    {
      $set: {
        'billing.hold.active': true,
        'billing.hold.since': now,
        'billing.hold.chargeId': chargeId,
        'billing.hold.posBlockPending': tenant.features?.posEnabled === true,
        'billing.hold.posBlockedAt': null,
      },
    },
  )
  if (res.modifiedCount === 0) return false
  const charge = await BillingCharge.findByIdAndUpdate(chargeId, { $set: { status: 'failed' } }, { new: true }).lean<{ amountCents: number }>()
  const amount = charge ? formatPesos(charge.amountCents) : 'tu plan'
  await notify(tenant, 'Tu tienda está pausada por falta de pago', [
    `No pudimos cobrar tu plan mensual (<b>${escapeHtml(amount)}</b>) y pasaron 48 horas. Por eso <b>tu tienda está pausada</b>: tus clientes no pueden hacer pedidos nuevos.`,
    'Entrá a <b>Facturación</b> y tocá <b>Pagar ahora</b>. Apenas se acredita el pago, todo vuelve a funcionar solo.',
    tenant.features?.posEnabled ? 'Tu POS sigue funcionando hasta el próximo cierre de caja. Después de cerrar la caja, se bloquea hasta que se pague.' : '',
  ].filter(Boolean))
  await tryBlockPos(tenant._id, now)
  return true
}

/** Levanta la pausa (pago aprobado, cobrado a mano o prórroga). Idempotente. */
export async function liftHold(tenantId: Types.ObjectId | string, now: Date = new Date()): Promise<boolean> {
  const tenant = await Tenant.findById(tenantId).select('_id name slug').lean<{ _id: Types.ObjectId; name: string; slug: string }>()
  if (!tenant) return false
  const res = await Tenant.updateOne(
    { _id: tenant._id, 'billing.hold.active': true },
    { $set: { 'billing.hold.active': false, 'billing.hold.posBlockPending': false, 'billing.hold.posBlockedAt': null, 'billing.hold.chargeId': null } },
  )
  if (res.modifiedCount === 0) return false
  await notify(tenant, 'Tu cuenta está activa de nuevo', [
    'Recibimos el pago de tu plan. <b>Tu tienda y tu POS ya funcionan con normalidad.</b> ¡Gracias!',
  ], 3)
  void now
  return true
}

export interface EnforcementResult {
  checked: number
  held: number
  posBlocked: number
  errors: number
}

/** Cron: activa las pausas que correspondan y bloquea los POS que quedaron sin cajas ni mesas abiertas. */
export async function runBillingEnforcement(now: Date = new Date()): Promise<EnforcementResult> {
  const result: EnforcementResult = { checked: 0, held: 0, posBlocked: 0, errors: 0 }

  const tenants = await Tenant.find({
    status: { $in: ['active', 'paused'] },
    'billing.autoCharge': true,
    'billing.hold.active': { $ne: true },
  }).select('_id slug billing.hold').lean<Array<{ _id: Types.ObjectId; slug: string; billing?: { hold?: { extendedUntil?: Date | null } } }>>()

  for (const t of tenants) {
    result.checked++
    try {
      const ext = t.billing?.hold?.extendedUntil
      if (ext && new Date(ext).getTime() > now.getTime()) continue
      const charges = await BillingCharge.find({ tenantId: t._id, status: { $in: [...UNPAID_STATUSES] }, dueAt: { $lte: now } })
        .sort({ dueAt: 1 })
        .select('_id status dueAt failedAt')
        .lean<Array<{ _id: Types.ObjectId; status: string; dueAt: Date; failedAt: Date | null }>>()
      const overdue = charges.find((c) => graceExpired(c, now))
      if (overdue && await activateHold(t._id, String(overdue._id), now)) result.held++
    } catch (e) {
      result.errors++
      console.error(`[billing/hold] ${t.slug}:`, (e as Error)?.message)
    }
  }

  const pending = await Tenant.find({ 'billing.hold.active': true, 'billing.hold.posBlockPending': true }).select('_id').lean<Array<{ _id: Types.ObjectId }>>()
  for (const t of pending) {
    try {
      if (await tryBlockPos(t._id, now)) result.posBlocked++
    } catch (e) {
      result.errors++
      console.error('[billing/hold] POS:', (e as Error)?.message)
    }
  }
  return result
}
