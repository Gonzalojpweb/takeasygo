import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { connectDB } from '@/lib/mongoose'
import Tenant from '@/models/Tenant'
import BillingCharge from '@/models/BillingCharge'
import { getIdentitySession } from '@/lib/tenant-access'
import { requireSuperAdmin } from '@/lib/apiAuth'
import { logAudit } from '@/lib/audit'
import { BILLING_CONFIG, type BillablePlan } from '@/lib/billing-config'
import { COMPENSATION_DEFAULT_MAX_PERCENT, nextDueAt, sanitizeBillingInput } from '@/lib/billing/schedule'
import { ensureUpcomingCharge } from '@/lib/billing/reminders'
import { syncBillingSubscription } from '@/lib/billing/subscription'
import { notifyCompensationEnabled } from '@/lib/billing/compensation-notify'

// ============================================================================
// /api/superadmin/tenants/[tenantId]/billing — cobro automático del comercio
// ============================================================================
// SUPERADMIN (rama automatico, 03/12/2026 — PLAN-COBRO-AUTOMATICO.md).
//   GET → configuración (día, monto, cobro automático, compensación) + próximo
//         vencimiento + últimos cobros + precio de referencia del plan.
//   PUT { billing: { chargeDay, monthlyAmount (pesos), autoCharge,
//         compensation: { enabled, maxPercent } } } → guarda y audita.
// El comercio NO puede tocar esto (no hay ruta del admin que lo escriba).
// ============================================================================

type Params = { params: Promise<{ tenantId: string }> }

interface BillingDoc {
  chargeDay?: number | null
  monthlyAmountCents?: number | null
  autoCharge?: boolean
  compensation?: { enabled?: boolean; maxPercent?: number; enabledAt?: Date | null; enabledBy?: string | null }
  updatedAt?: Date | null
  updatedBy?: string | null
  mpSubscription?: { status?: string | null; payerEmail?: string | null; chargeDay?: number | null; amountCents?: number | null; authorizedAt?: Date | null; needsReauth?: boolean; lastSyncError?: string | null }
  hold?: { active?: boolean; since?: Date | null; posBlockPending?: boolean; posBlockedAt?: Date | null; extendedUntil?: Date | null }
}

interface TenantBillingLean {
  _id: mongoose.Types.ObjectId
  name: string
  slug: string
  plan: string
  billing?: BillingDoc
}

function normalize(b: BillingDoc | undefined) {
  return {
    chargeDay: b?.chargeDay ?? null,
    monthlyAmountCents: b?.monthlyAmountCents ?? null,
    autoCharge: b?.autoCharge === true,
    compensation: {
      enabled: b?.compensation?.enabled === true,
      maxPercent: b?.compensation?.maxPercent ?? COMPENSATION_DEFAULT_MAX_PERCENT,
      enabledAt: b?.compensation?.enabledAt ? new Date(b.compensation.enabledAt).toISOString() : null,
    },
    updatedAt: b?.updatedAt ? new Date(b.updatedAt).toISOString() : null,
  }
}

async function view(tenantId: string) {
  const tenant = await Tenant.findById(tenantId).select('_id name slug plan billing').lean<TenantBillingLean>()
  if (!tenant) return null
  const charges = await BillingCharge.find({ tenantId: tenant._id })
    .sort({ dueAt: -1 })
    .limit(12)
    .select('cycleKey dueAt amountCents status reminderSentAt paidAt')
    .lean<Array<{ cycleKey: string; dueAt: Date; amountCents: number; status: string; reminderSentAt: Date | null; paidAt: Date | null }>>()
  const billing = normalize(tenant.billing)
  const planPrice = BILLING_CONFIG[tenant.plan as BillablePlan]
  const sub = tenant.billing?.mpSubscription
  const hold = tenant.billing?.hold
  const iso = (d?: Date | null) => (d ? new Date(d).toISOString() : null)
  return {
    hold: {
      active: hold?.active === true,
      since: iso(hold?.since),
      posBlockPending: hold?.posBlockPending === true,
      posBlockedAt: iso(hold?.posBlockedAt),
      extendedUntil: iso(hold?.extendedUntil),
    },
    authorization: {
      status: sub?.status ?? null,
      payerEmail: sub?.payerEmail ?? null,
      chargeDay: sub?.chargeDay ?? null,
      amountCents: sub?.amountCents ?? null,
      authorizedAt: sub?.authorizedAt ? new Date(sub.authorizedAt).toISOString() : null,
      needsReauth: sub?.needsReauth === true,
      lastSyncError: sub?.lastSyncError ?? null,
    },
    tenant: { id: String(tenant._id), name: tenant.name, slug: tenant.slug, plan: tenant.plan },
    billing,
    nextDueAt: billing.chargeDay ? nextDueAt(billing.chargeDay).toISOString() : null,
    /** Precio de lista del plan (pesos), como referencia para cargar el monto. null = el plan no tiene precio cargado (Élite, Anfitriones). */
    planReferenceAmount: planPrice?.amount ?? null,
    charges: charges.map((c) => ({
      cycleKey: c.cycleKey,
      dueAt: new Date(c.dueAt).toISOString(),
      amountCents: c.amountCents,
      status: c.status,
      reminderSentAt: c.reminderSentAt ? new Date(c.reminderSentAt).toISOString() : null,
      paidAt: c.paidAt ? new Date(c.paidAt).toISOString() : null,
    })),
  }
}

export async function GET(_request: NextRequest, { params }: Params) {
  const authError = await requireSuperAdmin()
  if (authError) return authError
  const { tenantId } = await params
  if (!mongoose.isValidObjectId(tenantId)) return NextResponse.json({ error: 'Tenant no encontrado' }, { status: 404 })
  await connectDB()
  const v = await view(tenantId)
  if (!v) return NextResponse.json({ error: 'Tenant no encontrado' }, { status: 404 })
  return NextResponse.json(v, { headers: { 'Cache-Control': 'no-store' } })
}

export async function PUT(request: NextRequest, { params }: Params) {
  const authError = await requireSuperAdmin()
  if (authError) return authError
  const { tenantId } = await params
  if (!mongoose.isValidObjectId(tenantId)) return NextResponse.json({ error: 'Tenant no encontrado' }, { status: 404 })
  await connectDB()

  let input
  try {
    const body = await request.json()
    input = sanitizeBillingInput(body?.billing)
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Datos inválidos' }, { status: 400 })
  }

  const before = await Tenant.findById(tenantId).select('_id name slug billing').lean<TenantBillingLean>()
  if (!before) return NextResponse.json({ error: 'Tenant no encontrado' }, { status: 404 })

  const session = await getIdentitySession()
  const who = session?.user?.id ?? null
  const now = new Date()
  const wasCompensating = before.billing?.compensation?.enabled === true

  const set: Record<string, unknown> = {
    'billing.chargeDay': input.chargeDay,
    'billing.monthlyAmountCents': input.monthlyAmountCents,
    'billing.autoCharge': input.autoCharge,
    'billing.compensation.enabled': input.compensation.enabled,
    'billing.compensation.maxPercent': input.compensation.maxPercent,
    'billing.updatedAt': now,
    'billing.updatedBy': who,
  }
  if (input.compensation.enabled && !wasCompensating) {
    set['billing.compensation.enabledAt'] = now
    set['billing.compensation.enabledBy'] = who
  }
  await Tenant.updateOne({ _id: tenantId }, { $set: set }, { runValidators: true })

  // Con el cobro automático encendido, el ciclo del próximo vencimiento queda
  // creado ya (y se alinea si cambió el día o el monto antes del aviso).
  if (input.autoCharge) {
    await ensureUpcomingCharge({
      _id: before._id,
      name: before.name,
      slug: before.slug,
      billing: { chargeDay: input.chargeDay, monthlyAmountCents: input.monthlyAmountCents, autoCharge: true },
    }, now)
  } else {
    // Apagado: los cobros futuros que todavía no se avisaron quedan anulados.
    await BillingCharge.updateMany(
      { tenantId: before._id, status: 'scheduled', reminderSentAt: null, dueAt: { $gt: now } },
      { $set: { status: 'cancelled' } },
    )
  }

  // Etapa 5: al encender la compensación, el comercio recibe la explicación.
  if (input.compensation.enabled && !wasCompensating) {
    await notifyCompensationEnabled(before, input.compensation.maxPercent).catch((e) => console.error('[superadmin/billing] aviso compensación:', (e as Error)?.message))
  }

  // Lleva Mercado Pago a lo que quedó: cancela si se apagó, pide reautorizar si
  // cambió el día, actualiza el monto si cambió. No tira (anota el error).
  await syncBillingSubscription(before._id)

  await logAudit({
    tenantId,
    action: 'superadmin.billing.update',
    entity: 'Tenant',
    entityId: tenantId,
    details: { before: normalize(before.billing), after: input },
    request,
    userId: who,
    userName: session?.user?.name ?? 'Superadmin',
    userRole: 'superadmin',
  })

  return NextResponse.json(await view(tenantId))
}
