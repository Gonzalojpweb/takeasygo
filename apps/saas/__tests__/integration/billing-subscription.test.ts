// ============================================================================
// Cobro automático — etapa 2 (integración, rama automatico)
// ============================================================================
//   · El admin autoriza: suscripción pendiente con el día (12:00 ART) y monto
//     del superadmin; cancela la anterior y la del flujo viejo.
//   · Superadmin: cambiar monto → PUT en Mercado Pago; cambiar día → cancela y
//     pide reautorizar (aviso); apagar → cancela.
//   · Webhook: autorización y cada cobro mensual quedan registrados; un cobro
//     pagado no retrocede; «billing:<id>» no toca el plan.
//   · El flujo viejo de suscripción se rechaza si el cobro automático está activo.
// ============================================================================

import { describe, it, expect, beforeEach, vi } from 'vitest'
import crypto from 'node:crypto'
import { NextRequest } from 'next/server'
import './setup'

vi.mock('@/lib/mongoose', () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/lib/email', async (orig) => ({
  ...(await orig<typeof import('@/lib/email')>()),
  sendEmail: vi.fn().mockResolvedValue(undefined),
}))
const mpFetch = vi.fn()
vi.mock('@/lib/billing/mp-api', async (orig) => ({
  ...(await orig<typeof import('@/lib/billing/mp-api')>()),
  mpBillingFetch: (...args: any[]) => mpFetch(...args),
}))
const preapprovalGet = vi.fn()
vi.mock('@/lib/mp-platform', () => ({
  getPlatformMPClient: async () => ({ client: {}, preApproval: { get: (...a: any[]) => preapprovalGet(...a) } }),
  getPlatformWebhookSecret: async () => 'whsec-billing-test',
  getPlatformAccessToken: async () => 'token-ficticio',
}))

import Tenant from '@/models/Tenant'
import User from '@/models/User'
import BillingCharge from '@/models/BillingCharge'
import SystemAnnouncement from '@/models/SystemAnnouncement'
import { auth } from '@/lib/auth'
import { buildBillingPreapprovalBody, chargeStatusFromAuthorizedPayment, startBillingAuthorization } from '@/lib/billing/subscription'
import { GET as autoGet, POST as autoPost } from '@/app/api/[tenant]/billing/auto/route'
import { PUT as billingPut } from '@/app/api/superadmin/tenants/[tenantId]/billing/route'
import { POST as subscribePost } from '@/app/api/[tenant]/billing/subscribe/route'
import { POST as webhook } from '@/app/api/webhooks/mp-subscription/route'
import { SUPERADMIN_DB_FIELDS, superAdminSession } from '../fixtures/superadmin-session'

const SLUG = 'cobro-sub'
let tenant: any

async function as(role: 'superadmin' | 'admin') {
  const u = await User.create({
    name: `U ${role}`, email: `${role}-${Math.random().toString(36).slice(2, 8)}@t.test`, password: 'x'.repeat(20),
    phone: `+54911${Math.floor(Math.random() * 1e8)}`, role,
    tenantId: role === 'superadmin' ? undefined : tenant._id, ...(role === 'superadmin' ? SUPERADMIN_DB_FIELDS : {}),
  })
  vi.mocked(auth).mockResolvedValue((role === 'superadmin'
    ? superAdminSession(String(u._id))
    : { user: { id: String(u._id), role, tenantId: String(tenant._id), assignedLocations: [] }, expires: '' }) as any)
}

const json = (url: string, method: string, body?: unknown, headers: Record<string, string> = {}) =>
  new NextRequest(url, { method, headers: { 'content-type': 'application/json', ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) })
const sp = () => ({ params: Promise.resolve({ tenant: SLUG }) })
const tp = () => ({ params: Promise.resolve({ tenantId: String(tenant._id) }) })

function signed(type: string, id: string) {
  const ts = '1700000000'
  const v1 = crypto.createHmac('sha256', 'whsec-billing-test').update(`id:${id};request-id:req-1;ts:${ts};`).digest('hex')
  return json('http://localhost/api/webhooks/mp-subscription', 'POST', { type, data: { id } }, { 'x-request-id': 'req-1', 'x-signature': `ts=${ts},v1=${v1}` })
}

beforeEach(async () => {
  vi.clearAllMocks()
  tenant = await Tenant.create({
    slug: SLUG, name: 'Pizzería Ficticia', isActive: true, status: 'active', plan: 'buy',
    billing: { chargeDay: 10, monthlyAmountCents: 6_000_000, autoCharge: true, compensation: { enabled: false, maxPercent: 30 } },
  })
  mpFetch.mockImplementation(async (method: string, path: string) => {
    if (method === 'POST' && path === '/preapproval') return { id: 'pre-nueva', status: 'pending', init_point: 'https://mp.test/checkout?pre=nueva' }
    return { ok: true }
  })
})

describe('cuerpo de la suscripción', () => {
  it('día elegido a las 12:00 ART, monto en pesos, pendiente y con referencia propia', () => {
    const body = buildBillingPreapprovalBody({
      tenantId: tenant._id, tenantName: 'Pizzería Ficticia', tenantSlug: SLUG, payerEmail: 'paga@t.test',
      chargeDay: 10, amountCents: 6_000_000, appUrl: 'https://app.test', now: new Date('2026-12-03T15:00:00Z'),
    })
    expect(body.auto_recurring).toMatchObject({ frequency: 1, frequency_type: 'months', transaction_amount: 60000, currency_id: 'ARS', start_date: '2026-12-10T15:00:00.000Z' })
    expect(body.status).toBe('pending')
    expect(body.external_reference).toBe(`billing:${tenant._id}`)
    expect(body.back_url).toBe(`https://app.test/${SLUG}/admin/billing?autorizacion=ok`)
  })
})

describe('el admin autoriza', () => {
  it('crea la autorización pendiente y cancela la anterior y la del flujo viejo', async () => {
    await Tenant.updateOne({ _id: tenant._id }, { $set: {
      'billing.mpSubscription': { preapprovalId: 'pre-vieja', status: 'authorized', chargeDay: 10, amountCents: 6_000_000 },
      subscription: { preapprovalId: 'legacy-1', status: 'authorized', plan: 'buy' },
    } })
    const { initPoint } = await startBillingAuthorization(tenant._id, ' Paga@T.test ', 'https://app.test')
    expect(initPoint).toBe('https://mp.test/checkout?pre=nueva')

    const calls = mpFetch.mock.calls.map((c) => `${c[0]} ${c[1]}`)
    expect(calls).toContain('PUT /preapproval/pre-vieja')
    expect(calls).toContain('PUT /preapproval/legacy-1')
    const post = mpFetch.mock.calls.find((c) => c[0] === 'POST')!
    expect(post[2]).toMatchObject({ payer_email: 'paga@t.test', auto_recurring: { transaction_amount: 60000 } })

    const fresh: any = await Tenant.findById(tenant._id).lean()
    expect(fresh.billing.mpSubscription).toMatchObject({ preapprovalId: 'pre-nueva', status: 'pending', payerEmail: 'paga@t.test', chargeDay: 10, amountCents: 6_000_000, needsReauth: false })
    expect(fresh.subscription.status).toBe('cancelled')
  })

  it('sin cobro automático o con mail inválido no crea nada', async () => {
    await expect(startBillingAuthorization(tenant._id, 'no-es-mail', 'https://app.test')).rejects.toThrow(/mail/)
    await Tenant.updateOne({ _id: tenant._id }, { $set: { 'billing.autoCharge': false } })
    await expect(startBillingAuthorization(tenant._id, 'paga@t.test', 'https://app.test')).rejects.toThrow(/no está configurado/)
    expect(mpFetch).not.toHaveBeenCalled()
  })

  it('ruta del admin: ve su cobro y obtiene el link; no puede mandar día ni monto', async () => {
    await as('admin')
    const g = await autoGet(json(`http://localhost/api/${SLUG}/billing/auto`, 'GET'), sp())
    expect(g.status).toBe(200)
    expect(await g.json()).toMatchObject({ enabled: true, chargeDay: 10, monthlyAmountCents: 6_000_000, authorization: { status: null } })

    const p = await autoPost(json(`http://localhost/api/${SLUG}/billing/auto`, 'POST', { payerEmail: 'paga@t.test', chargeDay: 1, monthlyAmount: 1 }), sp())
    expect(p.status).toBe(200)
    expect((await p.json()).initPoint).toBe('https://mp.test/checkout?pre=nueva')
    const post = mpFetch.mock.calls.find((c) => c[0] === 'POST')!
    expect(post[2].auto_recurring.transaction_amount).toBe(60000) // el del superadmin, no el que mandó el admin
  })

  it('el flujo viejo de suscripción se rechaza con cobro automático activo', async () => {
    await as('admin')
    const res = await subscribePost(json(`http://localhost/api/${SLUG}/billing/subscribe`, 'POST', { targetPlan: 'full' }), sp())
    expect(res.status).toBe(409)
  })
})

describe('superadmin cambia la configuración', () => {
  beforeEach(async () => {
    await Tenant.updateOne({ _id: tenant._id }, { $set: { 'billing.mpSubscription': { preapprovalId: 'pre-1', status: 'authorized', chargeDay: 10, amountCents: 6_000_000, needsReauth: false } } })
    await User.create({ name: 'Admin', email: 'admin-sub@t.test', password: 'x'.repeat(20), phone: '+5491100000002', role: 'admin', tenantId: tenant._id })
    await as('superadmin')
  })
  const put = (billing: unknown) => billingPut(json(`http://localhost/api/superadmin/tenants/${tenant._id}/billing`, 'PUT', { billing }), tp())

  it('cambiar el monto lo actualiza en Mercado Pago sin reautorizar', async () => {
    const res = await put({ chargeDay: 10, monthlyAmount: 65000, autoCharge: true })
    expect(res.status).toBe(200)
    const call = mpFetch.mock.calls.find((c) => c[0] === 'PUT' && c[1] === '/preapproval/pre-1')!
    expect(call[2]).toEqual({ auto_recurring: { transaction_amount: 65000, currency_id: 'ARS' } })
    const fresh: any = await Tenant.findById(tenant._id).lean()
    expect(fresh.billing.mpSubscription).toMatchObject({ status: 'authorized', amountCents: 6_500_000, needsReauth: false })
  })

  it('cambiar el día cancela y pide volver a autorizar (con aviso)', async () => {
    await put({ chargeDay: 15, monthlyAmount: 60000, autoCharge: true })
    expect(mpFetch.mock.calls.find((c) => c[1] === '/preapproval/pre-1')?.[2]).toEqual({ status: 'cancelled' })
    const fresh: any = await Tenant.findById(tenant._id).lean()
    expect(fresh.billing.mpSubscription).toMatchObject({ status: 'cancelled', needsReauth: true })
    expect(await SystemAnnouncement.countDocuments({ targetTenantIds: tenant._id, title: /Volvé a autorizar/ })).toBe(1)
  })

  it('apagar el cobro automático cancela la autorización', async () => {
    await put({ chargeDay: 10, monthlyAmount: 60000, autoCharge: false })
    expect(mpFetch.mock.calls.find((c) => c[1] === '/preapproval/pre-1')?.[2]).toEqual({ status: 'cancelled' })
    expect(((await Tenant.findById(tenant._id).lean()) as any).billing.mpSubscription.status).toBe('cancelled')
  })

  it('si Mercado Pago falla, se guarda igual y queda el error a la vista', async () => {
    mpFetch.mockRejectedValueOnce(new Error('Mercado Pago no respondió'))
    const res = await put({ chargeDay: 10, monthlyAmount: 70000, autoCharge: true })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.billing.monthlyAmountCents).toBe(7_000_000)
    expect(body.authorization.lastSyncError).toBe('Mercado Pago no respondió')
  })
})

describe('webhook de Mercado Pago', () => {
  beforeEach(async () => {
    await Tenant.updateOne({ _id: tenant._id }, { $set: { 'billing.mpSubscription': { preapprovalId: 'pre-1', status: 'pending', chargeDay: 10, amountCents: 6_000_000 } } })
  })

  it('autorización del cobro automático: actualiza el estado y no toca el plan', async () => {
    preapprovalGet.mockResolvedValue({ id: 'pre-1', status: 'authorized', external_reference: `billing:${tenant._id}` })
    const res = await webhook(signed('subscription_preapproval', 'pre-1'))
    expect(res.status).toBe(200)
    const fresh: any = await Tenant.findById(tenant._id).lean()
    expect(fresh.billing.mpSubscription.status).toBe('authorized')
    expect(fresh.billing.mpSubscription.authorizedAt).toBeTruthy()
    expect(fresh.plan).toBe('buy')
  })

  it('un aviso de una autorización vieja no pisa la vigente', async () => {
    preapprovalGet.mockResolvedValue({ id: 'pre-vieja', status: 'cancelled', external_reference: `billing:${tenant._id}` })
    await webhook(signed('subscription_preapproval', 'pre-vieja'))
    expect(((await Tenant.findById(tenant._id).lean()) as any).billing.mpSubscription.status).toBe('pending')
  })

  it('cobro rechazado con reintento → «reintentando» y marca desde cuándo; después aprobado → pagado', async () => {
    mpFetch.mockResolvedValueOnce({ id: 900, preapproval_id: 'pre-1', status: 'recycling', transaction_amount: 60000, debit_date: '2026-12-10T16:30:00.000-04:00', payment: { id: 111, status: 'rejected', status_detail: 'cc_rejected_insufficient_amount' } })
    expect((await webhook(signed('subscription_authorized_payment', '900'))).status).toBe(200)
    let charge: any = await BillingCharge.findOne({ tenantId: tenant._id, cycleKey: '2026-12' }).lean()
    expect(charge).toMatchObject({ status: 'recycling', lastStatusDetail: 'cc_rejected_insufficient_amount', amountCents: 6_000_000 })
    expect(charge.failedAt).toBeTruthy()
    expect(charge.dueAt.toISOString()).toBe('2026-12-10T03:00:00.000Z')

    mpFetch.mockResolvedValueOnce({ id: 900, preapproval_id: 'pre-1', status: 'processed', transaction_amount: 60000, debit_date: '2026-12-11T16:30:00.000-04:00', payment: { id: 112, status: 'approved' } })
    await webhook(signed('subscription_authorized_payment', '900'))
    charge = await BillingCharge.findOne({ tenantId: tenant._id, cycleKey: '2026-12' }).lean()
    expect(charge.status).toBe('approved')
    expect(charge.paidAt).toBeTruthy()
    expect(charge.mpPaymentIds).toEqual(['111', '112'])
  })

  it('un cobro ya pagado no retrocede con un aviso viejo', async () => {
    await BillingCharge.create({ tenantId: tenant._id, cycleKey: '2026-12', dueAt: new Date('2026-12-10T03:00:00Z'), amountCents: 6_000_000, status: 'approved', paidAt: new Date() })
    mpFetch.mockResolvedValueOnce({ id: 901, preapproval_id: 'pre-1', status: 'recycling', debit_date: '2026-12-10T16:30:00.000-04:00', payment: { id: 113, status: 'rejected' } })
    await webhook(signed('subscription_authorized_payment', '901'))
    expect(((await BillingCharge.findOne({ tenantId: tenant._id }).lean()) as any).status).toBe('approved')
  })

  it('firma inválida → 401 sin consultar a Mercado Pago', async () => {
    const req = json('http://localhost/api/webhooks/mp-subscription', 'POST', { type: 'subscription_authorized_payment', data: { id: '900' } }, { 'x-request-id': 'req-1', 'x-signature': `ts=1,v1=${'00'.repeat(32)}` })
    expect((await webhook(req)).status).toBe(401)
    expect(mpFetch).not.toHaveBeenCalled()
  })

  it('estado del cobro según Mercado Pago', () => {
    expect(chargeStatusFromAuthorizedPayment({ id: 1, preapproval_id: 'x', status: 'processed', payment: { status: 'approved' } })).toBe('approved')
    expect(chargeStatusFromAuthorizedPayment({ id: 1, preapproval_id: 'x', status: 'processed', payment: { status: 'rejected' } })).toBe('rejected')
    expect(chargeStatusFromAuthorizedPayment({ id: 1, preapproval_id: 'x', status: 'recycling', payment: { status: 'rejected' } })).toBe('recycling')
    expect(chargeStatusFromAuthorizedPayment({ id: 1, preapproval_id: 'x', status: 'scheduled', payment: null })).toBe('processing')
  })
})
