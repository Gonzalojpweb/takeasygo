// ============================================================================
// influencers.test.ts — link, atribución, instalación real, comisión y pago
// ============================================================================
import { describe, it, expect, beforeEach, vi } from 'vitest'
import mongoose from 'mongoose'
import './setup'

vi.mock('@/lib/mongoose', () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }))
process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64')
process.env.AUTH_SECRET = 'test-secret-influencers'

import Tenant from '@/models/Tenant'
import Lead from '@/models/Lead'
import Influencer from '@/models/Influencer'
import InfluencerAttribution from '@/models/InfluencerAttribution'
import PlatformConfig from '@/models/PlatformConfig'
import { encrypt, hashEmail } from '@/lib/crypto'
import { decodeRefCookie, encodeRefCookie, withinWindow } from '@/lib/influencers/cookie'
import {
  attributeFromSignup, attributeManual, refreshInstallStatus, recordImplementation, markPaid, reactivateAttribution,
  rejectAttribution, statsFor, influencerRows, recordClick, InfluencerError,
} from '@/lib/influencers/service'
import type { FetchLike } from '@/lib/influencers/usd-rate'

let juan: any
const DAY = 86_400_000

const mpMe = (tags: string[], status = 200): FetchLike => async () => new Response(JSON.stringify({ id: 999, tags }), { status })
const usd = (venta: number | null): FetchLike => async () => venta === null ? new Response('{}', { status: 500 }) : new Response(JSON.stringify({ venta }), { status: 200 })

async function tenant(slug: string, extra: Record<string, unknown> = {}) {
  return Tenant.create({ slug, name: slug, isActive: true, status: 'active', plan: 'full', ...extra })
}
const realMp = { mpAccounts: [{ label: 'Principal', isActive: true, accessToken: encrypt('APP_USR-real-token'), publicKey: 'pk', webhookSecret: 'ws' }] }

beforeEach(async () => {
  juan = await Influencer.create({ name: 'Juan Pérez', email: 'juan@inf.test', phone: '+54 11 5555-0000', code: 'juanperez', windowDays: 15, commissionPercent: 50 })
  await PlatformConfig.create({ _id: 'platform', influencers: { fallbackUsdRate: 1600, eligiblePlans: [] } })
})

describe('cookie del link', () => {
  it('firmada: no se puede inventar ni cambiar la fecha', () => {
    const v = encodeRefCookie('juanperez', new Date('2026-12-01T12:00:00Z'))
    expect(decodeRefCookie(v)).toMatchObject({ code: 'juanperez' })
    const [code, ts, sig] = v.split('.')
    expect(decodeRefCookie(`${code}.${Number(ts) + 1000}.${sig}`)).toBeNull()
    expect(decodeRefCookie(`otro.${ts}.${sig}`)).toBeNull()
    expect(decodeRefCookie('cualquier-cosa')).toBeNull()
    expect(withinWindow(new Date(Date.now() - 14 * DAY), 15)).toBe(true)
    expect(withinWindow(new Date(Date.now() - 16 * DAY), 15)).toBe(false)
  })
})

describe('atribución', () => {
  it('link vigente → registrado; vencido → vencida y se reactiva; gana el primero', async () => {
    const t1 = await tenant('pizza-uno')
    const a1 = await attributeFromSignup({ tenantId: t1._id, email: 'dueno@uno.test', cookieValue: encodeRefCookie('juanperez', new Date(Date.now() - 3 * DAY)) })
    expect(a1).toMatchObject({ status: 'registered', source: 'link', windowDays: 15 })

    const t2 = await tenant('pizza-dos')
    const a2 = await attributeFromSignup({ tenantId: t2._id, email: 'dueno@dos.test', cookieValue: encodeRefCookie('juanperez', new Date(Date.now() - 20 * DAY)) })
    expect(a2?.status).toBe('expired')
    await reactivateAttribution(String(a2!._id), 'SA')
    expect((await InfluencerAttribution.findById(a2!._id).lean() as any).status).toBe('registered')

    // Otro influencer no puede quedarse con un comercio ya atribuido.
    const ana = await Influencer.create({ name: 'Ana', email: 'ana@inf.test', code: 'ana-food' })
    await expect(attributeManual({ tenantId: String(t1._id), influencerId: String(ana._id), reason: 'me lo pasó', actorName: 'SA' })).rejects.toMatchObject({ status: 409 })
  })

  it('autorreferido no cuenta; sin link no se atribuye; por lead del formulario sí', async () => {
    const self = await tenant('propio')
    const a = await attributeFromSignup({ tenantId: self._id, email: 'JUAN@inf.test', cookieValue: encodeRefCookie('juanperez', new Date()) })
    expect(a).toMatchObject({ status: 'rejected' })
    expect(a!.rejectReason).toContain('Autorreferido')

    const none = await tenant('sin-link')
    expect(await attributeFromSignup({ tenantId: none._id, email: 'x@y.test', cookieValue: null })).toBeNull()

    await Lead.create({ name: 'enc', business: 'Helados', email: 'enc', phone: 'enc', plan: 'p', planId: 'p', emailHash: hashEmail('lead@helados.test'), influencerCode: 'juanperez', influencerClickedAt: new Date(Date.now() - DAY) })
    const viaLead = await tenant('helados')
    expect(await attributeFromSignup({ tenantId: viaLead._id, email: 'Lead@Helados.test', cookieValue: null })).toMatchObject({ source: 'lead', status: 'registered' })
  })

  it('asignación manual exige motivo y queda registrada', async () => {
    const t = await tenant('manual-uno')
    await expect(attributeManual({ tenantId: String(t._id), influencerId: String(juan._id), reason: '', actorName: 'SA' })).rejects.toBeInstanceOf(InfluencerError)
    const att = await attributeManual({ tenantId: String(t._id), influencerId: String(juan._id), reason: 'Pasó el contacto por WhatsApp', actorName: 'Gonzalo' })
    expect(att).toMatchObject({ source: 'manual', manual: { by: 'Gonzalo', reason: 'Pasó el contacto por WhatsApp' } })
  })
})

describe('instalación: aprobado + Mercado Pago REAL', () => {
  it('sin aprobar no avanza; aprobado con cuenta de prueba queda en «falta Mercado Pago»; con cuenta real → instalado', async () => {
    const t = await tenant('inst-uno', { onboarding: { status: 'pending_review' }, ...realMp })
    await attributeFromSignup({ tenantId: t._id, email: 'a@b.test', cookieValue: encodeRefCookie('juanperez', new Date()) })
    expect((await refreshInstallStatus(String(t._id), { fetchImpl: mpMe(['normal']) }))?.status).toBe('registered')

    await Tenant.updateOne({ _id: t._id }, { $set: { 'onboarding.status': 'approved' } })
    const test = await refreshInstallStatus(String(t._id), { fetchImpl: mpMe(['test_user', 'normal']) })
    expect(test).toMatchObject({ status: 'approved', mp: { real: false } })

    const real = await refreshInstallStatus(String(t._id), { fetchImpl: mpMe(['normal']) })
    expect(real).toMatchObject({ status: 'installed', mp: { real: true } })
    expect(real!.installedAt).toBeTruthy()
  })

  it('alta rápida del superadmin cuenta como aprobado; sin Mercado Pago no se instala', async () => {
    const t = await tenant('rapida', { provisioning: { by: 'SA', at: new Date() } })
    const att = await attributeManual({ tenantId: String(t._id), influencerId: String(juan._id), reason: 'Alta rápida', actorName: 'SA' })
    const after = await InfluencerAttribution.findById(att._id).lean() as any
    expect(after.status).toBe('approved')
    expect(after.mp.detail).toBe('Sin Mercado Pago conectado')
  })
})

describe('comisión y pago', () => {
  async function installed(slug: string, plan = 'full') {
    const t = await tenant(slug, { plan, onboarding: { status: 'approved' }, ...realMp })
    await attributeFromSignup({ tenantId: t._id, email: `${slug}@c.test`, cookieValue: encodeRefCookie('juanperez', new Date()) })
    return refreshInstallStatus(String(t._id), { fetchImpl: mpMe(['normal']) })
  }

  it('50% de la implementación, con dólar oficial del día; se paga y queda en el panel', async () => {
    const att = await installed('com-uno')
    const r = await recordImplementation(String(att!._id), { amountCents: 6_000_000, actorName: 'SA', fetchImpl: usd(1450) })
    expect(r.commission).toMatchObject({ percent: 50, amountCents: 3_000_000, usdRate: 1450, rateSource: 'bna_oficial', usdCents: 2069 })
    await expect(markPaid(String(att!._id), { method: '', actorName: 'SA' })).rejects.toBeInstanceOf(InfluencerError)
    await markPaid(String(att!._id), { method: 'Transferencia', reference: 'op 123', actorName: 'SA' })
    await expect(rejectAttribution(String(att!._id), 'error', 'SA')).rejects.toMatchObject({ status: 409 })

    const s = (await statsFor([juan._id])).get(String(juan._id))!
    expect(s).toMatchObject({ registered: 1, installed: 1, toCollectCents: 0, collectedCents: 3_000_000 })
    const [row] = await influencerRows(juan._id)
    expect(row).toMatchObject({ business: 'com-uno', status: 'installed', payout: { status: 'paid', method: 'Transferencia' } })
    // Privacidad: el panel del influencer no lleva datos del comercio fuera de nombre/rubro/estado.
    expect(row).not.toHaveProperty('slug')
    expect(row).not.toHaveProperty('mp')
    expect(JSON.stringify(row)).not.toContain('@c.test')
  })

  it('sin dólar oficial usa el de respaldo; plan no elegido no genera comisión; sin instalar no se carga', async () => {
    const att = await installed('com-dos')
    const r = await recordImplementation(String(att!._id), { amountCents: 3_500_000, actorName: 'SA', fetchImpl: usd(null) })
    expect(r.commission).toMatchObject({ amountCents: 1_750_000, usdRate: 1600, rateSource: 'respaldo' })

    await PlatformConfig.updateOne({ _id: 'platform' }, { $set: { 'influencers.eligiblePlans': ['high'] } })
    const att3 = await installed('com-tres', 'full')
    const r3 = await recordImplementation(String(att3!._id), { amountCents: 6_000_000, actorName: 'SA', fetchImpl: usd(1450) })
    expect(r3.commission).toMatchObject({ percent: 0, amountCents: 0 })

    const pending = await tenant('com-cuatro', { onboarding: { status: 'pending_review' } })
    const a4 = await attributeFromSignup({ tenantId: pending._id, email: 'p@c.test', cookieValue: encodeRefCookie('juanperez', new Date()) })
    await expect(recordImplementation(String(a4!._id), { amountCents: 6_000_000, actorName: 'SA', fetchImpl: usd(1450) })).rejects.toMatchObject({ status: 409 })
  })
})

describe('clics', () => {
  it('cuenta clics y visitantes únicos; código pausado no cuenta', async () => {
    await recordClick('juanperez', 'visitante-aaaaaaaaaaaa', false)
    await recordClick('juanperez', 'visitante-aaaaaaaaaaaa', false)
    await recordClick('juanperez', 'visitante-bbbbbbbbbbbb', false)
    const s = (await statsFor([juan._id])).get(String(juan._id))!
    expect(s).toMatchObject({ clicks: 3, visitors: 2 })
    await Influencer.updateOne({ _id: juan._id }, { $set: { status: 'paused' } })
    expect(await recordClick('juanperez', 'visitante-cccccccccccc', false)).toBeNull()
    expect(mongoose.isValidObjectId(String(juan._id))).toBe(true)
  })
})
