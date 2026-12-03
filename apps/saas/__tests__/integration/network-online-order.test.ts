// ============================================================================
// network-online-order.test.ts — canje del beneficio de la red en la tienda
// online del comercio receptor (03/12/2026): POST /orders con networkBenefitId.
// ============================================================================
import { describe, it, expect, beforeEach, vi } from 'vitest'
import mongoose from 'mongoose'
import './setup'

import Tenant from '@/models/Tenant'
import Location from '@/models/Location'
import Menu from '@/models/Menu'
import Order from '@/models/Order'
import PlatformConfig from '@/models/PlatformConfig'
import User from '@/models/User'
import NetworkBenefit from '@/models/NetworkBenefit'
import NetworkLedgerEntry from '@/models/NetworkLedgerEntry'
import type { NextRequest } from 'next/server'

const identity = vi.hoisted(() => ({ userId: null as string | null }))
vi.mock('@/lib/tenant-access', async (importOriginal) => {
  const orig = await importOriginal<typeof import('@/lib/tenant-access')>()
  return { ...orig, getIdentitySession: vi.fn(async () => (identity.userId ? { user: { id: identity.userId } } : null)) }
})

vi.mock('@/lib/mongoose', () => ({
  connectDB: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@/lib/auth', () => ({
  auth: vi.fn().mockResolvedValue({
    user: { id: 'admin-id', role: 'superadmin', tenantSlug: 'test-tenant' },
  }),
  requireAuth: vi.fn().mockResolvedValue({ user: { id: 'admin-id', role: 'superadmin' } }),
  getSessionUser: vi.fn().mockReturnValue({ id: 'admin-id', role: 'superadmin' }),
}))

vi.mock('@/lib/crypto', async (importOriginal) => {
  const orig = await importOriginal<typeof import('@/lib/crypto')>()
  return {
    ...orig,
    encrypt: vi.fn((text: string) => `encrypted:${text}`),
    safeDecrypt: vi.fn((text: string) => text.replace(/^encrypted:/, '')),
  }
})

vi.mock('@/lib/consumer', () => ({
  upsertConsumerFromOrder: vi.fn().mockResolvedValue(undefined),
  upsertConsumerFromLoyaltyMember: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@/lib/push', () => ({
  sendAdminPushNotification: vi.fn().mockResolvedValue(undefined),
}))

const confirmOrderPaymentCoreMock = vi.fn().mockResolvedValue(undefined)
vi.mock('@/lib/sync-layer', () => ({
  pushOrderToSyncLayer: vi.fn().mockResolvedValue(undefined),
  confirmOrderPaymentCore: (...args: unknown[]) => confirmOrderPaymentCoreMock(...args),
  notifySyncLayerStatus: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@/lib/whatsapp', () => ({ sendWhatsApp: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/lib/whatsapp-message', () => ({ buildOrderWhatsAppMessage: vi.fn().mockReturnValue('') }))
vi.mock('@/lib/impact', () => ({ registerImpactEvent: vi.fn().mockResolvedValue(undefined) }))

vi.mock('@/lib/hidden-rewards', () => ({
  getDeviceIdIfExists: vi.fn().mockReturnValue(null),
  finalizeHiddenRewardClaims: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@/lib/corporateAccess', () => ({ corporateHasAccess: vi.fn().mockResolvedValue(false) }))

vi.mock('@/lib/pricing', () => ({
  calculateFinalTotal: vi.fn((base: number) => ({ finalTotal: base, baseTotal: base, surchargeAmount: 0, surchargePercent: 0, platformFeeAmount: 0 })),
}))

vi.mock('@/lib/cash', () => ({ resolveCashConfig: vi.fn().mockReturnValue({ discountPercent: 0 }) }))
vi.mock('@/lib/geocode', () => ({ calculateDeliveryCost: vi.fn().mockResolvedValue(0) }))
vi.mock('@/lib/scheduled-orders', () => ({ validateScheduledPickupTime: vi.fn().mockReturnValue({ valid: true }) }))
vi.mock('@/lib/availability', () => ({ isServiceOpen: vi.fn().mockReturnValue(true) }))

vi.mock('@/lib/loyalty', () => ({
  validateCheckoutRewards: vi.fn().mockReturnValue({ valid: true, items: [] }),
  addPointsFromOrder: vi.fn().mockResolvedValue(undefined),
  revertRewardRedemptions: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@/lib/plans', () => ({
  canAccess: vi.fn().mockReturnValue(true),
  LOYALTY_MEMBER_LIMIT: { full: 10000 },
}))

vi.mock('@/lib/orderNumber', () => ({ generateOrderNumber: vi.fn().mockReturnValue('ORD-001') }))

vi.mock('web-push', () => {
  const mock = { setVapidDetails: vi.fn(), sendNotification: vi.fn() }
  return { __esModule: true, default: mock, setVapidDetails: vi.fn(), sendNotification: vi.fn() }
})

vi.mock('@takeasygo/business', () => ({
  resolveHalfPriceCustomizations: vi.fn().mockReturnValue([]),
}))

vi.mock('@/lib/hooks/useEstimatedTimeAdjustment', () => ({
  triggerBackgroundAdjustment: vi.fn(),
}))

vi.mock('@/lib/events', () => ({
  captureOrderStatusChanged: vi.fn(),
}))


import { POST as createOrderPOST } from '@/app/api/[tenant]/orders/route'
import { addMember, updateMember, createRelation, createCampaign, createAgreementVersion } from '@/lib/network/admin'
import { issueBenefitsForOrder, restoreOnlineRedemption, __resetEngineCacheForTests } from '@/lib/network/engine'

process.env.ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64')
const SLUG = 'test-tenant'
const PRE_HASHED = '$2b$12$' + 'a'.repeat(53)
const actor = { userId: null, name: 'SA test' }

let receiver: any
let emitter: any
let location: any
let menuItemId: mongoose.Types.ObjectId
let ana: any

const req = (body: object) => new Request(`http://localhost:3000/api/${SLUG}/orders`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) as unknown as NextRequest
const params = { params: Promise.resolve({ tenant: SLUG }) }
const body = (extra: object = {}) => ({
  locationId: String(location._id),
  items: [{ type: 'menuItem', menuItemId: String(menuItemId), quantity: 2, customizations: [] }],
  customer: { name: 'Ana', phone: '+5491111111111', email: 'ana@t.test' },
  mode: 'takeaway', paymentMethod: 'cash', ...extra,
})

beforeEach(async () => {
  __resetEngineCacheForTests()
  identity.userId = null
  menuItemId = new mongoose.Types.ObjectId()
  receiver = await Tenant.create({ name: 'Heladería', slug: SLUG, plan: 'full', status: 'active', paymentSurcharges: { transfer: { feePercent: 0 }, mercadopago: { feePercent: 0 } } })
  emitter = await Tenant.create({ name: 'Pizzería', slug: 'pizzeria', plan: 'full', status: 'active' })
  location = await Location.create({ tenantId: receiver._id, name: 'Centro', slug: 'centro', address: 'X 1', isActive: true })
  await PlatformConfig.create({ _id: 'platform', maintenanceMode: false })
  await Menu.create({ tenantId: receiver._id, locationId: location._id, categories: [{ _id: new mongoose.Types.ObjectId(), name: 'Helados', items: [{ _id: menuItemId, name: 'Kilo', price: 500_000, isEnabled: true }] }] })
  for (const t of [emitter, receiver]) {
    await addMember({ tenantId: String(t._id) }, actor)
    await updateMember(String(t._id), { action: 'approve' }, actor)
  }
  await createRelation({ emitterTenantId: String(emitter._id), receiverTenantId: String(receiver._id) }, actor)
  await createAgreementVersion({ receiverTenantId: String(receiver._id), commissionPercent: 5, debtThresholdCents: 5_000_000 }, actor)
  await createCampaign({
    receiverTenantId: String(receiver._id), title: '15% en helados', benefit: { type: 'percent', value: 15, maxDiscountCents: 300_000 },
    minPurchaseCents: 500_000, validFrom: new Date(Date.now() - 86_400_000).toISOString(), status: 'active', perConsumerLimit: 1,
  }, actor)
  ana = await User.create({ name: 'ana', email: 'ana@t.test', password: PRE_HASHED, phone: '+5491100000001', role: 'consumer', tenantId: null, emailVerified: new Date() })
  await issueBenefitsForOrder({ _id: new mongoose.Types.ObjectId(), tenantId: emitter._id, status: 'confirmed', customer: { email: 'encrypted:ana@t.test' } })
})

async function benefitId() {
  return String((await NetworkBenefit.findOne({ consumerUserId: ana._id }).lean() as any)._id)
}

describe('POST /orders con beneficio de la red', () => {
  it('aplica el descuento, guarda el canje en el pedido y la comisión en el libro', async () => {
    identity.userId = String(ana._id)
    const id = await benefitId()
    const res = await createOrderPOST(req(body({ networkBenefitId: id })), params)
    expect(res.status).toBe(201)
    const order = await Order.findOne({ tenantId: receiver._id }).lean() as any
    expect(order.discountAmount).toBe(150_000) // 15% de $10.000
    expect(order.total).toBe(850_000)
    expect(order.networkBenefit).toMatchObject({ benefitId: id, title: '15% en helados', discountCents: 150_000 })
    expect((await NetworkBenefit.findById(id).lean() as any).status).toBe('redeemed')
    const entry = await NetworkLedgerEntry.findById(order.networkBenefit.ledgerId).lean() as any
    expect(entry).toMatchObject({ saleRef: order.orderNumber, discountCents: 150_000, commissionCents: 42_500 })

    // El mismo beneficio no se usa dos veces.
    const again = await createOrderPOST(req(body({ networkBenefitId: id })), params)
    expect(again.status).toBe(409)
    expect(await Order.countDocuments({ tenantId: receiver._id })).toBe(1)

    // Cancelación: el beneficio vuelve al cliente.
    await restoreOnlineRedemption(order)
    expect((await NetworkBenefit.findById(id).lean() as any).status).toBe('issued')
  })

  it('sin sesión o con otra cuenta: rechaza sin crear el pedido', async () => {
    const id = await benefitId()
    expect((await createOrderPOST(req(body({ networkBenefitId: id })), params)).status).toBe(401)
    const otro = await User.create({ name: 'otro', email: 'otro@t.test', password: PRE_HASHED, phone: '+5491100000002', role: 'consumer', tenantId: null, emailVerified: new Date() })
    identity.userId = String(otro._id)
    expect((await createOrderPOST(req(body({ networkBenefitId: id })), params)).status).toBe(404)
    expect(await Order.countDocuments({ tenantId: receiver._id })).toBe(0)
    expect((await NetworkBenefit.findById(id).lean() as any).status).toBe('issued')
  })

  it('compra menor al mínimo: crea el pedido sin descuento y avisa', async () => {
    identity.userId = String(ana._id)
    const id = await benefitId()
    const small = { ...body({ networkBenefitId: id }), items: [{ type: 'menuItem', menuItemId: String(menuItemId), quantity: 0.5, customizations: [] }] }
    small.items[0].quantity = 1
    await Menu.updateOne({ tenantId: receiver._id }, { $set: { 'categories.0.items.0.price': 300_000 } })
    const res = await createOrderPOST(req(small), params)
    expect(res.status).toBe(201)
    const data = await res.json()
    expect(data.networkBenefitWarning).toContain('compra mínima')
    const order = await Order.findOne({ tenantId: receiver._id }).lean() as any
    expect(order.discountAmount).toBe(0)
    expect(order.networkBenefit).toBeUndefined()
    expect((await NetworkBenefit.findById(id).lean() as any).status).toBe('issued')
  })
})
