// ============================================================================
// Cobro automático — compensación: descontar deudas de las ventas (etapa 5)
// ============================================================================
// Rama automatico (PLAN-COBRO-AUTOMATICO.md, decisiones 1 y 3, sección 5.c).
//   · Solo si el superadmin encendió el interruptor (billing.compensation).
//   · Deuda = plan impago (rechazado / reintentando / sin pagar, o el día de
//     cobro terminó sin cobro) + comisiones de transferencia de semanas
//     cerradas sin pagar (pendientes desde el lunes + vencidas) − saldo a favor.
//   · En cada venta con Mercado Pago de una cuenta que sirve (etapa 4) se suma
//     al split lo adeudado: como máximo el tope (20 %) de la venta y nunca más
//     de la deuda que todavía no está reservada por otras ventas en curso.
//   · Al aprobarse el pago (cron horario) se aplica: primero al plan impago
//     (evita la pausa), después a las comisiones (registro de pago sin
//     detalle: se descuenta de lo más antiguo). Si sobra, queda saldo a favor.
//   · Pedido devuelto o cancelado → se revierte: la deuda vuelve a aparecer.
// El webhook de pagos de pedidos NO se toca: todo corre en el cron.
// ============================================================================

import type { Types } from 'mongoose'
import Tenant from '@/models/Tenant'
import Order from '@/models/Order'
import BillingCharge from '@/models/BillingCharge'
import CommissionSettlement from '@/models/CommissionSettlement'
import CompensationEntry, { type CompensationAllocation } from '@/models/CompensationEntry'
import { loadCommissionWeeks, summarizeAlerts } from '@/lib/commission-weeks'
import { COMPENSATION_DEFAULT_MAX_PERCENT } from '@/lib/billing/schedule'
import { usableAccountIds } from '@/lib/billing/accounts'
import { liftHold } from '@/lib/billing/hold'
import { stopSubscriptionRetries } from '@/lib/billing/manual-payment'

const DAY_MS = 24 * 60 * 60 * 1000
/** Una venta que reservó descuento y no se pagó en 24 h deja de reservar. */
const RESERVATION_TTL_MS = DAY_MS

export interface CompensableDebt {
  subscriptionCents: number
  commissionsCents: number
  creditCents: number
  /** Lo que se puede descontar (deudas − saldo a favor). @storedAs cents */
  totalCents: number
}

function unpaidChargesFilter(tenantId: Types.ObjectId | string, now: Date) {
  return {
    tenantId,
    $or: [
      { status: { $in: ['rejected', 'recycling', 'failed'] } },
      { status: { $in: ['scheduled', 'processing'] }, dueAt: { $lte: new Date(now.getTime() - DAY_MS) } },
    ],
  }
}

export async function computeCompensableDebt(tenantId: Types.ObjectId | string, now: Date = new Date()): Promise<CompensableDebt> {
  const [charges, weeks, tenant] = await Promise.all([
    BillingCharge.find(unpaidChargesFilter(tenantId, now)).select('amountCents compensatedCents').lean<Array<{ amountCents: number; compensatedCents?: number }>>(),
    loadCommissionWeeks(tenantId, { now }),
    Tenant.findById(tenantId).select('billing.compensation.creditCents').lean<{ billing?: { compensation?: { creditCents?: number } } }>(),
  ])
  const subscriptionCents = charges.reduce((s, c) => s + Math.max(0, c.amountCents - (c.compensatedCents ?? 0)), 0)
  const alerts = summarizeAlerts(weeks)
  const commissionsCents = Math.max(0, alerts.overdue.cents + alerts.pending.cents)
  const creditCents = Math.max(0, tenant?.billing?.compensation?.creditCents ?? 0)
  return { subscriptionCents, commissionsCents, creditCents, totalCents: Math.max(0, subscriptionCents + commissionsCents - creditCents) }
}

/** Descuento ya reservado por ventas con Mercado Pago todavía no aplicadas. */
async function reservedCents(tenantId: Types.ObjectId | string, now: Date): Promise<number> {
  const rows = await Order.find({
    tenantId,
    'payment.compensationCents': { $gt: 0 },
    'payment.compensationAppliedAt': null,
    'payment.status': { $in: ['pending', 'approved'] },
    createdAt: { $gte: new Date(now.getTime() - RESERVATION_TTL_MS) },
  }).select('payment.compensationCents').lean<Array<{ payment?: { compensationCents?: number } }>>()
  return rows.reduce((s, o) => s + (o.payment?.compensationCents ?? 0), 0)
}

interface TenantForCompensation {
  _id: Types.ObjectId
  billing?: { compensation?: { enabled?: boolean; maxPercent?: number } } | null
  mpAccounts?: unknown
  mpOAuth?: unknown
  mpSplitGuard?: unknown
}

/**
 * Cuánto sumar al split de esta venta para saldar deudas (centavos). 0 si el
 * interruptor está apagado, la cuenta no sirve o no hay deuda libre.
 * Excluye del cálculo al propio pedido (por si se vuelve a crear el cobro).
 */
export async function compensationForSale(p: {
  tenant: TenantForCompensation
  accountId: string | null | undefined
  saleCents: number
  platformFeeCents: number
  orderId?: Types.ObjectId | string
  now?: Date
}): Promise<number> {
  const comp = p.tenant.billing?.compensation
  if (!comp?.enabled || !(p.saleCents > 0)) return 0
  const now = p.now ?? new Date()
  const usable = usableAccountIds(p.tenant as never, now)
  if (!usable.includes(p.accountId || 'legacy')) return 0

  const debt = await computeCompensableDebt(p.tenant._id, now)
  if (debt.totalCents <= 0) return 0
  let reserved = await reservedCents(p.tenant._id, now)
  if (p.orderId) {
    const own = await Order.findById(p.orderId).select('payment.compensationCents payment.compensationAppliedAt').lean<{ payment?: { compensationCents?: number; compensationAppliedAt?: Date | null } }>()
    if (own && !own.payment?.compensationAppliedAt) reserved = Math.max(0, reserved - (own.payment?.compensationCents ?? 0))
  }
  const available = Math.max(0, debt.totalCents - reserved)
  const pct = comp.maxPercent ?? COMPENSATION_DEFAULT_MAX_PERCENT
  const cap = Math.floor((p.saleCents * pct) / 100)
  const room = Math.max(0, p.saleCents - Math.max(0, p.platformFeeCents) - 1) // el split nunca puede llegar al total
  return Math.max(0, Math.min(available, cap, room))
}

/** Reparte `cents` entre las deudas: plan impago (más viejo primero) y después comisiones. */
async function allocate(tenantId: Types.ObjectId | string, cents: number, now: Date, note: string): Promise<{ allocations: CompensationAllocation[]; leftover: number }> {
  let left = cents
  const allocations: CompensationAllocation[] = []

  const charges = await BillingCharge.find(unpaidChargesFilter(tenantId, now)).sort({ dueAt: 1 })
  for (const charge of charges) {
    if (left <= 0) break
    const remaining = Math.max(0, charge.amountCents - (charge.compensatedCents ?? 0))
    if (remaining <= 0) continue
    const take = Math.min(remaining, left)
    const wasRetrying = ['recycling', 'rejected', 'failed'].includes(charge.status)
    charge.compensatedCents = (charge.compensatedCents ?? 0) + take
    left -= take
    allocations.push({ type: 'subscription', chargeId: String(charge._id), cents: take })
    if (charge.compensatedCents >= charge.amountCents) {
      charge.status = 'approved'
      charge.paidAt = now
      charge.lastPaymentStatus = 'compensated'
      await charge.save()
      if (wasRetrying) await stopSubscriptionRetries(tenantId, now)
      await liftHold(tenantId, now)
    } else {
      await charge.save()
    }
  }

  if (left > 0) {
    const weeks = await loadCommissionWeeks(tenantId, { now })
    const alerts = summarizeAlerts(weeks)
    const owed = Math.max(0, alerts.overdue.cents + alerts.pending.cents)
    const take = Math.min(owed, left)
    if (take > 0) {
      const settlement = await CommissionSettlement.create({
        tenantId, from: now, to: now, amountCollected: take, collectedAt: now,
        collectedBy: 'compensacion', notes: note, orderIds: [],
      })
      left -= take
      allocations.push({ type: 'commissions', settlementId: String(settlement._id), cents: take })
    }
  }
  return { allocations, leftover: left }
}

/** Aplica el descuento de un pedido pagado (idempotente: reserva atómica). */
export async function applyCompensationForOrder(orderId: Types.ObjectId | string, now: Date = new Date()): Promise<number> {
  const order = await Order.findOneAndUpdate(
    { _id: orderId, 'payment.status': 'approved', 'payment.compensationCents': { $gt: 0 }, 'payment.compensationAppliedAt': null },
    { $set: { 'payment.compensationAppliedAt': now } },
    { new: true },
  ).select('_id tenantId orderNumber total payment.compensationCents').lean<{ _id: Types.ObjectId; tenantId: Types.ObjectId; orderNumber: string; total: number; payment: { compensationCents: number } }>()
  if (!order) return 0
  const cents = order.payment.compensationCents
  const { allocations, leftover } = await allocate(order.tenantId, cents, now, `Descontado de la venta ${order.orderNumber} (Mercado Pago)`)
  if (leftover > 0) {
    // Se descontó de más (p. ej. pagó por otro lado en el medio): saldo a favor.
    await Tenant.updateOne({ _id: order.tenantId }, { $inc: { 'billing.compensation.creditCents': leftover } })
    allocations.push({ type: 'credit', cents: leftover })
  }
  await CompensationEntry.create({
    tenantId: order.tenantId, kind: 'sale', orderId: order._id, orderNumber: order.orderNumber,
    saleCents: order.total, compensatedCents: cents, allocations,
  })
  return cents
}

/** Pedido devuelto o cancelado después de aplicar: la deuda vuelve a aparecer. */
export async function reverseCompensationForOrder(orderId: Types.ObjectId | string, now: Date = new Date()): Promise<boolean> {
  const order = await Order.findOneAndUpdate(
    { _id: orderId, 'payment.compensationAppliedAt': { $ne: null }, 'payment.compensationReversedAt': null },
    { $set: { 'payment.compensationReversedAt': now } },
    { new: true },
  ).select('_id tenantId orderNumber total').lean<{ _id: Types.ObjectId; tenantId: Types.ObjectId; orderNumber: string; total: number }>()
  if (!order) return false
  const entry = await CompensationEntry.findOne({ orderId: order._id, kind: 'sale' }).lean<{ compensatedCents: number; allocations: CompensationAllocation[] }>()
  if (!entry) return false
  for (const a of entry.allocations) {
    if (a.type === 'subscription' && a.chargeId) {
      const charge = await BillingCharge.findById(a.chargeId)
      if (!charge) continue
      charge.compensatedCents = Math.max(0, (charge.compensatedCents ?? 0) - a.cents)
      if (charge.lastPaymentStatus === 'compensated' && charge.compensatedCents < charge.amountCents) {
        charge.status = 'failed'
        charge.paidAt = null
        charge.lastPaymentStatus = 'compensation_reversed'
        if (!charge.failedAt) charge.failedAt = now
      }
      await charge.save()
    } else if (a.type === 'commissions' && a.settlementId) {
      const s = await CommissionSettlement.findById(a.settlementId)
      if (!s) continue
      const rest = Math.max(0, s.amountCollected - a.cents)
      if (rest <= 0) await s.deleteOne()
      else { s.amountCollected = rest; await s.save() }
    } else if (a.type === 'credit') {
      await Tenant.updateOne({ _id: order.tenantId }, { $inc: { 'billing.compensation.creditCents': -a.cents } })
      await Tenant.updateOne({ _id: order.tenantId, 'billing.compensation.creditCents': { $lt: 0 } }, { $set: { 'billing.compensation.creditCents': 0 } })
    }
  }
  await CompensationEntry.create({
    tenantId: order.tenantId, kind: 'reversal', orderId: order._id, orderNumber: order.orderNumber,
    saleCents: order.total, compensatedCents: -entry.compensatedCents, allocations: entry.allocations,
  })
  return true
}

/** Saldo a favor contra deudas nuevas. */
async function applyCredit(tenantId: Types.ObjectId, now: Date): Promise<number> {
  const t = await Tenant.findById(tenantId).select('billing.compensation.creditCents').lean<{ billing?: { compensation?: { creditCents?: number } } }>()
  const credit = t?.billing?.compensation?.creditCents ?? 0
  if (credit <= 0) return 0
  const debt = await computeCompensableDebt(tenantId, now)
  const owed = debt.subscriptionCents + debt.commissionsCents
  const use = Math.min(credit, owed)
  if (use <= 0) return 0
  const res = await Tenant.updateOne({ _id: tenantId, 'billing.compensation.creditCents': { $gte: use } }, { $inc: { 'billing.compensation.creditCents': -use } })
  if (res.modifiedCount === 0) return 0
  const { allocations, leftover } = await allocate(tenantId, use, now, 'Saldo a favor usado contra la deuda')
  if (leftover > 0) await Tenant.updateOne({ _id: tenantId }, { $inc: { 'billing.compensation.creditCents': leftover } })
  await CompensationEntry.create({ tenantId, kind: 'credit', orderId: null, orderNumber: null, saleCents: 0, compensatedCents: use - leftover, allocations })
  return use - leftover
}

export interface CompensationRunResult {
  applied: number
  reversed: number
  creditUsed: number
  errors: number
}

/** Cron horario: aplica los descuentos de pagos aprobados, revierte los devueltos y usa el saldo a favor. */
export async function runCompensation(now: Date = new Date()): Promise<CompensationRunResult> {
  const result: CompensationRunResult = { applied: 0, reversed: 0, creditUsed: 0, errors: 0 }

  const toApply = await Order.find({ 'payment.status': 'approved', 'payment.compensationCents': { $gt: 0 }, 'payment.compensationAppliedAt': null })
    .select('_id').limit(500).lean<Array<{ _id: Types.ObjectId }>>()
  for (const o of toApply) {
    try { if (await applyCompensationForOrder(o._id, now)) result.applied++ } catch (e) { result.errors++; console.error('[billing/compensation] aplicar:', (e as Error)?.message) }
  }

  const toReverse = await Order.find({
    'payment.compensationAppliedAt': { $ne: null },
    'payment.compensationReversedAt': null,
    $or: [{ 'payment.status': { $in: ['cancelled', 'rejected'] } }, { status: 'cancelled' }],
  }).select('_id').limit(500).lean<Array<{ _id: Types.ObjectId }>>()
  for (const o of toReverse) {
    try { if (await reverseCompensationForOrder(o._id, now)) result.reversed++ } catch (e) { result.errors++; console.error('[billing/compensation] revertir:', (e as Error)?.message) }
  }

  const withCredit = await Tenant.find({ 'billing.compensation.creditCents': { $gt: 0 } }).select('_id').lean<Array<{ _id: Types.ObjectId }>>()
  for (const t of withCredit) {
    try { result.creditUsed += await applyCredit(t._id, now) } catch (e) { result.errors++; console.error('[billing/compensation] saldo a favor:', (e as Error)?.message) }
  }
  return result
}
