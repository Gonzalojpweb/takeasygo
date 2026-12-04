// ============================================================================
// Cobro automático — etapa 3: pausa por falta de pago (integración)
// ============================================================================
//   · Gracia de 48 h desde el rechazo (o fin del día de cobro + 48 h sin cobro).
//   · Pausa: sin pedidos ni reservas nuevas (mensaje neutro), aviso al admin.
//   · POS: sigue hasta que no queden cajas ni mesas abiertas; ahí se bloquea
//     (423 billing_hold) y se avisa por mail.
//   · «Pagar ahora»: link de Mercado Pago por el cobro impago; al aprobarse se
//     reactiva todo; si la suscripción seguía reintentando, se cancela.
//   · Cobro de la suscripción aprobado → se reactiva.
//   · Superadmin: marcar cobrado / prórroga.
// ============================================================================

import { describe, it, expect, beforeEach, vi } from 'vitest'
import crypto from 'node:crypto'
import mongoose from 'mongoose'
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
vi.mock('@/lib/mp-platform', () => ({
  getPlatformMPClient: async () => ({ client: {}, preApproval: { get: vi.fn() } }),
  getPlatformWebhookSecret: async () => 'whsec-hold-test',
  getPlatformAccessToken: async () => 'token-ficticio',
}))

import Tenant from '@/models/Tenant'
import User from '@/models/User'
import Order from '@/models/Order'
import CashRegister from '@/models/CashRegister'
import BillingCharge from '@/models/BillingCharge'
import SystemAnnouncement from '@/models/SystemAnnouncement'
import { auth } from '@/lib/auth'
import { sendEmail } from '@/lib/email'
import { graceExpired, runBillingEnforcement, tryBlockPos } from '@/lib/billing/hold'
import { applyBillingAuthorizedPayment } from '@/lib/billing/subscription'
import { resolvePosContext } from '@/lib/pos-online/tenantContext'
import { POST as ordersPost } from '@/app/api/[tenant]/orders/route'
import { POST as payPost } from '@/app/api/[tenant]/billing/pay/route'
import { GET as autoGet } from '@/app/api/[tenant]/billing/auto/route'
import { POST as payWebhook } from '@/app/api/webhooks/mp-billing-payment/route'
import { POST as holdPost } from '@/app/api/superadmin/tenants/[tenantId]/billing/hold/route'
import { SUPERADMIN_DB_FIELDS, superAdminSession } from '../fixtures/superadmin-session'

const SLUG = 'cobro-hold'
const H = 60 * 60 * 1000
let tenant: any
let adminId: string

const json = (url: string, method: string, body?: unknown, headers: Record<string, string> = {}) =>
  new NextRequest(url, { method, headers: { 'content-type': 'application/json', ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) })
const sp = () => ({ params: Promise.resolve({ tenant: SLUG }) })

async function asAdmin() {
  vi.mocked(auth).mockResolvedValue({ user: { id: adminId, role: 'admin', tenantId: String(tenant._id), assignedLocations: [] }, expires: '' } as any)
}
async function asSuperadmin() {
  const u = await User.create({ name: 'SA', email: `sa-${Date.now()}@t.test`, password: 'x'.repeat(20), phone: `+54911${Math.floor(Math.random() * 1e8)}`, tenantId: null, ...SUPERADMIN_DB_FIELDS })
  vi.mocked(auth).mockResolvedValue(superAdminSession(String(u._id)) as any)
}
function signedPayment(id: string) {
  const ts = '1700000000'
  const v1 = crypto.createHmac('sha256', 'whsec-hold-test').update(`id:${id};request-id:req-1;ts:${ts};`).digest('hex')
  return json('http://localhost/api/webhooks/mp-billing-payment', 'POST', { type: 'payment', data: { id } }, { 'x-request-id': 'req-1', 'x-signature': `ts=${ts},v1=${v1}` })
}
async function rejectedCharge(failedHoursAgo: number, now: Date) {
  return BillingCharge.create({
    tenantId: tenant._id, cycleKey: '2026-12', dueAt: new Date('2026-12-10T03:00:00Z'), amountCents: 6_000_000,
    status: 'recycling', failedAt: new Date(now.getTime() - failedHoursAgo * H),
  })
}

beforeEach(async () => {
  vi.clearAllMocks()
  tenant = await Tenant.create({
    slug: SLUG, name: 'Bodegón Ficticio', isActive: true, status: 'active', plan: 'buy',
    features: { posEnabled: true },
    billing: { chargeDay: 10, monthlyAmountCents: 6_000_000, autoCharge: true, compensation: { enabled: false, maxPercent: 30 },
      mpSubscription: { preapprovalId: 'pre-1', status: 'authorized', chargeDay: 10, amountCents: 6_000_000 } },
  })
  const admin = await User.create({ name: 'Admin', email: 'admin-hold@t.test', password: 'x'.repeat(20), phone: '+5491100000003', role: 'admin', tenantId: tenant._id })
  adminId = String(admin._id)
  mpFetch.mockImplementation(async (method: string, path: string) => {
    if (method === 'POST' && path === '/checkout/preferences') return { id: 'pref-1', init_point: 'https://mp.test/pagar' }
    return { ok: true }
  })
})

describe('gracia de 48 h', () => {
  const now = new Date('2026-12-13T12:00:00Z')
  it('desde el rechazo', () => {
    expect(graceExpired({ status: 'recycling', dueAt: new Date('2026-12-10T03:00:00Z'), failedAt: new Date(now.getTime() - 47 * H) }, now)).toBe(false)
    expect(graceExpired({ status: 'rejected', dueAt: new Date('2026-12-10T03:00:00Z'), failedAt: new Date(now.getTime() - 48 * H) }, now)).toBe(true)
  })
  it('sin cobro: fin del día de cobro + 48 h', () => {
    const due = new Date('2026-12-10T03:00:00Z')
    expect(graceExpired({ status: 'scheduled', dueAt: due }, new Date(due.getTime() + 72 * H - 1))).toBe(false)
    expect(graceExpired({ status: 'scheduled', dueAt: due }, new Date(due.getTime() + 72 * H))).toBe(true)
  })
  it('cobros pagados o anulados nunca', () => {
    expect(graceExpired({ status: 'approved', dueAt: new Date(0), failedAt: new Date(0) }, now)).toBe(false)
    expect(graceExpired({ status: 'cancelled', dueAt: new Date(0) }, now)).toBe(false)
  })
})

describe('pausa', () => {
  const now = new Date('2026-12-13T12:00:00Z')

  it('dentro de las 48 h no pausa; pasadas, pausa, avisa y cierra pedidos', async () => {
    const charge = await rejectedCharge(47, now)
    expect((await runBillingEnforcement(now)).held).toBe(0)

    await BillingCharge.updateOne({ _id: charge._id }, { $set: { failedAt: new Date(now.getTime() - 49 * H) } })
    const r = await runBillingEnforcement(now)
    expect(r.held).toBe(1)

    const fresh: any = await Tenant.findById(tenant._id).lean()
    expect(fresh.billing.hold).toMatchObject({ active: true, chargeId: String(charge._id) })
    expect(((await BillingCharge.findById(charge._id).lean()) as any).status).toBe('failed')
    expect(await SystemAnnouncement.countDocuments({ targetTenantIds: tenant._id, title: /pausada por falta de pago/ })).toBe(1)
    expect(vi.mocked(sendEmail).mock.calls.some((c) => c[0] === 'admin-hold@t.test' && /pausada/.test(String(c[1])))).toBe(true)

    const res = await ordersPost(json(`http://localhost/api/${SLUG}/orders`, 'POST', { items: [] }), sp())
    expect(res.status).toBe(423)
    expect(await res.json()).toMatchObject({ code: 'STORE_UNAVAILABLE', error: 'Este local no está tomando pedidos en este momento.' })

    // Idempotente: otra corrida no repite avisos.
    expect((await runBillingEnforcement(now)).held).toBe(0)
  })

  it('con prórroga del superadmin no pausa', async () => {
    await rejectedCharge(60, now)
    await Tenant.updateOne({ _id: tenant._id }, { $set: { 'billing.hold.extendedUntil': new Date(now.getTime() + 10 * H) } })
    expect((await runBillingEnforcement(now)).held).toBe(0)
  })
})

describe('POS: se bloquea recién sin cajas ni mesas abiertas', () => {
  const now = new Date('2026-12-13T12:00:00Z')

  it('con caja abierta sigue; al cerrarla (y sin mesas abiertas) se bloquea y avisa', async () => {
    // Caja abierta (insert directo: solo importan tenantId y status).
    const register = await CashRegister.collection.insertOne({ tenantId: tenant._id, locationId: new mongoose.Types.ObjectId(), posId: 'caja-1', status: 'open' })
    await rejectedCharge(49, now)
    await runBillingEnforcement(now)
    let fresh: any = await Tenant.findById(tenant._id).lean()
    expect(fresh.billing.hold).toMatchObject({ active: true, posBlockPending: true, posBlockedAt: null })
    // Mientras la caja está abierta, el POS sigue (resolvePosContext no bloquea).
    await asAdmin()
    // (el comercio de prueba no tiene sedes: el error que salga no tiene que ser el de la pausa)
    const openErr = await resolvePosContext(json(`http://localhost/api/${SLUG}/pos/me`, 'GET'), SLUG).catch((e) => e)
    expect(openErr?.code).not.toBe('billing_hold')
    await CashRegister.collection.updateOne({ _id: register.insertedId }, { $set: { status: 'closed' } })
    // Una mesa abierta también lo frena.
    const table = await Order.collection.insertOne({ tenantId: tenant._id, status: 'open', deletedAt: null, orderNumber: 'MESA-1' })
    expect(await tryBlockPos(tenant._id, now)).toBe(false)
    await Order.collection.deleteOne({ _id: table.insertedId })

    vi.mocked(sendEmail).mockClear()
    expect(await tryBlockPos(tenant._id, now)).toBe(true)
    fresh = await Tenant.findById(tenant._id).lean()
    expect(fresh.billing.hold).toMatchObject({ posBlockPending: false })
    expect(fresh.billing.hold.posBlockedAt).toBeTruthy()
    expect(vi.mocked(sendEmail).mock.calls.some((c) => /POS quedó bloqueado/.test(String(c[1])))).toBe(true)

    // El POS recibe 423 billing_hold.
    await asAdmin()
    await expect(resolvePosContext(json(`http://localhost/api/${SLUG}/pos/me`, 'GET'), SLUG)).rejects.toMatchObject({ code: 'billing_hold', status: 423 })
  })
})

describe('«Pagar ahora» y reactivación', () => {
  const now = new Date('2026-12-13T12:00:00Z')

  it('el admin ve la pausa y obtiene el link por el monto del cobro', async () => {
    const charge = await rejectedCharge(49, now)
    await runBillingEnforcement(now)
    await asAdmin()
    const view = await (await autoGet(json(`http://localhost/api/${SLUG}/billing/auto`, 'GET'), sp())).json()
    expect(view.hold.active).toBe(true)
    expect(view.payable).toMatchObject({ amountCents: 6_000_000 })

    const res = await payPost(json(`http://localhost/api/${SLUG}/billing/pay`, 'POST', { amount: 1 }), sp())
    expect(res.status).toBe(200)
    expect((await res.json()).initPoint).toBe('https://mp.test/pagar')
    const pref = mpFetch.mock.calls.find((c) => c[1] === '/checkout/preferences')![2]
    expect(pref.external_reference).toBe(`billing-charge:${charge._id}`)
    expect(pref.items[0].unit_price).toBe(60000)
    expect(pref.notification_url).toMatch(/\/api\/webhooks\/mp-billing-payment$/)
  })

  it('pago aprobado: cobro pagado, pausa levantada y suscripción que reintentaba cancelada', async () => {
    const charge = await rejectedCharge(49, now)
    await runBillingEnforcement(now)
    mpFetch.mockImplementation(async (method: string, path: string) => {
      if (method === 'GET' && path === '/v1/payments/555') return { id: 555, status: 'approved', external_reference: `billing-charge:${charge._id}`, transaction_amount: 60000 }
      return { ok: true }
    })
    expect((await payWebhook(signedPayment('555'))).status).toBe(200)

    expect(((await BillingCharge.findById(charge._id).lean()) as any)).toMatchObject({ status: 'approved', lastPaymentStatus: 'approved_manual' })
    const fresh: any = await Tenant.findById(tenant._id).lean()
    expect(fresh.billing.hold.active).toBe(false)
    expect(fresh.billing.mpSubscription).toMatchObject({ status: 'cancelled', needsReauth: true })
    expect(mpFetch.mock.calls.some((c) => c[0] === 'PUT' && c[1] === '/preapproval/pre-1')).toBe(true)
    expect(await SystemAnnouncement.countDocuments({ targetTenantIds: tenant._id, title: /activa de nuevo/ })).toBe(1)

    const order = await ordersPost(json(`http://localhost/api/${SLUG}/orders`, 'POST', { items: [] }), sp())
    expect(order.status).not.toBe(423)
  })

  it('un pago menor al cobro no reactiva; firma inválida → 401', async () => {
    const charge = await rejectedCharge(49, now)
    await runBillingEnforcement(now)
    mpFetch.mockImplementation(async () => ({ id: 556, status: 'approved', external_reference: `billing-charge:${charge._id}`, transaction_amount: 100 }))
    await payWebhook(signedPayment('556'))
    expect(((await Tenant.findById(tenant._id).lean()) as any).billing.hold.active).toBe(true)

    const bad = json('http://localhost/api/webhooks/mp-billing-payment', 'POST', { type: 'payment', data: { id: '557' } }, { 'x-request-id': 'req-1', 'x-signature': `ts=1,v1=${'00'.repeat(32)}` })
    expect((await payWebhook(bad)).status).toBe(401)
  })

  it('si Mercado Pago aprueba el reintento de la suscripción, también se reactiva', async () => {
    await rejectedCharge(49, now)
    await runBillingEnforcement(now)
    await applyBillingAuthorizedPayment({ id: 9, preapproval_id: 'pre-1', status: 'processed', transaction_amount: 60000, debit_date: '2026-12-13T10:00:00.000-04:00', payment: { id: 10, status: 'approved' } }, now)
    expect(((await Tenant.findById(tenant._id).lean()) as any).billing.hold.active).toBe(false)
  })
})

describe('superadmin', () => {
  const now = new Date('2026-12-13T12:00:00Z')
  const tp = () => ({ params: Promise.resolve({ tenantId: String(tenant._id) }) })
  const url = () => `http://localhost/api/superadmin/tenants/${tenant._id}/billing/hold`

  it('el admin no puede usar las acciones', async () => {
    await asAdmin()
    expect((await holdPost(json(url(), 'POST', { action: 'mark_paid' }), tp())).status).toBe(403)
  })

  it('marcar cobrado: cobro «cobrado a mano» y pausa levantada', async () => {
    const charge = await rejectedCharge(49, now)
    await runBillingEnforcement(now)
    await asSuperadmin()
    const res = await holdPost(json(url(), 'POST', { action: 'mark_paid' }), tp())
    expect(res.status).toBe(200)
    expect((await res.json()).hold.active).toBe(false)
    expect(((await BillingCharge.findById(charge._id).lean()) as any).status).toBe('paid_manual')
  })

  it('prórroga: levanta la pausa y no vuelve a pausar antes de tiempo', async () => {
    await rejectedCharge(49, now)
    await runBillingEnforcement(now)
    await asSuperadmin()
    const res = await holdPost(json(url(), 'POST', { action: 'extend', hours: 48 }), tp())
    const body = await res.json()
    expect(body.hold.active).toBe(false)
    expect(body.hold.extendedUntil).toBeTruthy()
    expect((await runBillingEnforcement(new Date())).held).toBe(0)
  })
})
