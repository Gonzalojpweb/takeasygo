import { NextRequest, NextResponse } from 'next/server'
import type { Types } from 'mongoose'
import { connectDB } from '@/lib/mongoose'
import Tenant from '@/models/Tenant'
import BillingCharge from '@/models/BillingCharge'
import { requireAdminRole } from '@/lib/apiAuth'
import { nextDueAt } from '@/lib/billing/schedule'
import { startBillingAuthorization } from '@/lib/billing/subscription'
import { findPayableCharge } from '@/lib/billing/manual-payment'
import { BILLING_GRACE_MS } from '@/lib/billing/hold'

// ============================================================================
// /api/[tenant]/billing/auto — cobro automático visto por el admin del comercio
// ============================================================================
// Rama automatico (PLAN-COBRO-AUTOMATICO.md, etapa 2).
//   GET  → día y monto (los fija el superadmin), estado de la autorización,
//          próximo cobro e historial. Solo lectura.
//   POST { payerEmail } → crea la autorización en Mercado Pago y devuelve el
//          link (initPoint). El día y el monto NO se pueden mandar desde acá.
// ============================================================================

type Params = { params: Promise<{ tenant: string }> }

interface TenantLean {
  _id: Types.ObjectId
  slug: string
  billing?: {
    chargeDay?: number | null
    monthlyAmountCents?: number | null
    autoCharge?: boolean
    mpSubscription?: { status?: string | null; payerEmail?: string | null; chargeDay?: number | null; amountCents?: number | null; authorizedAt?: Date | null; needsReauth?: boolean }
    hold?: { active?: boolean; since?: Date | null; chargeId?: string | null; posBlockPending?: boolean; posBlockedAt?: Date | null }
  }
}

async function loadTenant(slug: string) {
  return Tenant.findOne({ slug, status: { $in: ['active', 'paused'] } }).select('_id slug billing').lean<TenantLean>()
}

export async function GET(request: NextRequest, { params }: Params) {
  const { tenant: slug } = await params
  await connectDB()
  const tenant = await loadTenant(slug)
  if (!tenant) return NextResponse.json({ error: 'Comercio no encontrado' }, { status: 404 })
  const authError = await requireAdminRole(request, String(tenant._id))
  if (authError) return authError

  const b = tenant.billing
  const sub = b?.mpSubscription
  const charges = await BillingCharge.find({ tenantId: tenant._id, status: { $ne: 'cancelled' } })
    .sort({ dueAt: -1 })
    .limit(12)
    .select('cycleKey dueAt amountCents status paidAt')
    .lean<Array<{ cycleKey: string; dueAt: Date; amountCents: number; status: string; paidAt: Date | null }>>()

  // Cobro impago (para «Pagar ahora») y hasta cuándo hay tiempo antes de la pausa.
  const payable = await findPayableCharge(tenant)
  const graceEndsAt = payable
    ? new Date((payable.failedAt ? new Date(payable.failedAt).getTime() : new Date(payable.dueAt).getTime() + 24 * 60 * 60 * 1000) + BILLING_GRACE_MS).toISOString()
    : null

  return NextResponse.json({
    hold: {
      active: b?.hold?.active === true,
      since: b?.hold?.since ? new Date(b.hold.since).toISOString() : null,
      posBlocked: !!b?.hold?.posBlockedAt,
      posBlockPending: b?.hold?.posBlockPending === true,
    },
    payable: payable ? { cycleKey: payable.cycleKey, amountCents: payable.amountCents, status: payable.status, graceEndsAt } : null,
    enabled: b?.autoCharge === true && !!b?.chargeDay && !!b?.monthlyAmountCents,
    chargeDay: b?.chargeDay ?? null,
    monthlyAmountCents: b?.monthlyAmountCents ?? null,
    nextDueAt: b?.autoCharge && b?.chargeDay ? nextDueAt(b.chargeDay).toISOString() : null,
    authorization: {
      status: sub?.status ?? null,
      payerEmail: sub?.payerEmail ?? null,
      authorizedAt: sub?.authorizedAt ? new Date(sub.authorizedAt).toISOString() : null,
      needsReauth: sub?.needsReauth === true,
    },
    charges: charges.map((c) => ({
      cycleKey: c.cycleKey,
      dueAt: new Date(c.dueAt).toISOString(),
      amountCents: c.amountCents,
      status: c.status,
      paidAt: c.paidAt ? new Date(c.paidAt).toISOString() : null,
    })),
  }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function POST(request: NextRequest, { params }: Params) {
  const { tenant: slug } = await params
  await connectDB()
  const tenant = await loadTenant(slug)
  if (!tenant) return NextResponse.json({ error: 'Comercio no encontrado' }, { status: 404 })
  const authError = await requireAdminRole(request, String(tenant._id))
  if (authError) return authError

  let payerEmail = ''
  try {
    const body = await request.json()
    payerEmail = typeof body?.payerEmail === 'string' ? body.payerEmail : ''
  } catch {
    return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 })
  }

  try {
    const appUrl = process.env.NEXTAUTH_URL ?? 'https://takeasygo.com'
    const { initPoint } = await startBillingAuthorization(tenant._id, payerEmail, appUrl)
    return NextResponse.json({ initPoint })
  } catch (e) {
    const msg = (e as Error)?.message ?? 'No se pudo crear la autorización'
    console.error(`[billing/auto] ${slug}:`, msg)
    return NextResponse.json({ error: msg }, { status: 400 })
  }
}
