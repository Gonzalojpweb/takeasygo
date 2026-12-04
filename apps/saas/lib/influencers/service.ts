// ============================================================================
// Influencers — atribución, instalación, comisión y pago (04/12/2026)
// ============================================================================
// Reglas (decisiones del dueño):
//   · Link con ventana de 7, 15 o 30 días (por influencer). Gana el PRIMER link.
//     Si llegó con el link vencido queda «vencida» y el superadmin la reactiva.
//   · Comercio INSTALADO = aprobado por el superadmin + conectado a una cuenta
//     REAL de Mercado Pago (se verifica con MP: una cuenta de prueba no cuenta).
//   · Comisión = % del influencer (default 50) de la implementación cobrada, que
//     carga el superadmin. Se fija en pesos con su equivalente en dólares al
//     oficial del BNA de ese día (o la cotización de respaldo). Sin retención ni
//     mínimo. El pago al influencer es por fuera y se marca con comprobante.
//   · El influencer ve nombre, rubro y estado de cada comercio: nunca email,
//     teléfono ni datos fiscales.
// ============================================================================

import mongoose from 'mongoose'
import Influencer, { INFLUENCER_WINDOWS, type IInfluencer } from '@/models/Influencer'
import InfluencerClick from '@/models/InfluencerClick'
import InfluencerAttribution, { type AttributionStatus, type IInfluencerAttribution } from '@/models/InfluencerAttribution'
import { decodeRefCookie, withinWindow } from './cookie'
import { officialUsdRate, type FetchLike } from './usd-rate'

export class InfluencerError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
    this.name = 'InfluencerError'
  }
}

const digits = (s: string | null | undefined) => (s ?? '').replace(/\D/g, '').slice(-10)

function log(att: IInfluencerAttribution, by: string, action: string, detail = '') {
  att.history.push({ at: new Date(), by, action, detail: detail.slice(0, 300) })
}

// ── Influencers (superadmin) ─────────────────────────────────────────────────

export interface InfluencerInput {
  name?: unknown; email?: unknown; phone?: unknown; code?: unknown; windowDays?: unknown
  commissionPercent?: unknown; freeMonths?: unknown; welcomeMessage?: unknown; status?: unknown; notes?: unknown
}

export function slugCode(raw: string): string {
  return raw.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
}

export function sanitizeInfluencerInput(input: InfluencerInput, partial: boolean): Partial<IInfluencer> {
  const out: Record<string, unknown> = {}
  const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : undefined)
  if (input.name !== undefined || !partial) {
    const name = str(input.name, 100)
    if (!name || name.length < 2) throw new InfluencerError(400, 'Ingresá el nombre del influencer')
    out.name = name
  }
  if (input.email !== undefined || !partial) {
    const email = str(input.email, 200)?.toLowerCase()
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new InfluencerError(400, 'Email inválido')
    out.email = email
  }
  if (input.phone !== undefined) out.phone = str(input.phone, 30) ?? ''
  if (input.code !== undefined || !partial) {
    const code = slugCode(typeof input.code === 'string' && input.code.trim() ? input.code : String(out.name ?? ''))
    if (code.length < 3) throw new InfluencerError(400, 'El código del link necesita al menos 3 letras o números')
    out.code = code
  }
  if (input.windowDays !== undefined) {
    const w = Number(input.windowDays)
    if (!(INFLUENCER_WINDOWS as readonly number[]).includes(w)) throw new InfluencerError(400, 'La ventana del link es de 7, 15 o 30 días')
    out.windowDays = w
  }
  if (input.commissionPercent !== undefined) {
    const p = Number(input.commissionPercent)
    if (!Number.isFinite(p) || p < 0 || p > 100) throw new InfluencerError(400, 'El porcentaje va de 0 a 100')
    out.commissionPercent = p
  }
  if (input.freeMonths !== undefined) {
    const m = Number(input.freeMonths)
    if (!Number.isInteger(m) || m < 0 || m > 12) throw new InfluencerError(400, 'Los meses sin licencia van de 0 a 12')
    out.freeMonths = m
  }
  if (input.welcomeMessage !== undefined) out.welcomeMessage = str(input.welcomeMessage, 300) ?? ''
  if (input.notes !== undefined) out.notes = str(input.notes, 1000) ?? ''
  if (input.status !== undefined) {
    if (input.status !== 'active' && input.status !== 'paused') throw new InfluencerError(400, 'Estado inválido')
    out.status = input.status
  }
  return out as Partial<IInfluencer>
}

// ── Clics ────────────────────────────────────────────────────────────────────

/** Registra el clic. Devuelve el influencer activo, o null si el código no existe o está pausado. */
export async function recordClick(code: string, visitorId: string, firstTouchKept: boolean) {
  const inf = await Influencer.findOne({ code: code.toLowerCase(), status: 'active' }).select('_id code windowDays').lean<{ _id: mongoose.Types.ObjectId; code: string; windowDays: number }>()
  if (!inf) return null
  await InfluencerClick.create({ influencerId: inf._id, visitorId: visitorId.slice(0, 64), firstTouchKept }).catch(() => undefined)
  return inf
}

/** Influencer activo del link guardado en el navegador (para mostrarle su mensaje al comercio). */
export async function influencerFromCookie(cookieValue: string | undefined | null) {
  const ref = decodeRefCookie(cookieValue)
  if (!ref) return null
  const inf = await Influencer.findOne({ code: ref.code, status: 'active' }).select('name code windowDays freeMonths welcomeMessage').lean<{ _id: mongoose.Types.ObjectId; name: string; code: string; windowDays: number; freeMonths: number; welcomeMessage: string }>()
  if (!inf) return null
  return { ...inf, clickedAt: ref.clickedAt, inWindow: withinWindow(ref.clickedAt, inf.windowDays) }
}

// ── Atribución ───────────────────────────────────────────────────────────────

async function createAttribution(doc: Omit<Partial<IInfluencerAttribution>, 'influencerId' | 'tenantId'> & { influencerId: unknown; tenantId: unknown }, by: string, detail: string) {
  try {
    const att = new InfluencerAttribution(doc as Partial<IInfluencerAttribution>)
    log(att, by, 'atribuido', detail)
    await att.save()
    return att
  } catch (err) {
    if ((err as { code?: number }).code === 11000) return null // el comercio ya tiene influencer (gana el primero)
    throw err
  }
}

/**
 * Alta propia del comercio (/empezar): atribuye por el link guardado en el
 * navegador o, si no hay, por un lead previo con el mismo email que llegó por
 * un link. Nunca tira: un problema acá no frena el alta.
 */
export async function attributeFromSignup(input: { tenantId: unknown; email: string; phone?: string; cookieValue?: string | null; now?: Date }): Promise<IInfluencerAttribution | null> {
  try {
    const now = input.now ?? new Date()
    let source: 'link' | 'lead' = 'link'
    let code: string | null = null
    let clickedAt: Date | null = null
    const ref = decodeRefCookie(input.cookieValue)
    if (ref) {
      code = ref.code
      clickedAt = ref.clickedAt
    } else {
      const { default: Lead } = await import('@/models/Lead')
      const { hashEmail } = await import('@/lib/crypto')
      const lead = await Lead.findOne({ emailHash: hashEmail(input.email.toLowerCase().trim()), influencerCode: { $ne: null } }).sort({ createdAt: 1 }).select('influencerCode influencerClickedAt').lean<{ influencerCode?: string | null; influencerClickedAt?: Date | null }>()
      if (lead?.influencerCode && lead.influencerClickedAt) {
        source = 'lead'
        code = lead.influencerCode
        clickedAt = new Date(lead.influencerClickedAt)
      }
    }
    if (!code || !clickedAt) return null
    const inf = await Influencer.findOne({ code }).lean<IInfluencer & { _id: mongoose.Types.ObjectId }>()
    if (!inf) return null

    let status: AttributionStatus = withinWindow(clickedAt, inf.windowDays, now) ? 'registered' : 'expired'
    let rejectReason = ''
    // Autorreferido: el comercio se registra con el email o el teléfono del influencer.
    if (input.email.toLowerCase() === inf.email || (input.phone && digits(input.phone).length >= 8 && digits(input.phone) === digits(inf.phone))) {
      status = 'rejected'
      rejectReason = 'Autorreferido: el comercio usa el email o el teléfono del influencer'
    }
    if (inf.status !== 'active' && status === 'registered') {
      status = 'rejected'
      rejectReason = 'El influencer estaba pausado'
    }
    return await createAttribution({
      influencerId: inf._id, tenantId: input.tenantId, source, status, clickedAt, windowDays: inf.windowDays,
      registeredAt: now, rejectReason,
    }, 'Sistema', status === 'expired' ? `Llegó con el link vencido (${inf.windowDays} días)` : `Alta por ${source === 'lead' ? 'formulario de precios' : 'link'}`)
  } catch (err) {
    console.warn('[influencers] no se pudo atribuir el alta:', err instanceof Error ? err.message : err)
    return null
  }
}

/** Asignación manual del superadmin (alta rápida o comercio que llegó por WhatsApp). */
export async function attributeManual(input: { tenantId: string; influencerId: string; reason: unknown; actorName: string }) {
  if (!mongoose.isValidObjectId(input.tenantId) || !mongoose.isValidObjectId(input.influencerId)) throw new InfluencerError(400, 'Datos inválidos')
  const reason = typeof input.reason === 'string' ? input.reason.trim().slice(0, 300) : ''
  if (reason.length < 3) throw new InfluencerError(400, 'Indicá el motivo de la asignación')
  const inf = await Influencer.findById(input.influencerId).select('_id windowDays').lean<{ _id: mongoose.Types.ObjectId; windowDays: number }>()
  if (!inf) throw new InfluencerError(404, 'Influencer no encontrado')
  const { default: Tenant } = await import('@/models/Tenant')
  if (!(await Tenant.exists({ _id: input.tenantId }))) throw new InfluencerError(404, 'Comercio no encontrado')
  const att = await createAttribution({
    influencerId: inf._id, tenantId: input.tenantId, source: 'manual', status: 'registered', windowDays: inf.windowDays,
    manual: { by: input.actorName, reason },
  }, input.actorName, `Asignado a mano: ${reason}`)
  if (!att) throw new InfluencerError(409, 'Ese comercio ya tiene un influencer asignado (gana el primero)')
  await refreshInstallStatus(input.tenantId).catch(() => undefined)
  return att
}

// ── Instalación: aprobado + cuenta REAL de Mercado Pago ─────────────────────

/** Verifica con Mercado Pago que la cuenta conectada del comercio sea real (no de prueba). */
export async function verifyRealMpAccount(tenant: unknown, fetchImpl: FetchLike = fetch): Promise<{ connected: boolean; real: boolean; userId: string | null; detail: string }> {
  const { getActiveMpAccount, isOAuthValid } = await import('@/lib/mercadopago')
  const { decrypt } = await import('@/lib/crypto')
  const account = getActiveMpAccount(tenant)
  if (!account) return { connected: false, real: false, userId: null, detail: 'Sin Mercado Pago conectado' }
  const encrypted = isOAuthValid(account) && account.oauthAccessToken ? account.oauthAccessToken : account.accessToken
  if (!encrypted) return { connected: false, real: false, userId: null, detail: 'Sin Mercado Pago conectado' }
  let token: string
  try { token = decrypt(encrypted) } catch { return { connected: false, real: false, userId: null, detail: 'No se pudo leer la credencial de Mercado Pago' } }
  if (token.startsWith('TEST-')) return { connected: true, real: false, userId: null, detail: 'Credencial de prueba de Mercado Pago' }
  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 10_000)
    const res = await fetchImpl('https://api.mercadopago.com/users/me', { headers: { Authorization: `Bearer ${token}` }, signal: controller.signal })
    clearTimeout(timer)
    if (!res.ok) return { connected: false, real: false, userId: null, detail: `Mercado Pago rechazó la credencial (${res.status})` }
    const me = await res.json() as { id?: number | string; tags?: string[] }
    const test = (me.tags ?? []).includes('test_user')
    return { connected: true, real: !test, userId: me.id !== undefined ? String(me.id) : null, detail: test ? 'Cuenta de prueba de Mercado Pago' : 'Cuenta real de Mercado Pago' }
  } catch {
    return { connected: false, real: false, userId: null, detail: 'Mercado Pago no respondió' }
  }
}

/** Recalcula el estado del comercio (aprobado / instalado). Idempotente. */
export async function refreshInstallStatus(tenantId: string, opts: { fetchImpl?: FetchLike; by?: string } = {}): Promise<IInfluencerAttribution | null> {
  if (!mongoose.isValidObjectId(tenantId)) return null
  const att = await InfluencerAttribution.findOne({ tenantId })
  if (!att || att.status === 'expired' || att.status === 'rejected' || att.status === 'installed') return att
  const { default: Tenant } = await import('@/models/Tenant')
  const tenant = await Tenant.findById(tenantId).select('onboarding.status provisioning mpAccounts mercadopago mpOAuth mpMode featureFlags flags').lean<any>()
  if (!tenant) return att
  const by = opts.by ?? 'Sistema'
  // Aprobado: revisión del superadmin, o creado por el superadmin (alta rápida).
  const approved = tenant.onboarding?.status === 'approved' || Boolean(tenant.provisioning?.by)
  if (approved && att.status === 'registered') {
    att.status = 'approved'
    att.approvedAt = new Date()
    log(att, by, 'aprobado')
  }
  const mp = await verifyRealMpAccount(tenant, opts.fetchImpl)
  att.mp = { userId: mp.userId, real: mp.connected ? mp.real : null, checkedAt: new Date(), detail: mp.detail }
  if (att.status === 'approved' && mp.connected && mp.real) {
    att.status = 'installed'
    att.installedAt = new Date()
    log(att, by, 'instalado', mp.detail)
  }
  await att.save()
  return att
}

/** Igual, pero nunca tira (ganchos de aprobación y conexión de Mercado Pago). */
export async function refreshInstallStatusSafe(tenantId: string): Promise<void> {
  try { await refreshInstallStatus(tenantId) } catch (err) {
    console.warn('[influencers] no se pudo actualizar la instalación:', err instanceof Error ? err.message : err)
  }
}

// ── Acciones del superadmin sobre una atribución ─────────────────────────────

async function loadAttribution(id: string) {
  if (!mongoose.isValidObjectId(id)) throw new InfluencerError(400, 'Atribución inválida')
  const att = await InfluencerAttribution.findById(id)
  if (!att) throw new InfluencerError(404, 'Atribución no encontrada')
  return att
}

export async function reactivateAttribution(id: string, actorName: string) {
  const att = await loadAttribution(id)
  if (att.status !== 'expired') throw new InfluencerError(409, 'Solo se reactiva una atribución vencida')
  att.status = 'registered'
  log(att, actorName, 'reactivada', 'El superadmin reactivó el link vencido')
  await att.save()
  return refreshInstallStatus(String(att.tenantId), { by: actorName })
}

export async function rejectAttribution(id: string, reason: unknown, actorName: string) {
  const att = await loadAttribution(id)
  const why = typeof reason === 'string' ? reason.trim().slice(0, 300) : ''
  if (why.length < 3) throw new InfluencerError(400, 'Indicá el motivo')
  if (att.payout?.status === 'paid') throw new InfluencerError(409, 'La comisión ya se pagó: no se puede rechazar')
  att.status = 'rejected'
  att.rejectReason = why
  log(att, actorName, 'rechazada', why)
  await att.save()
  return att
}

export async function recordImplementation(id: string, input: { amountCents: unknown; actorName: string; fetchImpl?: FetchLike }) {
  const att = await loadAttribution(id)
  if (att.status !== 'installed') throw new InfluencerError(409, 'La comisión se genera cuando el comercio está instalado (aprobado y con Mercado Pago real conectado)')
  if (att.payout?.status === 'paid') throw new InfluencerError(409, 'La comisión ya se pagó')
  const amount = typeof input.amountCents === 'number' && Number.isInteger(input.amountCents) ? input.amountCents : NaN
  if (!(amount >= 0) || amount > 100_000_000) throw new InfluencerError(400, 'Ingresá el monto de la implementación cobrada')

  const [inf, { default: PlatformConfig }, { default: Tenant }] = await Promise.all([
    Influencer.findById(att.influencerId).select('commissionPercent').lean<{ commissionPercent: number }>(),
    import('@/models/PlatformConfig'),
    import('@/models/Tenant'),
  ])
  const cfg = await PlatformConfig.findById('platform').select('influencers').lean<{ influencers?: { fallbackUsdRate?: number; eligiblePlans?: string[] } }>()
  const tenant = await Tenant.findById(att.tenantId).select('plan').lean<{ plan?: string }>()
  const eligible = cfg?.influencers?.eligiblePlans ?? []
  const planOk = eligible.length === 0 || eligible.includes(tenant?.plan ?? '')
  const percent = planOk ? (inf?.commissionPercent ?? 50) : 0
  const amountCents = Math.round(amount * percent / 100)
  const { rate, source } = await officialUsdRate(cfg?.influencers?.fallbackUsdRate ?? 1600, input.fetchImpl)
  const now = new Date()
  att.implementation = { amountCents: amount, paidAt: now, recordedBy: input.actorName }
  att.commission = { percent, amountCents, usdRate: rate, rateSource: source, rateDate: now, usdCents: Math.round(amountCents / rate) }
  att.payout = { status: 'pending', paidAt: null, method: '', reference: '', paidBy: '' }
  log(att, input.actorName, 'implementación cargada', `$${(amount / 100).toLocaleString('es-AR')} · comisión ${percent}% = $${(amountCents / 100).toLocaleString('es-AR')}${planOk ? '' : ' (el plan no genera comisión)'} · dólar ${source === 'bna_oficial' ? 'oficial BNA' : 'de respaldo'} $${rate}`)
  await att.save()
  return att
}

export async function markPaid(id: string, input: { method: unknown; reference?: unknown; actorName: string }) {
  const att = await loadAttribution(id)
  if (!att.commission || !att.payout) throw new InfluencerError(409, 'Primero cargá la implementación cobrada')
  if (att.payout.status === 'paid') throw new InfluencerError(409, 'Ya está pagada')
  const method = typeof input.method === 'string' ? input.method.trim().slice(0, 60) : ''
  if (!method) throw new InfluencerError(400, 'Indicá cómo se pagó (por ejemplo, transferencia)')
  att.payout = { status: 'paid', paidAt: new Date(), method, reference: typeof input.reference === 'string' ? input.reference.trim().slice(0, 200) : '', paidBy: input.actorName }
  log(att, input.actorName, 'pagada', `${method}${att.payout.reference ? ` · ${att.payout.reference}` : ''}`)
  await att.save()
  return att
}

// ── Lectura: panel del influencer y del superadmin ───────────────────────────

export const STATUS_LABEL: Record<AttributionStatus, string> = {
  registered: 'Registrado: falta la aprobación',
  approved: 'Aprobado: falta conectar Mercado Pago',
  installed: 'Instalado',
  expired: 'Llegó con el link vencido',
  rejected: 'No cuenta',
}

export interface InfluencerStats {
  clicks: number
  visitors: number
  registered: number
  approved: number
  installed: number
  toCollectCents: number
  collectedCents: number
}

export async function statsFor(influencerIds: mongoose.Types.ObjectId[]): Promise<Map<string, InfluencerStats>> {
  const [clicks, atts] = await Promise.all([
    InfluencerClick.aggregate([
      { $match: { influencerId: { $in: influencerIds } } },
      { $group: { _id: '$influencerId', clicks: { $sum: 1 }, visitors: { $addToSet: '$visitorId' } } },
    ]),
    InfluencerAttribution.find({ influencerId: { $in: influencerIds } }).select('influencerId status commission payout').lean<any[]>(),
  ])
  const out = new Map<string, InfluencerStats>()
  const get = (id: string) => {
    if (!out.has(id)) out.set(id, { clicks: 0, visitors: 0, registered: 0, approved: 0, installed: 0, toCollectCents: 0, collectedCents: 0 })
    return out.get(id)!
  }
  for (const id of influencerIds) get(String(id))
  for (const c of clicks) Object.assign(get(String(c._id)), { clicks: c.clicks, visitors: c.visitors.length })
  for (const a of atts) {
    const s = get(String(a.influencerId))
    if (a.status === 'rejected' || a.status === 'expired') continue
    s.registered++
    if (a.status === 'approved' || a.status === 'installed') s.approved++
    if (a.status === 'installed') s.installed++
    if (a.commission && a.payout?.status === 'pending') s.toCollectCents += a.commission.amountCents
    if (a.commission && a.payout?.status === 'paid') s.collectedCents += a.commission.amountCents
  }
  return out
}

/** Comercios del influencer, sin datos personales (lo que ve en su panel). */
export async function influencerRows(influencerId: mongoose.Types.ObjectId, opts: { forSuperadmin?: boolean } = {}) {
  const atts = await InfluencerAttribution.find({ influencerId }).sort({ registeredAt: -1 }).limit(500).lean<any[]>()
  const { default: Tenant } = await import('@/models/Tenant')
  const tenants = await Tenant.find({ _id: { $in: atts.map(a => a.tenantId) } }).select('name slug vertical plan').lean<any[]>()
  const byId = new Map(tenants.map(t => [String(t._id), t]))
  return atts.map(a => {
    const t = byId.get(String(a.tenantId))
    return {
      id: String(a._id),
      business: t?.name ?? 'Comercio',
      vertical: t?.vertical ?? null,
      registeredAt: a.registeredAt,
      status: a.status as AttributionStatus,
      statusLabel: STATUS_LABEL[a.status as AttributionStatus],
      reason: a.status === 'rejected' ? a.rejectReason : a.status === 'approved' && a.mp?.real === false && a.mp?.detail ? a.mp.detail : '',
      source: a.source,
      assignedByTakeasygo: a.source === 'manual',
      commission: a.commission ? { amountCents: a.commission.amountCents, percent: a.commission.percent, usdCents: a.commission.usdCents, usdRate: a.commission.usdRate, rateSource: a.commission.rateSource, rateDate: a.commission.rateDate } : null,
      payout: a.payout ? { status: a.payout.status, paidAt: a.payout.paidAt, method: a.payout.method, reference: a.payout.reference } : null,
      ...(opts.forSuperadmin ? {
        tenantId: String(a.tenantId), slug: t?.slug ?? '', plan: t?.plan ?? '',
        mp: a.mp, implementation: a.implementation, manual: a.manual, clickedAt: a.clickedAt, windowDays: a.windowDays,
        history: (a.history ?? []).slice(-20),
      } : {}),
    }
  })
}
