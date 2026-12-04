import { NextRequest, NextResponse } from 'next/server'
import type { Types } from 'mongoose'
import Tenant from '@/models/Tenant'
import CompensationEntry from '@/models/CompensationEntry'
import { commissionsTenant } from '../_shared'
import { computeCompensableDebt } from '@/lib/billing/compensation'
import { BILLING_GRACE_HOURS, COMPENSATION_DEFAULT_MAX_PERCENT } from '@/lib/billing/schedule'
import { TRANSFER_LOCK_THRESHOLD_CENTS } from '@/lib/commission-weeks'

/**
 * GET /api/{tenant}/commissions/compensation (admin · manager · cajero)
 * Sección «Descuentos en tus ventas» (cobro automático, etapa 5): si el
 * superadmin encendió la compensación, cuánto se debe, cuánto se descontó,
 * cuánto falta y el detalle venta por venta. Solo lectura.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ tenant: string }> }) {
  try {
    const ctx = await commissionsTenant(request, (await params).tenant)
    if ('error' in ctx) return ctx.error
    const tenantId = ctx.tenant._id as Types.ObjectId

    const t = await Tenant.findById(tenantId).select('billing.compensation').lean<{ billing?: { compensation?: { enabled?: boolean; maxPercent?: number; enabledAt?: Date | null; creditCents?: number } } }>()
    const comp = t?.billing?.compensation
    if (!comp?.enabled) {
      return NextResponse.json({ enabled: false }, { headers: { 'Cache-Control': 'no-store' } })
    }

    const since = comp.enabledAt ? new Date(comp.enabledAt) : new Date(0)
    const [debt, entries] = await Promise.all([
      computeCompensableDebt(tenantId),
      CompensationEntry.find({ tenantId, createdAt: { $gte: since } })
        .sort({ createdAt: -1 })
        .limit(200)
        .select('kind orderNumber saleCents compensatedCents createdAt')
        .lean<Array<{ kind: string; orderNumber: string | null; saleCents: number; compensatedCents: number; createdAt: Date }>>(),
    ])
    const compensatedCents = entries.reduce((s, e) => s + e.compensatedCents, 0)
    const salesCount = entries.filter((e) => e.kind === 'sale').length - entries.filter((e) => e.kind === 'reversal').length

    return NextResponse.json({
      enabled: true,
      maxPercent: comp.maxPercent ?? COMPENSATION_DEFAULT_MAX_PERCENT,
      since: comp.enabledAt ? new Date(comp.enabledAt).toISOString() : null,
      debt: {
        subscriptionCents: debt.subscriptionCents,
        commissionsCents: debt.commissionsCents,
        remainingCents: debt.totalCents,
      },
      creditCents: debt.creditCents,
      compensatedCents: Math.max(0, compensatedCents),
      salesCount: Math.max(0, salesCount),
      entries: entries.slice(0, 50).map((e) => ({
        kind: e.kind,
        orderNumber: e.orderNumber,
        date: new Date(e.createdAt).toISOString(),
        saleCents: e.saleCents,
        compensatedCents: e.compensatedCents,
      })),
      transferLockThresholdCents: TRANSFER_LOCK_THRESHOLD_CENTS,
      graceHours: BILLING_GRACE_HOURS,
    }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    console.error('[commissions/compensation]', error)
    return NextResponse.json({ error: 'Error al calcular los descuentos' }, { status: 500 })
  }
}
