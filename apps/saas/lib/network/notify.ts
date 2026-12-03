// ============================================================================
// Aviso al cliente: «Ganaste un beneficio» (red de beneficios, 03/12/2026)
// ============================================================================
// Cuando un pedido del comercio emisor genera beneficios, se le manda un email
// al cliente (al email del pedido) con cada beneficio, en qué comercio se usa,
// hasta cuándo y el botón para verlo o guardarlo en su cuenta TGO. Usa el
// SMTP que ya tiene la plataforma (lib/email): sin proveedores nuevos.
//
// El link para guardar (claim) solo viaja al email del pedido, y el canje igual
// exige una cuenta con ESE email verificado (engine.claimBenefit).
// Nunca tira: si el email falla, el beneficio queda emitido igual y se ve en
// el seguimiento del pedido.
// ============================================================================

import { escapeHtml, safeHeader, sendEmail } from '@/lib/email'
import { getBaseUrl } from '@/lib/site-url'

export interface IssuedBenefitNotice {
  title: string
  receiverTenantId: string
  expiresAt: Date
  /** Token para guardarlo en la cuenta (cliente sin cuenta TGO verificada). */
  claimToken: string | null
}

const SEND_TIMEOUT_MS = 10_000

function fmtDate(d: Date): string {
  return d.toLocaleDateString('es-AR', { day: 'numeric', month: 'long', timeZone: 'America/Argentina/Buenos_Aires' })
}

/** Arma el email (puro: se testea sin SMTP). */
export function buildBenefitEmail(input: {
  emitterName: string
  benefits: Array<IssuedBenefitNotice & { receiverName: string }>
  baseUrl: string
}): { subject: string; html: string } {
  const { emitterName, benefits, baseUrl } = input
  const first = benefits[0]
  const subject = benefits.length === 1
    ? `Ganaste un beneficio en ${first.receiverName} 🎁`
    : `Ganaste ${benefits.length} beneficios por tu compra en ${emitterName} 🎁`
  const needsClaim = benefits.some(b => b.claimToken)
  const rows = benefits.map(b => {
    const url = b.claimToken
      ? `${baseUrl}/app/beneficios?reclamar=${encodeURIComponent(b.claimToken)}`
      : `${baseUrl}/app/beneficios`
    return `
      <div style="border:1px solid #ede9e5;border-radius:14px;padding:18px 20px;margin:0 0 12px;">
        <p style="margin:0 0 4px;font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#f74211;font-weight:700;">${escapeHtml(b.receiverName)}</p>
        <p style="margin:0 0 6px;font-size:18px;color:#0d0b0a;font-weight:600;">${escapeHtml(b.title)}</p>
        <p style="margin:0 0 14px;font-size:13px;color:#6b6460;">Válido hasta el ${escapeHtml(fmtDate(b.expiresAt))}.</p>
        <a href="${escapeHtml(url)}" style="display:inline-block;background:#0d0b0a;color:#fff;font-size:13px;font-weight:600;text-decoration:none;padding:11px 22px;border-radius:100px;">
          ${b.claimToken ? 'Guardar mi beneficio' : 'Ver mi beneficio'}
        </a>
      </div>`
  }).join('')
  const html = `
    <div style="font-family:'DM Sans',Arial,sans-serif;max-width:480px;margin:0 auto;padding:36px 28px;background:#fff;">
      <p style="margin:0 0 24px;font-size:16px;font-weight:600;color:#0d0b0a;">Takeasygo</p>
      <h1 style="font-size:22px;font-weight:500;color:#0d0b0a;margin:0 0 8px;">¡Gracias por tu compra en ${escapeHtml(emitterName)}!</h1>
      <p style="font-size:14px;color:#6b6460;line-height:1.6;margin:0 0 24px;">
        Te regalamos ${benefits.length === 1 ? 'un beneficio' : 'estos beneficios'} para usar en otros comercios de la red.
      </p>
      ${rows}
      <p style="font-size:13px;color:#6b6460;line-height:1.6;margin:20px 0 0;">
        <strong style="color:#0d0b0a;">Cómo usarlo:</strong>
        ${needsClaim ? 'guardalo en tu cuenta TGO (entrás con este mismo email), y ' : ''}cuando compres en el comercio, mostrá el QR de «Mis beneficios»
        o usalo al pagar en su tienda online.
      </p>
      <p style="font-size:11px;color:#b0aaa6;margin:24px 0 0;line-height:1.6;">
        Recibís este email por tu pedido en ${escapeHtml(emitterName)}. Podés dejar de recibir beneficios de la red desde «Mis beneficios».
      </p>
    </div>`
  return { subject: safeHeader(subject), html }
}

/** Manda el aviso. Nunca tira. */
export async function notifyBenefitsIssued(input: { email: string; emitterTenantId: string; benefits: IssuedBenefitNotice[] }): Promise<void> {
  if (!input.benefits.length || !input.email.includes('@')) return
  if (!process.env.SMTP_HOST) return // sin SMTP configurado (dev/tests)
  try {
    const { default: Tenant } = await import('@/models/Tenant')
    const ids = [input.emitterTenantId, ...input.benefits.map(b => b.receiverTenantId)]
    const tenants = await Tenant.find({ _id: { $in: ids } }).select('name').lean<Array<{ _id: unknown; name: string }>>()
    const nameOf = new Map(tenants.map(t => [String(t._id), t.name]))
    const { subject, html } = buildBenefitEmail({
      emitterName: nameOf.get(input.emitterTenantId) ?? 'el comercio',
      benefits: input.benefits.map(b => ({ ...b, receiverName: nameOf.get(b.receiverTenantId) ?? 'un comercio de la red' })),
      baseUrl: getBaseUrl(),
    })
    await Promise.race([
      sendEmail(input.email, subject, html),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), SEND_TIMEOUT_MS)),
    ])
  } catch (err) {
    console.warn('[network/notify] no se pudo mandar el aviso de beneficio:', err instanceof Error ? err.message : err)
  }
}
