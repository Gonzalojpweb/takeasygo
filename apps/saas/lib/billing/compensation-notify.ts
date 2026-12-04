// Aviso al comercio cuando el superadmin enciende la compensación (etapa 5).
// Texto simple, sin palabras técnicas, con un ejemplo en números.

import type { Types } from 'mongoose'
import User from '@/models/User'
import SystemAnnouncement from '@/models/SystemAnnouncement'
import { escapeHtml, sendEmail } from '@/lib/email'
import { compensationGuide } from '@/lib/announcements/guide'

export async function notifyCompensationEnabled(tenant: { _id: Types.ObjectId; name: string; slug: string }, maxPercent: number): Promise<void> {
  const appUrl = process.env.NEXTAUTH_URL ?? 'https://takeasygo.com'
  const url = `${appUrl}/${tenant.slug}/admin/commissions`
  const ex = 10_000
  const toDebt = Math.round((ex * maxPercent) / 100)
  const fmt = (n: number) => `$${n.toLocaleString('es-AR')}`
  const paragraphs = [
    'Para que no tengas que hacer pagos a mano, si alguna vez quedás debiendo algo a TakeasyGO (comisiones de pedidos por transferencia o tu plan mensual), <b>lo vamos a descontar de a poco de tus ventas con Mercado Pago</b>.',
    `De cada venta descontamos como máximo el <b>${maxPercent} %</b>. Por ejemplo, en una venta de ${fmt(ex)}, hasta ${fmt(toDebt)} van a la deuda y ${fmt(ex - toDebt)} te llegan a vos.`,
    'Si no debés nada, no se descuenta nada. En <b>Comisiones → Descuentos en tus ventas</b> ves cuánto se descontó, en qué venta y cuánto te falta, y podés pagar el resto cuando quieras.',
  ]
  await SystemAnnouncement.create({
    title: 'Nuevo: tus comisiones se pagan solas desde tu Mercado Pago',
    content: paragraphs.map((p) => `<p>${p}</p>`).join(''),
    type: 'feature',
    // 04/12/2026: guía visual paso a paso (antes era un párrafo) y aceptación.
    guide: compensationGuide(maxPercent),
    templateKey: 'mp-commission-compensation-2026-12',
    requiresConsent: true,
    status: 'published',
    targetTenantIds: [tenant._id],
    expiresAt: new Date(Date.now() + 21 * 24 * 60 * 60 * 1000),
  })
  const admins = await User.find({ tenantId: tenant._id, role: 'admin' }).select('email').lean<Array<{ email?: string }>>()
  const html = `<div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;padding:32px;border:1px solid #ede9e5;border-radius:16px;">
    <p style="font-weight:700;margin:0 0 16px;">TakeasyGO</p>
    <p style="font-size:14px;line-height:1.6;">Hola <b>${escapeHtml(tenant.name)}</b>,</p>
    ${paragraphs.map((p) => `<p style="font-size:14px;line-height:1.6;">${p}</p>`).join('')}
    <a href="${url}" style="display:inline-block;background:#0d0b0a;color:#fff;padding:12px 24px;border-radius:100px;text-decoration:none;font-size:13px;font-weight:600;">Ver mis comisiones</a>
  </div>`
  for (const a of admins) {
    if (!a.email) continue
    await sendEmail(a.email, 'Tus deudas con TakeasyGO ahora se descuentan solas de tus ventas', html).catch((e) => console.error('[billing] mail compensación:', (e as Error)?.message))
  }
}
