// ============================================================================
// Cobro automático — etapa 5: descontar deudas de las ventas (integración)
// ============================================================================
//   · Solo con el interruptor del superadmin y una cuenta que sirve.
//   · Tope 20 % de la venta; nunca más de la deuda libre (reservas).
//   · Al pagar: primero el plan impago (levanta la pausa), después las
//     comisiones (pago sin detalle → lo más antiguo); lo que sobra, saldo a favor.
//   · Pedido devuelto → la deuda vuelve a aparecer.
//   · create-preference: split = comisión + descuento; el pedido los guarda aparte.
// ============================================================================

import { describe, it, expect, beforeEach, vi } from 'vitest'
import mongoose from 'mongoose'
import { NextRequest } from 'next/server'
import './setup'

const mpCreateMock = vi.fn()
vi.mock('mercadopago', () => ({
  MercadoPagoConfig: class {},
  Preference: class { create = (...args: any[]) => mpCreateMock(...args) },
  PreApproval: class {},
}))
vi.mock('@/lib/mongoose', () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/lib/crypto', async (orig) => {
  const o = await orig<typeof import('@/lib/crypto')>()
  return { ...o, decrypt: vi.fn(() => 'APP_USR-test-token'), safeDecrypt: vi.fn((t: string) => (typeof t === 'string' ? t : '')) }
})
vi.mock('@/lib/rateLimit', () => ({ rateLimit: vi.fn().mockResolvedValue({ success: true, remaining: 0 }) }))
vi.mock('@/lib/email', async (orig) => ({ ...(await orig<typeof import('@/lib/email')>()), sendEmail: vi.fn().mockResolvedValue(undefined) }))
const mpFetch = vi.fn().mockResolvedValue({ ok: true })
vi.mock('@/lib/billing/mp-api', async (orig) => ({ ...(await orig<typeof import('@/lib/billing/mp-api')>()), mpBillingFetch: (...a: any[]) => mpFetch(...a) }))

import Tenant from '@/models/Tenant'
import Location from '@/models/Location'
import Order from '@/models/Order'
import BillingCharge from '@/models/BillingCharge'
import CommissionSettlement from '@/models/CommissionSettlement'
import CompensationEntry from '@/models/CompensationEntry'
import { applyCompensationForOrder, compensationForSale, computeCompensableDebt, reverseCompensationForOrder, runCompensation } from '@/lib/billing/compensation'
import { POST as createPreference } from '@/app/api/[tenant]/payments/create-preference/route'

const SLUG = 'compensa'
const ACC = '64b0000000000000000000c1'
const NOW = new Date('2026-12-14T15:00:00Z')
let tenant: any

const account = (over: Record<string, unknown> = {}) => ({
  _id: ACC, label: 'Centro', accessToken: 'enc:x', publicKey: 'pub', webhookSecret: 'wh', isActive: true,
  oauthIsConnected: true, oauthAccessToken: 'enc:oauth', oauthExpiresAt: new Date(NOW.getTime() + 90 * 86_400_000),
  oauthAuthorizedAt: NOW, mpUserId: 77, oauthMpUserId: 77, ...over,
})

async function unpaidPlan(amountCents = 6_000_000) {
  return BillingCharge.create({ tenantId: tenant._id, cycleKey: '2026-12', dueAt: new Date('2026-12-10T03:00:00Z'), amountCents, status: 'recycling', failedAt: new Date('2026-12-10T20:00:00Z') })
}
async function paidMpOrder(totalCents: number, compensationCents: number, extra: Record<string, unknown> = {}) {
  return Order.create({
    tenantId: tenant._id, locationId: new mongoose.Types.ObjectId(), orderNumber: `C-${Math.random().toString(36).slice(2, 8)}`,
    status: 'delivered', orderMode: 'takeaway',
    items: [{ name: 'Pizza', quantity: 1, basePrice: totalCents, extraPrice: 0, price: totalCents, subtotal: totalCents }],
    subtotal: totalCents, total: totalCents, customer: { name: 'Cliente', phone: '+5491100000000' },
    payment: { method: 'mercadopago', status: 'approved', baseTotal: totalCents, platformFeeAmount: 0, compensationCents },
    ...extra,
  })
}
async function transferCommission(feeCents: number, createdAt: Date) {
  return Order.create({
    tenantId: tenant._id, locationId: new mongoose.Types.ObjectId(), orderNumber: `T-${Math.random().toString(36).slice(2, 8)}`,
    status: 'delivered', orderMode: 'delivery',
    items: [{ name: 'Milanesa', quantity: 1, basePrice: 1_000_000, extraPrice: 0, price: 1_000_000, subtotal: 1_000_000 }],
    subtotal: 1_000_000, total: 1_000_000 + feeCents, customer: { name: 'Cliente', phone: '+5491100000000' },
    payment: { method: 'transfer', status: 'approved', baseTotal: 1_000_000, surchargeAmount: feeCents, platformFeeAmount: feeCents, platformFeeCustomerAmount: feeCents, merchantSurchargeAmount: 0 },
    createdAt,
  })
}

beforeEach(async () => {
  vi.clearAllMocks()
  tenant = await Tenant.create({
    slug: SLUG, name: 'Pizzería Compensa', isActive: true, status: 'active', plan: 'full',
    mpAccounts: [account()],
    billing: { chargeDay: 10, monthlyAmountCents: 6_000_000, autoCharge: true, compensation: { enabled: true, maxPercent: 20 } },
  })
})

describe('cuánto se descuenta de una venta', () => {
  it('20 % de la venta, sin pasar la deuda', async () => {
    await unpaidPlan(6_000_000)
    const t = await Tenant.findById(tenant._id).lean()
    expect(await compensationForSale({ tenant: t as any, accountId: ACC, saleCents: 1_000_000, platformFeeCents: 10_000, now: NOW })).toBe(200_000) // 20 % de $10.000
    await BillingCharge.updateOne({}, { $set: { amountCents: 50_000 } })
    expect(await compensationForSale({ tenant: t as any, accountId: ACC, saleCents: 1_000_000, platformFeeCents: 10_000, now: NOW })).toBe(50_000) // la deuda es menor
  })

  it('interruptor apagado, cuenta que no sirve o sin deuda → 0', async () => {
    await unpaidPlan()
    const t: any = await Tenant.findById(tenant._id).lean()
    expect(await compensationForSale({ tenant: { ...t, billing: { compensation: { enabled: false } } }, accountId: ACC, saleCents: 1_000_000, platformFeeCents: 0, now: NOW })).toBe(0)
    expect(await compensationForSale({ tenant: { ...t, mpAccounts: [account({ oauthMpUserId: 999 })] }, accountId: ACC, saleCents: 1_000_000, platformFeeCents: 0, now: NOW })).toBe(0)
    await BillingCharge.deleteMany({})
    expect(await compensationForSale({ tenant: t, accountId: ACC, saleCents: 1_000_000, platformFeeCents: 0, now: NOW })).toBe(0)
  })

  it('lo reservado por otras ventas sin pagar no se vuelve a descontar', async () => {
    await unpaidPlan(300_000) // debe $3.000
    await paidMpOrder(1_000_000, 200_000, { 'payment.status': 'pending', payment: { method: 'mercadopago', status: 'pending', baseTotal: 1_000_000, platformFeeAmount: 0, compensationCents: 200_000 }, createdAt: NOW })
    const t = await Tenant.findById(tenant._id).lean()
    expect(await compensationForSale({ tenant: t as any, accountId: ACC, saleCents: 1_000_000, platformFeeCents: 0, now: NOW })).toBe(100_000)
  })
})

describe('aplicar al pagarse', () => {
  it('primero el plan: lo completa en dos ventas, levanta la pausa y corta los reintentos de Mercado Pago', async () => {
    const charge = await unpaidPlan(300_000)
    await Tenant.updateOne({ _id: tenant._id }, { $set: { 'billing.hold': { active: true, since: NOW, chargeId: String(charge._id) }, 'billing.mpSubscription': { preapprovalId: 'pre-1', status: 'authorized' } } })

    const a = await paidMpOrder(1_000_000, 200_000)
    expect(await applyCompensationForOrder(a._id, NOW)).toBe(200_000)
    expect(((await BillingCharge.findById(charge._id).lean()) as any)).toMatchObject({ compensatedCents: 200_000, status: 'recycling' })
    expect(await applyCompensationForOrder(a._id, NOW)).toBe(0) // idempotente

    const b = await paidMpOrder(1_000_000, 100_000)
    await applyCompensationForOrder(b._id, NOW)
    expect(((await BillingCharge.findById(charge._id).lean()) as any)).toMatchObject({ compensatedCents: 300_000, status: 'approved', lastPaymentStatus: 'compensated' })
    const fresh: any = await Tenant.findById(tenant._id).lean()
    expect(fresh.billing.hold.active).toBe(false)
    expect(fresh.billing.mpSubscription).toMatchObject({ status: 'cancelled', needsReauth: true })
    expect(await CompensationEntry.countDocuments({ tenantId: tenant._id, kind: 'sale' })).toBe(2)
  })

  it('después las comisiones de transferencia (pago sin detalle) y lo que sobra queda a favor', async () => {
    // Semana del 30/11 cerrada (lunes 07/12): $1.500 de comisión impaga.
    await transferCommission(150_000, new Date('2026-12-02T15:00:00Z'))
    const before = await computeCompensableDebt(tenant._id, NOW)
    expect(before.commissionsCents).toBe(150_000)

    const o = await paidMpOrder(1_000_000, 200_000)
    await applyCompensationForOrder(o._id, NOW)
    const s: any = await CommissionSettlement.findOne({ tenantId: tenant._id }).lean()
    expect(s).toMatchObject({ amountCollected: 150_000, collectedBy: 'compensacion', orderIds: [] })
    const after = await computeCompensableDebt(tenant._id, NOW)
    expect(after.commissionsCents).toBe(0)
    expect(after.creditCents).toBe(50_000) // se descontó $500 de más
  })

  it('el cron aplica los pagos aprobados y revierte los devueltos', async () => {
    const charge = await unpaidPlan(300_000)
    const o = await paidMpOrder(1_000_000, 200_000)
    expect((await runCompensation(NOW)).applied).toBe(1)

    await Order.updateOne({ _id: o._id }, { $set: { status: 'cancelled', 'payment.status': 'cancelled' } })
    expect((await runCompensation(NOW)).reversed).toBe(1)
    expect(((await BillingCharge.findById(charge._id).lean()) as any).compensatedCents).toBe(0)
    expect(await CompensationEntry.countDocuments({ tenantId: tenant._id, kind: 'reversal' })).toBe(1)
    expect(await reverseCompensationForOrder(o._id, NOW)).toBe(false) // una sola vez
  })

  it('revertir un descuento que había saldado el plan lo vuelve a dejar impago', async () => {
    const charge = await unpaidPlan(200_000)
    const o = await paidMpOrder(1_000_000, 200_000)
    await applyCompensationForOrder(o._id, NOW)
    expect(((await BillingCharge.findById(charge._id).lean()) as any).status).toBe('approved')
    await Order.updateOne({ _id: o._id }, { $set: { 'payment.status': 'cancelled' } })
    await reverseCompensationForOrder(o._id, NOW)
    expect(((await BillingCharge.findById(charge._id).lean()) as any)).toMatchObject({ status: 'failed', compensatedCents: 0 })
  })
})

describe('cobro con Mercado Pago (create-preference)', () => {
  it('el split lleva comisión + descuento y el pedido los guarda por separado', async () => {
    await unpaidPlan(6_000_000)
    await Location.create({ tenantId: tenant._id, name: 'Sede', slug: 'sede', address: 'Calle Falsa 123', settings: { mpAccountId: ACC } })
    const loc: any = await Location.findOne({ tenantId: tenant._id }).lean()
    const order = await Order.create({
      tenantId: tenant._id, locationId: loc._id, orderNumber: 'MP-1', status: 'awaiting_payment', orderMode: 'takeaway',
      items: [{ name: 'Pizza', quantity: 1, basePrice: 1_000_000, extraPrice: 0, price: 1_000_000, subtotal: 1_000_000 }],
      subtotal: 1_000_000, total: 1_000_000, customer: { name: 'Cliente', phone: '+5491100000000' },
      payment: { method: 'mercadopago', status: 'pending', baseTotal: 1_000_000 }, trackingToken: 'tok',
    })
    mpCreateMock.mockResolvedValue({ id: 'pref-1', init_point: 'https://mp.test/checkout' })

    const res = await createPreference(new NextRequest(`http://localhost/api/${SLUG}/payments/create-preference`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ orderId: String(order._id) }),
    }) as any, { params: Promise.resolve({ tenant: SLUG }) })
    expect(res.status).toBe(200)

    const fresh: any = await Order.findById(order._id).lean()
    const commission = fresh.payment.platformFeeAmount
    expect(commission).toBeGreaterThan(0)
    expect(fresh.payment.compensationCents).toBeGreaterThan(0)
    expect(fresh.payment.compensationCents).toBeLessThanOrEqual(Math.floor(fresh.total * 0.2))
    const body = mpCreateMock.mock.calls[0][0].body
    expect(body.marketplace_fee).toBeCloseTo((commission + fresh.payment.compensationCents) / 100, 2)
  })
})
