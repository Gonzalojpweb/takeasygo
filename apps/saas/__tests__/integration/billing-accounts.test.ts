// ============================================================================
// Cobro automático — etapa 4: validación de TODAS las cuentas de Mercado Pago
// ============================================================================
//   · Sirve una cuenta con permiso vigente, sin vencer ni revocar, y del mismo
//     usuario que las credenciales cargadas.
//   · Semáforo: ok / risk / none. La cuenta que cobra hoy va primera.
//   · «Validar ahora» prueba contra Mercado Pago: un permiso quitado se marca.
// ============================================================================

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import mongoose from 'mongoose'
import { NextRequest } from 'next/server'
import './setup'

vi.mock('@/lib/mongoose', () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/lib/email', async (orig) => ({
  ...(await orig<typeof import('@/lib/email')>()),
  sendEmail: vi.fn().mockResolvedValue(undefined),
}))

import Tenant from '@/models/Tenant'
import User from '@/models/User'
import { auth } from '@/lib/auth'
import { encrypt } from '@/lib/crypto'
import { usableAccountIds, validateMpAccounts } from '@/lib/billing/accounts'
import { GET as accountsGet, POST as accountsPost } from '@/app/api/superadmin/tenants/[tenantId]/billing/accounts/route'
import { SUPERADMIN_DB_FIELDS, superAdminSession } from '../fixtures/superadmin-session'

const NOW = new Date('2026-12-04T15:00:00Z')
const DAY = 24 * 60 * 60 * 1000
const acc = (over: Record<string, unknown>) => ({
  _id: new mongoose.Types.ObjectId(), label: 'Cuenta', isActive: false, accessToken: 'x', publicKey: 'x', webhookSecret: 'x', createdAt: NOW,
  oauthIsConnected: true, oauthAccessToken: 'tok', oauthExpiresAt: new Date(NOW.getTime() + 60 * DAY), oauthAuthorizedAt: NOW,
  mpUserId: 111, oauthMpUserId: 111, ...over,
})

describe('criterios por cuenta', () => {
  it('vigente y misma cuenta → sirve; vencida, revocada, nunca conectada u otra cuenta → no', () => {
    const t: any = {
      mpAccounts: [
        acc({ label: 'Centro', isActive: true }),
        acc({ label: 'Vencida', oauthExpiresAt: new Date(NOW.getTime() - DAY) }),
        acc({ label: 'Revocada', oauthIsConnected: false, oauthAccessToken: null, oauthRevokedAt: NOW }),
        acc({ label: 'Nunca', oauthIsConnected: false, oauthAccessToken: null, oauthAuthorizedAt: null }),
        acc({ label: 'Otra cuenta', oauthMpUserId: 999 }),
      ],
    }
    const v = validateMpAccounts(t, NOW)
    expect(v).toMatchObject({ status: 'risk', usableCount: 1, total: 5 })
    const by = Object.fromEntries(v.accounts.map((a) => [a.label, a]))
    expect(by.Centro).toMatchObject({ usable: true, state: 'connected', sameUser: true })
    expect(by.Vencida).toMatchObject({ usable: false, state: 'expired' })
    expect(by.Revocada).toMatchObject({ usable: false, state: 'revoked' })
    expect(by.Nunca).toMatchObject({ usable: false, state: 'not_connected' })
    expect(by['Otra cuenta']).toMatchObject({ usable: false, sameUser: false })
    expect(by['Otra cuenta'].note).toMatch(/otra cuenta/)
  })

  it('por vencer en menos de 7 días: sirve, con aviso; sin datos del usuario no se descarta', () => {
    const t: any = { mpAccounts: [acc({ oauthExpiresAt: new Date(NOW.getTime() + 3 * DAY) }), acc({ mpUserId: null })] }
    const v = validateMpAccounts(t, NOW)
    expect(v.status).toBe('ok')
    expect(v.accounts[0]).toMatchObject({ usable: true, expiresSoon: true })
    expect(v.accounts[0].note).toMatch(/vence/)
    expect(v.accounts[1]).toMatchObject({ usable: true, sameUser: null })
  })

  it('ninguna sirve → none; sin cuentas → none', () => {
    expect(validateMpAccounts({ mpAccounts: [acc({ oauthIsConnected: false, oauthAccessToken: null })] } as any, NOW).status).toBe('none')
    expect(validateMpAccounts({ mpAccounts: [] } as any, NOW)).toMatchObject({ status: 'none', total: 0 })
  })

  it('orden para cobrar o descontar: la cuenta que cobra hoy primero', () => {
    const a = acc({ label: 'B' })
    const b = acc({ label: 'A', isActive: true })
    expect(usableAccountIds({ mpAccounts: [a, b] } as any, NOW)).toEqual([String(b._id), String(a._id)])
  })
})

describe('superadmin: «Validar ahora»', () => {
  let tenant: any
  let fetchSpy: ReturnType<typeof vi.spyOn>
  const tp = () => ({ params: Promise.resolve({ tenantId: String(tenant._id) }) })
  const req = (method: string) => new NextRequest(`http://localhost/api/superadmin/tenants/${tenant._id}/billing/accounts`, { method })

  beforeEach(async () => {
    vi.clearAllMocks()
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 4).toString('base64')
    tenant = await Tenant.create({
      slug: 'cuentas-mp', name: 'Rotisería Ficticia', isActive: true, status: 'active', plan: 'full',
      mpAccounts: [
        acc({ label: 'Centro', isActive: true, oauthAccessToken: encrypt('tok-centro') }),
        acc({ label: 'Norte', oauthAccessToken: encrypt('tok-norte') }),
      ],
    })
    // Mercado Pago: el permiso de «Norte» fue quitado (401); «Centro» sigue.
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url: any, init?: any) => {
      const auth = String(init?.headers?.Authorization ?? '')
      return new Response('{}', { status: auth.endsWith('tok-norte') ? 401 : 200 })
    })
  })
  afterEach(() => fetchSpy?.mockRestore())

  it('el admin del comercio no puede', async () => {
    const u = await User.create({ name: 'A', email: 'a-cuentas@t.test', password: 'x'.repeat(20), phone: '+5491100000009', role: 'admin', tenantId: tenant._id })
    vi.mocked(auth).mockResolvedValue({ user: { id: String(u._id), role: 'admin', tenantId: String(tenant._id), assignedLocations: [] }, expires: '' } as any)
    expect((await accountsGet(req('GET'), tp())).status).toBe(403)
    expect((await accountsPost(req('POST'), tp())).status).toBe(403)
  })

  it('prueba cada cuenta, marca la revocada, guarda el semáforo y lo devuelve', async () => {
    const sa = await User.create({ name: 'SA', email: `sa-${Date.now()}@t.test`, password: 'x'.repeat(20), phone: '+5491100000010', tenantId: null, ...SUPERADMIN_DB_FIELDS })
    vi.mocked(auth).mockResolvedValue(superAdminSession(String(sa._id)) as any)

    const before = await (await accountsGet(req('GET'), tp())).json()
    expect(before).toMatchObject({ status: 'ok', usableCount: 2, lastCheck: null })

    const res = await accountsPost(req('POST'), tp())
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toMatchObject({ status: 'risk', usableCount: 1, total: 2 })
    expect(body.accounts.find((a: any) => a.label === 'Norte')).toMatchObject({ usable: false, state: 'revoked' })
    expect(body.lastCheck).toMatchObject({ live: true, status: 'risk' })
    expect(fetchSpy).toHaveBeenCalledTimes(2)

    const fresh: any = await Tenant.findById(tenant._id).lean()
    expect(fresh.billing.accountsCheck).toMatchObject({ status: 'risk', usableCount: 1, total: 2, live: true })
    expect(fresh.mpAccounts.find((a: any) => a.label === 'Norte').oauthIsConnected).toBe(false)
  })
})
