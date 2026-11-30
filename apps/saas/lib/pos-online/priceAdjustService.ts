import { randomUUID } from 'node:crypto'
import mongoose from 'mongoose'
import Order from '@/models/Order'
import { logAudit } from '@/lib/audit'
import { POS_PROMO_DISCOUNT_BY_PREFIX } from '@takeasygo/business'
import { requireManagerApproval, type Approval } from './approval'
import { PosError } from './errors'
import type { PosContext } from './tenantContext'
import { recomputeOrderTotals } from './orderMapper'
import type { PosOrderDoc } from './orderRepo'
import { assertDiscountable, assertNotInvoiced, openTableRounds } from './discountService'
import {
  PRICE_ADJUST_REASONS,
  adjustOfItems,
  applyPriceAdjust,
  distributeExact,
  listGrossOf,
  removePriceAdjust,
  type AdjustedItem,
  type PriceAdjustInput,
} from './priceAdjust'

// ============================================================================
// Aplicar / quitar el ajuste de precio hacia arriba (29/11/2026)
// ============================================================================
// Lo usan POST/DELETE /pos/orders/[id]/price-adjust (plato o toda la orden) y
// POST/DELETE /pos/tables/[id]/price-adjust (toda la cuenta de la mesa).
// Reglas (las mismas que un descuento, lib/pos-online/discountService):
//   · capacidad `orders.pay` en la ruta (el mozo no cobra).
//   · solo órdenes sin cobrar, sin factura emitida, no anuladas ni cerradas.
//   · cajero ⇒ PIN de un encargado/admin; encargado o admin ⇒ alcanza solo.
//     Subir el precio no le saca plata al local, pero cambia lo que se le
//     cobra al cliente y lo que se factura: queda autorizado y auditado.
//   · quitar el ajuste no pide PIN (vuelve al precio de carta).
//   · no convive con un descuento manual en la misma línea. Un descuento
//     AUTOMÁTICO de promo («Descuento %», by = promo:<id>) se reemplaza: el
//     cliente ya pagó el precio de la app.
//   · concurrencia optimista por updatedAt, como el resto del POS.
//   · cada operación queda en la auditoría (pos.order.price_adjust).
// ============================================================================

type OrderDoc = PosOrderDoc & { _id?: mongoose.Types.ObjectId; voided?: unknown; payment?: { status?: string; method?: string } | null }

export const PRICE_ADJUST_APPROVAL_MESSAGE = 'Cobrar un precio distinto al de la carta necesita la aprobación de un encargado'

function isPromoDiscount(item: AdjustedItem): boolean {
  const by = item.posDiscount?.by
  return typeof by === 'string' && by.startsWith(POS_PROMO_DISCOUNT_BY_PREFIX)
}

/**
 * Prepara las líneas afectadas: quita los descuentos automáticos de promo y
 * rechaza si hay un descuento manual (no se mezclan signos en una línea).
 */
function clearPromoDiscounts(items: AdjustedItem[], lineId: string | null): AdjustedItem[] {
  return items.map((item) => {
    const affected = !lineId || String(item._id) === lineId
    if (!affected || !item.posDiscount) return item
    if (!isPromoDiscount(item)) {
      throw PosError.conflict('La cuenta tiene un descuento: quitalo antes de cobrar otro importe')
    }
    const rest = { ...item, posDiscount: null }
    return { ...rest, subtotal: listGrossOf(rest) + (rest.posPriceAdjust?.amountCents ?? 0) }
  })
}

async function authorize(ctx: PosContext): Promise<Approval> {
  return requireManagerApproval(ctx, 'order.price_adjust', PRICE_ADJUST_APPROVAL_MESSAGE)
}

async function saveItems(ctx: PosContext, order: OrderDoc, items: AdjustedItem[]): Promise<OrderDoc> {
  const { subtotal, total, baseTotal } = recomputeOrderTotals(items)
  const updated = await Order.findOneAndUpdate(
    { tenantId: ctx.tenantId, locationId: ctx.locationId, posId: order.posId, updatedAt: order.updatedAt },
    { $set: { items, subtotal, total, 'payment.baseTotal': baseTotal } },
    { new: true }
  )
    .lean()
    .exec()
  if (!updated) throw PosError.conflict('La orden cambió mientras se procesaba la petición', `posId=${order.posId}`)
  return updated as unknown as OrderDoc
}

function sameAdjusts(a: AdjustedItem[], b: AdjustedItem[]): boolean {
  return a.length === b.length && a.every((item, i) => {
    const x = item.posPriceAdjust
    const y = b[i].posPriceAdjust
    if (!x || !y) return !x && !y && (item.posDiscount?.amountCents ?? 0) === (b[i].posDiscount?.amountCents ?? 0)
    return x.amountCents === y.amountCents && x.unitCents === y.unitCents && x.reason === y.reason && x.channel === y.channel && x.note === y.note
  })
}

async function audit(
  ctx: PosContext,
  action: 'pos.order.price_adjust' | 'pos.order.price_adjust.remove',
  order: OrderDoc,
  saved: OrderDoc,
  details: Record<string, unknown>
): Promise<void> {
  await logAudit({
    tenantId: ctx.tenantId,
    action,
    entity: 'Order',
    entityId: String(order.posId),
    details: { ...details, totalBefore: order.total, total: saved.total },
    request: ctx.request,
    userId: ctx.user.id,
    userRole: ctx.user.role,
  })
}

/** Ajuste en UNA orden: precio por unidad de un plato (lineId) o importe final de la orden. */
export async function adjustOrderPrice(
  ctx: PosContext,
  order: OrderDoc,
  input: PriceAdjustInput,
  lineId: string | null
): Promise<{ order: OrderDoc; addedCents: number }> {
  assertDiscountable(order)
  await assertNotInvoiced(ctx, [order])
  const at = new Date()
  const prepared = clearPromoDiscounts(order.items as AdjustedItem[], lineId)
  // Pasada en seco: valida el importe ANTES de pedir el PIN.
  const dry = applyPriceAdjust(prepared, input, { lineId, by: ctx.user.id, approvedBy: null, at })
  if (sameAdjusts(order.items as AdjustedItem[], dry.items)) return { order, addedCents: 0 }

  const approval = await authorize(ctx)
  const approvedBy = approval.approvedBy !== ctx.user.id ? approval.approvedBy : null
  const { items, addedCents } = applyPriceAdjust(prepared, input, { lineId, by: ctx.user.id, approvedBy, at })
  const saved = await saveItems(ctx, order, items)
  await audit(ctx, 'pos.order.price_adjust', order, saved, {
    groupId: randomUUID(),
    scope: lineId ? 'item' : 'order',
    lineId,
    mode: input.mode,
    valueCents: input.valueCents,
    reason: input.reason,
    reasonLabel: PRICE_ADJUST_REASONS[input.reason],
    channel: input.channel,
    note: input.note,
    addedCents,
    approvedBy: approval.approvedBy,
    viaPin: approval.viaPin,
  })
  return { order: saved, addedCents }
}

/**
 * Varios precios por unidad en una sola operación (Mostrador: los platos del
 * carrito con precio cambiado se ajustan al cobrar, apenas se crea la orden).
 * Un solo PIN autoriza todo.
 */
export async function adjustOrderLines(
  ctx: PosContext,
  order: OrderDoc,
  entries: Array<{ lineId: string; input: PriceAdjustInput }>
): Promise<{ order: OrderDoc; addedCents: number }> {
  assertDiscountable(order)
  if (entries.length === 0) throw PosError.validation('No hay precios para cambiar')
  const seen = new Set<string>()
  for (const e of entries) {
    if (e.input.mode !== 'unit') throw PosError.validation('Por plato se carga el precio por unidad')
    if (seen.has(e.lineId)) throw PosError.validation('Un plato aparece dos veces')
    seen.add(e.lineId)
  }
  await assertNotInvoiced(ctx, [order])
  const at = new Date()
  let prepared = order.items as AdjustedItem[]
  for (const e of entries) prepared = clearPromoDiscounts(prepared, e.lineId)
  let dry = prepared
  for (const e of entries) dry = applyPriceAdjust(dry, e.input, { lineId: e.lineId, by: ctx.user.id, approvedBy: null, at }).items
  if (sameAdjusts(order.items as AdjustedItem[], dry)) return { order, addedCents: 0 }

  const approval = await authorize(ctx)
  const approvedBy = approval.approvedBy !== ctx.user.id ? approval.approvedBy : null
  let items = prepared
  let addedCents = 0
  for (const e of entries) {
    const res = applyPriceAdjust(items, e.input, { lineId: e.lineId, by: ctx.user.id, approvedBy, at })
    items = res.items
    addedCents += res.addedCents
  }
  const saved = await saveItems(ctx, order, items)
  const groupId = randomUUID()
  for (const e of entries) {
    await audit(ctx, 'pos.order.price_adjust', order, saved, {
      groupId,
      scope: 'item',
      lineId: e.lineId,
      mode: 'unit',
      valueCents: e.input.valueCents,
      reason: e.input.reason,
      reasonLabel: PRICE_ADJUST_REASONS[e.input.reason],
      channel: e.input.channel,
      note: e.input.note,
      approvedBy: approval.approvedBy,
      viaPin: approval.viaPin,
    })
  }
  return { order: saved, addedCents }
}

/**
 * Importe final de TODA la cuenta de una mesa (sus rondas sin cobrar). La
 * diferencia se reparte entre rondas por su importe de carta y cada ronda la
 * reparte entre sus platos. Un solo PIN autoriza todo.
 */
export async function adjustTablePrice(
  ctx: PosContext,
  tableId: string,
  input: PriceAdjustInput
): Promise<{ orders: OrderDoc[]; addedCents: number }> {
  if (input.mode !== 'final') throw PosError.validation('En la mesa se carga el importe final de toda la cuenta')
  const rounds = await openTableRounds(ctx, tableId)
  if (rounds.length === 0) throw PosError.conflict('La mesa no tiene nada sin cobrar')
  for (const r of rounds) assertDiscountable(r)
  await assertNotInvoiced(ctx, rounds)

  const prepared = rounds.map((r) => removePriceAdjust(clearPromoDiscounts(r.items as AdjustedItem[], null), null))
  const current = prepared.reduce((s, items) => s + recomputeOrderTotals(items).total, 0)
  const extra = input.valueCents - current
  if (extra <= 0) {
    throw PosError.validation('El importe final tiene que ser mayor al total de la cuenta. Para cobrar menos usá un descuento.')
  }
  const weights = prepared.map((items) => items.reduce((s, i) => s + listGrossOf(i), 0))
  const shares = distributeExact(weights, extra)
  const at = new Date()

  // Pasada en seco de todas las rondas antes del PIN.
  for (let i = 0; i < rounds.length; i++) {
    if (shares[i] <= 0) continue
    const roundFinal = recomputeOrderTotals(prepared[i]).total + shares[i]
    applyPriceAdjust(prepared[i], { ...input, valueCents: roundFinal }, { lineId: null, by: ctx.user.id, approvedBy: null, at })
  }

  const approval = await authorize(ctx)
  const approvedBy = approval.approvedBy !== ctx.user.id ? approval.approvedBy : null
  const groupId = randomUUID()
  const orders: OrderDoc[] = []
  for (let i = 0; i < rounds.length; i++) {
    const round = rounds[i]
    const items = shares[i] > 0
      ? applyPriceAdjust(prepared[i], { ...input, valueCents: recomputeOrderTotals(prepared[i]).total + shares[i] }, { lineId: null, by: ctx.user.id, approvedBy, at }).items
      : prepared[i]
    if (sameAdjusts(round.items as AdjustedItem[], items)) { orders.push(round); continue }
    const saved = await saveItems(ctx, round, items)
    await audit(ctx, 'pos.order.price_adjust', round, saved, {
      groupId,
      scope: 'table',
      lineId: null,
      mode: 'final',
      valueCents: input.valueCents,
      reason: input.reason,
      reasonLabel: PRICE_ADJUST_REASONS[input.reason],
      channel: input.channel,
      note: input.note,
      addedCents: shares[i],
      approvedBy: approval.approvedBy,
      viaPin: approval.viaPin,
    })
    orders.push(saved)
  }
  return { orders, addedCents: extra }
}

/** Quita el ajuste de una línea (lineId) o de toda la orden. No pide PIN. */
export async function removeOrderPriceAdjust(ctx: PosContext, order: OrderDoc, lineId: string | null, groupId: string = randomUUID()): Promise<OrderDoc> {
  assertDiscountable(order)
  await assertNotInvoiced(ctx, [order])
  const next = removePriceAdjust(order.items as AdjustedItem[], lineId)
  if (sameAdjusts(order.items as AdjustedItem[], next)) return order
  const saved = await saveItems(ctx, order, next)
  await audit(ctx, 'pos.order.price_adjust.remove', order, saved, {
    groupId,
    lineId,
    removedCents: adjustOfItems(order.items as AdjustedItem[]) - adjustOfItems(next),
  })
  return saved
}

/** Quita los ajustes de todas las rondas sin cobrar de la mesa. */
export async function removeTablePriceAdjust(ctx: PosContext, tableId: string): Promise<OrderDoc[]> {
  const rounds = await openTableRounds(ctx, tableId)
  const groupId = randomUUID()
  const out: OrderDoc[] = []
  for (const round of rounds) out.push(await removeOrderPriceAdjust(ctx, round, null, groupId))
  return out
}
