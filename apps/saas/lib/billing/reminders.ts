// ============================================================================
// Cobro automático — ciclo del mes y aviso 24 h antes
// ============================================================================
// Rama automatico, 03/12/2026 (PLAN-COBRO-AUTOMATICO.md, etapa 1).
// Lo corre el cron /api/cron/billing-reminders cada hora:
//   1. Para cada comercio con cobro automático encendido (día + monto
//      cargados por el superadmin) asegura el BillingCharge del próximo
//      vencimiento (uno por mes).
//   2. Si faltan 24 h o menos, avisa UNA vez (reserva atómica de
//      reminderSentAt): mail a los admins + anuncio en el panel.
// No cobra nada: el cobro llega en la etapa 2.
// ============================================================================

import type { Types } from 'mongoose'
import Tenant from '@/models/Tenant'
import User from '@/models/User'
import BillingCharge from '@/models/BillingCharge'
import SystemAnnouncement from '@/models/SystemAnnouncement'
import { escapeHtml, sendEmail } from '@/lib/email'
import { cycleKeyOf, formatDueDay, formatPesos, isInReminderWindow, nextDueAt } from '@/lib/billing/schedule'
import { billingReminderGuide } from '@/lib/announcements/guide'

interface BillingTenant {
  _id: Types.ObjectId
  name: string
  slug: string
  billing?: { chargeDay?: number | null; monthlyAmountCents?: number | null; autoCharge?: boolean }
}

export interface ReminderRunResult {
  tenants: number
  chargesEnsured: number
  remindersSent: number
  errors: number
}

/** Asegura el cobro del próximo vencimiento. Si todavía no se avisó, lo alinea con el día y el monto vigentes. */
export async function ensureUpcomingCharge(tenant: BillingTenant, now: Date = new Date()) {
  const chargeDay = tenant.billing?.chargeDay
  const amountCents = tenant.billing?.monthlyAmountCents
  if (!chargeDay || !amountCents || amountCents <= 0) return null

  const dueAt = nextDueAt(chargeDay, now)
  const cycleKey = cycleKeyOf(dueAt)
  const charge = await BillingCharge.findOneAndUpdate(
    { tenantId: tenant._id, cycleKey },
    { $setOnInsert: { tenantId: tenant._id, cycleKey, dueAt, amountCents, status: 'scheduled' } },
    { upsert: true, new: true },
  )
  // El superadmin cambió el día o el monto antes del aviso: rige para este
  // ciclo. Si lo había apagado y lo vuelve a encender, el ciclo anulado revive.
  const editable = (charge.status === 'scheduled' || charge.status === 'cancelled') && !charge.reminderSentAt
  if (
    editable &&
    (charge.status === 'cancelled' || charge.dueAt.getTime() !== dueAt.getTime() || charge.amountCents !== amountCents)
  ) {
    charge.status = 'scheduled'
    charge.dueAt = dueAt
    charge.amountCents = amountCents
    await charge.save()
  }
  return charge
}

function reminderEmailHtml(p: { tenantName: string; amount: string; day: string; billingUrl: string }): string {
  return `
    <div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;padding:32px;background:#ffffff;border-radius:16px;border:1px solid #ede9e5;">
      <p style="font-size:16px;font-weight:700;color:#0d0b0a;margin:0 0 20px;">TakeasyGO</p>
      <h1 style="font-size:20px;color:#0d0b0a;margin:0 0 12px;">Mañana se cobra tu plan mensual</h1>
      <p style="font-size:14px;color:#3c3a38;line-height:1.6;margin:0 0 8px;">Hola <b>${escapeHtml(p.tenantName)}</b>,</p>
      <p style="font-size:14px;color:#3c3a38;line-height:1.6;margin:0 0 8px;">
        El <b>${escapeHtml(p.day)}</b> vamos a cobrar tu plan de TakeasyGO: <b>${escapeHtml(p.amount)}</b>.
      </p>
      <p style="font-size:14px;color:#3c3a38;line-height:1.6;margin:0 0 20px;">
        Revisá que tu medio de pago tenga saldo. Si el cobro no se puede hacer, tu tienda se pausa a las 48 horas hasta que se pague.
      </p>
      <a href="${p.billingUrl}" style="display:inline-block;background:#0d0b0a;color:#ffffff;font-size:13px;font-weight:600;text-decoration:none;padding:12px 24px;border-radius:100px;">Ver mi plan</a>
      <p style="font-size:12px;color:#8a8580;margin:20px 0 0;line-height:1.6;">Si tenés dudas, respondé este mail.</p>
    </div>`
}

async function sendReminder(tenant: BillingTenant, charge: { dueAt: Date; amountCents: number }) {
  const amount = formatPesos(charge.amountCents)
  const day = formatDueDay(charge.dueAt)
  const appUrl = process.env.NEXTAUTH_URL ?? 'https://takeasygo.com'
  const billingUrl = `${appUrl}/${tenant.slug}/admin/billing`

  await SystemAnnouncement.create({
    title: `Mañana se cobra tu plan: ${amount}`,
    content: `<p>El <b>${escapeHtml(day)}</b> vamos a cobrar tu plan mensual de TakeasyGO: <b>${escapeHtml(amount)}</b>.</p><p>Revisá que tu medio de pago tenga saldo. Si el cobro no se puede hacer, tu tienda se pausa a las 48 horas hasta que se pague.</p>`,
    type: 'alert',
    status: 'published',
    targetTenantIds: [tenant._id],
    expiresAt: new Date(charge.dueAt.getTime() + 24 * 60 * 60 * 1000),
    // 04/12/2026: tarjeta visual con el día, el monto y qué pasa si no sale.
    guide: billingReminderGuide({ amount, day }),
  })

  const admins = await User.find({ tenantId: tenant._id, role: 'admin' }).select('email').lean<Array<{ email?: string }>>()
  const html = reminderEmailHtml({ tenantName: tenant.name, amount, day, billingUrl })
  for (const a of admins) {
    if (!a.email) continue
    try {
      await sendEmail(a.email, `Mañana se cobra tu plan de TakeasyGO (${amount})`, html)
    } catch (e) {
      console.error('[billing/reminders] no se pudo mandar el mail:', (e as Error)?.message)
    }
  }
}

export async function runBillingReminders(now: Date = new Date()): Promise<ReminderRunResult> {
  const tenants = await Tenant.find({
    status: { $in: ['active', 'paused'] },
    'billing.autoCharge': true,
    'billing.chargeDay': { $ne: null },
    'billing.monthlyAmountCents': { $gt: 0 },
  }).select('_id name slug billing').lean<BillingTenant[]>()

  const result: ReminderRunResult = { tenants: tenants.length, chargesEnsured: 0, remindersSent: 0, errors: 0 }
  for (const tenant of tenants) {
    try {
      const charge = await ensureUpcomingCharge(tenant, now)
      if (!charge) continue
      result.chargesEnsured++
      if (!isInReminderWindow(charge.dueAt, now) || charge.reminderSentAt) continue
      // Reserva atómica: dos corridas a la vez no mandan dos avisos.
      const claimed = await BillingCharge.findOneAndUpdate(
        { _id: charge._id, reminderSentAt: null, status: 'scheduled' },
        { $set: { reminderSentAt: now } },
        { new: true },
      )
      if (!claimed) continue
      await sendReminder(tenant, claimed)
      result.remindersSent++
    } catch (e) {
      result.errors++
      console.error(`[billing/reminders] ${tenant.slug}:`, (e as Error)?.message)
    }
  }
  return result
}
