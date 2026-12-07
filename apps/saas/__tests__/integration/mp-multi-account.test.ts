// ============================================================================
// mp-multi-account.test.ts — varias cuentas de MercadoPago por comercio (07/12/2026)
// ============================================================================
// Protege:
//   · cambiar la cuenta activa no borra ni pide credenciales: ida y vuelta
//     entre cuentas con split, las credenciales y el split quedan intactos
//   · con candado, activar una cuenta sin split se rechaza ANTES (409) en vez
//     de pausar MercadoPago; el superadmin puede forzar
//   · el split de una cuenta que no es la activa se puede conectar
//   · el webhook acepta la firma de la app de TakeasyGO (cobros con split),
//     resuelve la cuenta leyendo el pago con los tokens del comercio y no
//     guarda datos personales del comprador
//   · la pantalla de Configuración no recibe secretos
// Datos ficticios.
// ============================================================================

import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'
import crypto from 'node:crypto'
import mongoose from 'mongoose'
import { NextRequest } from 'next/server'
import './setup'

vi.mock('@/lib/mongoose', () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/lib/email', () => ({ sendEmail: vi.fn().mockResolvedValue(undefined), escapeHtml: (s: string) => s }))
vi.mock('@/lib/push', () => ({ sendAdminPushNotification: vi.fn().mockResolvedValue(undefined) }))
vi.mock('web-push', () => ({ default: { setVapidDetails: vi.fn(), sendNotification: vi.fn() } }))
vi.mock('@/lib/sync-layer', () => ({ confirmOrderPayment: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/lib/order-side-effects', () => ({ maybeNotifySyncLayerStatus: vi.fn() }))
vi.mock('@/lib/pos/inject-order', () => ({ injectOrderToPOS: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/lib/events-server', () => ({ captureCheckoutCompletedFromOrder: vi.fn().mockResolvedValue(undefined) }))

const platformSecretMock = vi.fn()
vi.mock('@/lib/mp-platform', () => ({ getPlatformWebhookSecret: (...a: unknown[]) => platformSecretMock(...a) }))

/** Qué token puede leer qué pago: simula que cada cuenta solo ve sus pagos. */
const paymentsByToken = new Map<string, Record<string, unknown>>()
vi.mock('mercadopago', () => ({
  MercadoPagoConfig: class { accessToken: string; constructor(o: { accessToken: string }) { this.accessToken = o.accessToken } },
  Payment: class {
    token: string
    constructor(c: { accessToken: string }) { this.token = c.accessToken }
    async get() {
      const p = paymentsByToken.get(this.token)
      if (!p) throw Object.assign(new Error('not found'), { status: 404 })
      return p
    }
  },
}))

import Tenant from '@/models/Tenant'
import User from '@/models/User'
import Location from '@/models/Location'
import Order from '@/models/Order'
import PaymentNotification from '@/models/PaymentNotification'
import { auth } from '@/lib/auth'
import { encrypt, decrypt } from '@/lib/crypto'
import { sanitizeMpPayment } from '@/lib/mp-payment-sanitize'
import { sanitizeTenantForClient } from '@/lib/tenant-client-sanitize'
import { PUT as activate } from '@/app/api/[tenant]/settings/mercadopago/accounts/route'
import { GET as connectGet } from '@/app/api/[tenant]/admin/mp-oauth/connect/route'
import { POST as webhook } from '@/app/api/webhooks/mercadopago/[tenant]/route'

const SLUG = 'cafe-multicuenta'
const APP_SECRET = 'whsec-app-tgo-test'
let tenant: { _id: mongoose.Types.ObjectId }
let ids: string[] = []

function account(n: number, isActive: boolean, split: boolean) {
  return {
    label: `Cuenta ${n}`,
    isActive,
    accessToken: encrypt(`APP_USR-manual-${n}`),
    publicKey: encrypt(`APP_USR-public-${n}`),
    webhookSecret: encrypt(`secret-${n}`),
    mpUserId: 1000 + n,
    ...(split
      ? { oauthAccessToken: encrypt(`APP_USR-oauth-${n}`), oauthRefreshToken: encrypt(`TG-refresh-${n}`), oauthIsConnected: true, oauthAuthorizedAt: new Date(), oauthExpiresAt: new Date(Date.now() + 100 * 86_400_000), oauthMpUserId: 1000 + n }
      : {}),
  }
}

async function as(role: 'admin' | 'superadmin') {
  const u = await User.create({ name: role, email: `${role}-${Math.random().toString(36).slice(2, 7)}@t.test`, password: 'x'.repeat(20), phone: `+54911${Math.floor(Math.random() * 1e8)}`, role, tenantId: role === 'admin' ? tenant._id : null })
  vi.mocked(auth).mockResolvedValue({ user: { id: String(u._id), role, email: u.email, tenantId: role === 'admin' ? String(tenant._id) : null, tenantSlug: role === 'admin' ? SLUG : null, assignedLocations: [], authProvider: 'credentials', mfa: role === 'superadmin' }, expires: '' } as never)
}

const fresh = async () => (await Tenant.findById(tenant._id).lean()) as never as { mpAccounts: Array<Record<string, any>> }
const activateReq = (accountId: string, extra: Record<string, unknown> = {}) =>
  activate(new NextRequest('http://localhost/x', { method: 'PUT', body: JSON.stringify({ accountId, ...extra }) }), { params: Promise.resolve({ tenant: SLUG }) })

beforeAll(() => {
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64')
  process.env.AUTH_SECRET = 'test-auth-secret-multicuenta'
  process.env.NEXTAUTH_URL = 'https://www.takeasygo.test'
})

beforeEach(async () => {
  paymentsByToken.clear()
  platformSecretMock.mockReset()
  platformSecretMock.mockResolvedValue(APP_SECRET)
  tenant = await Tenant.create({
    slug: SLUG, name: 'Café Multicuenta', isActive: true, status: 'active', plan: 'full',
    mpAccounts: [account(1, true, true), account(2, false, true), account(3, false, false)],
  })
  ids = (await fresh()).mpAccounts.map((a) => String(a._id))
  const { default: PlatformConfig } = await import('@/models/PlatformConfig')
  await PlatformConfig.create({ _id: 'platform', mpOAuth: { appId: 'APP123', appSecret: encrypt('app-secret'), redirectUri: 'https://www.takeasygo.test/api/mp-oauth/callback' } })
})

afterEach(() => vi.clearAllMocks())

describe('cambiar de cuenta no desconfigura nada', () => {
  it('ida y vuelta entre cuentas con split: credenciales y split intactos', async () => {
    await as('admin')
    const before = await fresh()
    expect((await activateReq(ids[1])).status).toBe(200)
    expect((await activateReq(ids[0])).status).toBe(200)
    const after = await fresh()
    expect(after.mpAccounts.map((a) => a.isActive)).toEqual([true, false, false])
    for (const k of ['accessToken', 'publicKey', 'webhookSecret', 'oauthAccessToken', 'oauthRefreshToken', 'oauthIsConnected', 'mpUserId']) {
      expect(after.mpAccounts.map((a) => String(a[k]))).toEqual(before.mpAccounts.map((a) => String(a[k])))
    }
    expect(decrypt(after.mpAccounts[1].accessToken)).toBe('APP_USR-manual-2')
  })

  it('con candado, una cuenta sin split no se activa (409) y no se cambia nada', async () => {
    await as('admin')
    const res = await activateReq(ids[2])
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ code: 'MP_SPLIT_NOT_CONNECTED' })
    expect((await fresh()).mpAccounts.map((a) => a.isActive)).toEqual([true, false, false])
  })

  it('el superadmin puede forzarla; el admin no', async () => {
    await as('admin')
    expect((await activateReq(ids[2], { force: true })).status).toBe(409)
    await as('superadmin')
    expect((await activateReq(ids[2], { force: true })).status).toBe(200)
    expect((await fresh()).mpAccounts[2].isActive).toBe(true)
  })

  it('sin candado (nunca conectó el split) se activa como antes', async () => {
    await Tenant.updateOne({ _id: tenant._id }, { $set: { 'mpSplitGuard.locked': false } })
    await as('admin')
    expect((await activateReq(ids[2])).status).toBe(200)
  })

  it('el split de una cuenta que no es la activa se puede conectar desde su fila', async () => {
    await as('admin')
    const res = await connectGet(new NextRequest(`http://localhost/api/${SLUG}/admin/mp-oauth/connect?accountId=${ids[2]}`), { params: Promise.resolve({ tenant: SLUG }) })
    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toContain('auth.mercadopago.com')
    // la conectada sigue protegida por el candado
    const locked = await connectGet(new NextRequest(`http://localhost/api/${SLUG}/admin/mp-oauth/connect?accountId=${ids[1]}`), { params: Promise.resolve({ tenant: SLUG }) })
    expect(locked.status).toBe(403)
  })
})

describe('webhook: firma de la app de TakeasyGO', () => {
  function signed(paymentId: string, secret: string, requestId = `req-${Math.random().toString(36).slice(2)}`) {
    const ts = String(Math.floor(Date.now() / 1000))
    const v1 = crypto.createHmac('sha256', secret).update(`id:${paymentId};request-id:${requestId};ts:${ts};`).digest('hex')
    return new NextRequest(`http://localhost/api/webhooks/mercadopago/${SLUG}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-signature': `ts=${ts},v1=${v1}`, 'x-request-id': requestId },
      body: JSON.stringify({ type: 'payment', data: { id: paymentId } }),
    })
  }

  async function orderFor(accountId: string) {
    const loc = await Location.create({ tenantId: tenant._id, name: 'Sede', slug: `s-${Math.random().toString(36).slice(2, 6)}`, address: 'Calle Falsa 123' })
    return Order.create({
      tenantId: tenant._id, locationId: loc._id, orderNumber: `TST-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      status: 'awaiting_payment', orderMode: 'takeaway',
      items: [{ name: 'Café', quantity: 1, basePrice: 3000, extraPrice: 0, price: 3000, subtotal: 3000 }],
      subtotal: 3000, total: 3000, customer: { name: 'Cliente Ficticio', phone: '+5491100000000' },
      payment: { method: 'mercadopago', status: 'pending', baseTotal: 3000, mpAccountId: accountId },
    })
  }

  it('confirma el pago de una cuenta que NO es la activa y no guarda datos del comprador', async () => {
    // El Mongo de test no es replica set: el webhook usa su camino sin transacción.
    vi.spyOn(mongoose, 'startSession').mockRejectedValueOnce(new Error('standalone'))
    const order = await orderFor(ids[1])
    paymentsByToken.set('APP_USR-manual-2', {
      id: 555, status: 'approved', external_reference: order.orderNumber, transaction_amount: 30,
      payer: { email: 'comprador@ficticio.test', identification: { number: '12345678' } },
      card: { last_four_digits: '4242', cardholder: { name: 'X' } },
      additional_info: { ip_address: '10.0.0.1' },
      fee_details: [{ type: 'application_fee', amount: 0.45, fee_payer: 'collector' }],
    })
    const res = await webhook(signed('555', APP_SECRET), { params: Promise.resolve({ tenant: SLUG }) })
    expect(res.status).toBe(200)
    const saved = await Order.findById(order._id).lean() as any
    expect(saved.status).toBe('confirmed')
    expect(saved.payment.mpAccountId).toBe(ids[1])
    const stored = JSON.stringify([saved.payment.mercadopagoData, (await PaymentNotification.findOne({ mpId: '555' }).lean() as any)?.payload])
    expect(stored).not.toContain('comprador@ficticio.test')
    expect(stored).not.toContain('12345678')
    expect(stored).not.toContain('4242')
    expect(stored).not.toContain('10.0.0.1')
    expect(stored).toContain('application_fee')
  })

  it('firma que no es de ninguna cuenta ni de la app: 401 sin consultar pagos', async () => {
    const res = await webhook(signed('556', 'otro-secreto'), { params: Promise.resolve({ tenant: SLUG }) })
    expect(res.status).toBe(401)
  })

  it('firma de la app pero el pago no es de este comercio: no se procesa', async () => {
    const order = await orderFor(ids[0])
    paymentsByToken.set('APP_USR-de-otro-comercio', { id: 557, status: 'approved', external_reference: order.orderNumber })
    const res = await webhook(signed('557', APP_SECRET), { params: Promise.resolve({ tenant: SLUG }) })
    expect(res.status).toBe(500) // MP reintenta; nada cambia
    expect((await Order.findById(order._id).lean() as any).status).toBe('awaiting_payment')
  })
})

describe('sin secretos fuera del servidor', () => {
  it('la pantalla de Configuración no recibe credenciales ni tokens (ni cifrados)', async () => {
    await Tenant.updateOne({ _id: tenant._id }, { $set: {
      'mercadopago.accessToken': encrypt('legacy-at'), 'mercadopago.webhookSecret': encrypt('legacy-ws'), 'mercadopago.isConfigured': true,
      'mpOAuth.accessToken': encrypt('legacy-oauth'), 'mpOAuth.refreshToken': encrypt('legacy-rt'), 'mpOAuth.isConnected': true,
      'kripton.apiKey': encrypt('kr'), 'posIntegration.credentials.clientSecret': encrypt('pos'), 'posIntegration.webhookSecret': 'pos-ws',
    } })
    const raw = await Tenant.findById(tenant._id).lean() as any
    const encrypted: string[] = [
      ...raw.mpAccounts.flatMap((a: any) => [a.accessToken, a.publicKey, a.webhookSecret, a.oauthAccessToken, a.oauthRefreshToken]),
      raw.mercadopago.accessToken, raw.mercadopago.webhookSecret, raw.mpOAuth.accessToken, raw.mpOAuth.refreshToken,
      raw.kripton.apiKey, raw.posIntegration.credentials.clientSecret, raw.posIntegration.webhookSecret,
    ].filter(Boolean)
    const out = JSON.stringify(sanitizeTenantForClient(raw))
    for (const e of encrypted) expect(out).not.toContain(e)
    const t = sanitizeTenantForClient(raw) as any
    expect(t.mpAccounts[0]).toMatchObject({ hasAccessToken: true, oauthIsConnected: true, isActive: true, label: 'Cuenta 1' })
    expect(t.mpAccounts[2]).toMatchObject({ oauthIsConnected: false })
    expect(t.mercadopago).toMatchObject({ isConfigured: true, hasAccessToken: true })
    expect(t.mpOAuth).toMatchObject({ isConnected: true })
  })

  it('el pago guardado conserva solo datos de conciliación', () => {
    const out = sanitizeMpPayment({
      id: 1, status: 'approved', transaction_amount: 10, installments: 3, external_reference: 'A-1',
      transaction_details: { net_received_amount: 9, total_paid_amount: 10, external_resource_url: 'x' },
      payer: { email: 'a@b.test', phone: { number: '1' } }, card: { first_six_digits: '450995' },
      additional_info: { ip_address: '1.2.3.4', payer: { address: {} } }, point_of_interaction: { transaction_data: { qr_code: 'q' } },
      refunds: [{ id: 9, amount: 5, status: 'approved', metadata: { email: 'a@b.test' } }],
    })!
    expect(Object.keys(out).sort()).toEqual(['external_reference', 'id', 'installments', 'refunds', 'status', 'transaction_amount', 'transaction_details'])
    expect(JSON.stringify(out)).not.toMatch(/a@b\.test|450995|1\.2\.3\.4|qr_code/)
    expect(sanitizeMpPayment(null)).toBeNull()
  })
})
