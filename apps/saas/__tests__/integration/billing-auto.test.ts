// ============================================================================
// Cobro automático — etapa 1 (integración, rama automatico, 03/12/2026)
// ============================================================================
//   · Solo el superadmin ve y cambia día, monto e interruptores; se audita.
//   · Al encender el cobro automático queda creado el cobro del próximo mes.
//   · Aviso 24 h antes: una sola vez (mail a los admins + anuncio en el panel).
//   · Apagar el cobro anula los cobros que todavía no se avisaron.
// ============================================================================

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import './setup'

vi.mock('@/lib/mongoose', () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/lib/email', async (orig) => ({
  ...(await orig<typeof import('@/lib/email')>()),
  sendEmail: vi.fn().mockResolvedValue(undefined),
}))

import Tenant from '@/models/Tenant'
import User from '@/models/User'
import AuditLog from '@/models/AuditLog'
import BillingCharge from '@/models/BillingCharge'
import SystemAnnouncement from '@/models/SystemAnnouncement'
import { auth } from '@/lib/auth'
import { sendEmail } from '@/lib/email'
import { runBillingReminders } from '@/lib/billing/reminders'
import { GET as billingGet, PUT as billingPut } from '@/app/api/superadmin/tenants/[tenantId]/billing/route'
import { SUPERADMIN_DB_FIELDS, superAdminSession } from '../fixtures/superadmin-session'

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
  return u
}

const url = () => `http://localhost:3000/api/superadmin/tenants/${tenant._id}/billing`
const req = (method: string, body?: unknown) =>
  new NextRequest(url(), { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })
const tp = () => ({ params: Promise.resolve({ tenantId: String(tenant._id) }) })

beforeEach(async () => {
  vi.clearAllMocks()
  vi.useRealTimers()
  tenant = await Tenant.create({ slug: 'cobro-auto', name: 'Parrilla Ficticia', isActive: true, status: 'active', plan: 'buy' })
})

describe('superadmin: configuración del cobro', () => {
  it('el admin del comercio no la puede ver ni cambiar', async () => {
    await as('admin')
    expect((await billingGet(req('GET'), tp())).status).toBe(403)
    expect((await billingPut(req('PUT', { billing: { chargeDay: 10 } }), tp())).status).toBe(403)
  })

  it('guarda día, monto e interruptores; crea el cobro del próximo mes y audita', async () => {
    await as('superadmin')
    const res = await billingPut(req('PUT', { billing: { chargeDay: 10, monthlyAmount: 60000, autoCharge: true, compensation: { enabled: true, maxPercent: 30 } } }), tp())
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.billing).toMatchObject({ chargeDay: 10, monthlyAmountCents: 6_000_000, autoCharge: true, compensation: { enabled: true, maxPercent: 30 } })
    expect(body.billing.compensation.enabledAt).toBeTruthy()
    expect(body.planReferenceAmount).toBe(60_000)
    expect(body.charges).toHaveLength(1)
    expect(body.charges[0]).toMatchObject({ amountCents: 6_000_000, status: 'scheduled' })

    expect(await AuditLog.countDocuments({ action: 'superadmin.billing.update', entityId: String(tenant._id) })).toBe(1)
  })

  it('rechaza datos inválidos sin guardar', async () => {
    await as('superadmin')
    const res = await billingPut(req('PUT', { billing: { chargeDay: 31, monthlyAmount: 60000 } }), tp())
    expect(res.status).toBe(400)
    const fresh: any = await Tenant.findById(tenant._id).lean()
    expect(fresh.billing?.chargeDay ?? null).toBeNull()
  })

  it('apagar el cobro anula el cobro que todavía no se avisó; volver a encenderlo lo revive', async () => {
    await as('superadmin')
    await billingPut(req('PUT', { billing: { chargeDay: 10, monthlyAmount: 60000, autoCharge: true } }), tp())
    await billingPut(req('PUT', { billing: { chargeDay: 10, monthlyAmount: 60000, autoCharge: false } }), tp())
    expect((await BillingCharge.findOne({ tenantId: tenant._id }).lean())?.status).toBe('cancelled')
    await billingPut(req('PUT', { billing: { chargeDay: 12, monthlyAmount: 65000, autoCharge: true } }), tp())
    const charges = await BillingCharge.find({ tenantId: tenant._id }).lean()
    expect(charges.filter((c) => c.status === 'scheduled')).toHaveLength(1)
    expect(charges.find((c) => c.status === 'scheduled')?.amountCents).toBe(6_500_000)
  })
})

describe('aviso 24 h antes', () => {
  beforeEach(async () => {
    await User.create({ name: 'Admin', email: 'admin-ficticio@t.test', password: 'x'.repeat(20), phone: '+5491100000001', role: 'admin', tenantId: tenant._id })
    await Tenant.updateOne({ _id: tenant._id }, { $set: { billing: { chargeDay: 10, monthlyAmountCents: 6_000_000, autoCharge: true, compensation: { enabled: false, maxPercent: 30 } } } })
  })

  it('antes de las 24 h solo prepara el cobro; dentro de las 24 h avisa una sola vez', async () => {
    // 08/12 12:00 ART: faltan más de 24 h para el 10/12 00:00
    const early = await runBillingReminders(new Date('2026-12-08T15:00:00Z'))
    expect(early).toMatchObject({ tenants: 1, chargesEnsured: 1, remindersSent: 0 })
    expect(sendEmail).not.toHaveBeenCalled()

    // 09/12 01:05 ART: faltan menos de 24 h
    const due = await runBillingReminders(new Date('2026-12-09T04:05:00Z'))
    expect(due.remindersSent).toBe(1)
    expect(sendEmail).toHaveBeenCalledTimes(1)
    expect(vi.mocked(sendEmail).mock.calls[0][0]).toBe('admin-ficticio@t.test')
    expect(vi.mocked(sendEmail).mock.calls[0][1]).toContain('$60.000')

    const ann: any = await SystemAnnouncement.findOne({ targetTenantIds: tenant._id }).lean()
    expect(ann.title).toContain('$60.000')
    expect(ann.status).toBe('published')

    // Una hora después no repite.
    const again = await runBillingReminders(new Date('2026-12-09T05:05:00Z'))
    expect(again.remindersSent).toBe(0)
    expect(sendEmail).toHaveBeenCalledTimes(1)
    const charge: any = await BillingCharge.findOne({ tenantId: tenant._id, cycleKey: '2026-12' }).lean()
    expect(charge.reminderSentAt).toBeTruthy()
  })

  it('comercios sin cobro automático no reciben aviso', async () => {
    await Tenant.updateOne({ _id: tenant._id }, { $set: { 'billing.autoCharge': false } })
    const r = await runBillingReminders(new Date('2026-12-09T04:05:00Z'))
    expect(r).toMatchObject({ tenants: 0, remindersSent: 0 })
    expect(sendEmail).not.toHaveBeenCalled()
  })
})
