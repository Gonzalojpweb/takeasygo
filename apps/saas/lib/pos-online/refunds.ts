import { PosError } from './errors'
import type { SaasOrderItemDraft } from './orderMapper'

// ============================================================================
// Devolución PARCIAL de una venta cobrada en el POS (29/11/2026)
// ============================================================================
// Hasta ahora la única salida para un error en una venta cobrada era anularla
// entera (void). Ahora se pueden devolver platos sueltos:
//   · las líneas devueltas bajan (cantidad y subtotal) y la orden queda con el
//     total NETO: reportes, Libro IVA y una factura emitida después ya ven el
//     importe real;
//   · lo devuelto sale de una o más partes del cobro (por medio de pago) y
//     queda como devolución en la caja (el Z la resta);
//   · `posPayments` no se toca (es lo que se cobró): lo cobrado NETO es
//     posPayments − las partes devueltas (netPosPayments). La anulación
//     posterior, la conciliación de caja y la impresora fiscal usan el neto,
//     para no devolver dos veces lo mismo.
// Combos: se devuelven enteros (el combo y sus componentes juntos).
// ============================================================================

export interface RefundRequestLine {
  lineId: string
  quantity: number
}

export interface PlannedRefundLine {
  lineId: string
  menuItemId: string | null
  name: string
  quantity: number
  /** Centavos devueltos de esta línea. */
  amount: number
}

export interface PosPaymentPart {
  posId: string
  method: string
  amount: number
}

export interface RefundRecordLike {
  parts: { partPosId: string; method: string; amount: number }[]
}

type Item = SaasOrderItemDraft

function listGross(item: Pick<Item, 'basePrice' | 'extraPrice' | 'quantity'>): number {
  return (item.basePrice + item.extraPrice) * item.quantity
}

/** Valida el pedido de devolución del body. */
export function parseRefundLines(value: unknown): RefundRequestLine[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 100) {
    throw PosError.validation('Elegí al menos un plato para devolver')
  }
  const seen = new Set<string>()
  return value.map((raw) => {
    if (!raw || typeof raw !== 'object') throw PosError.validation('Plato a devolver inválido')
    const r = raw as Record<string, unknown>
    if (typeof r.lineId !== 'string' || !/^[a-f0-9]{24}$/i.test(r.lineId)) throw PosError.validation('lineId inválido')
    if (typeof r.quantity !== 'number' || !Number.isInteger(r.quantity) || r.quantity < 1) {
      throw PosError.validation('La cantidad a devolver es un entero desde 1')
    }
    if (seen.has(r.lineId)) throw PosError.validation('Un plato aparece dos veces en la devolución')
    seen.add(r.lineId)
    return { lineId: r.lineId, quantity: r.quantity }
  })
}

/**
 * La línea con `remaining` unidades: descuento y ajuste de precio bajan en
 * proporción (el precio por unidad cambiado acompaña), y el subtotal se
 * rearma para que siga valiendo carta + ajuste − descuento.
 */
function resizedLine(item: Item, remaining: number): Item {
  const ratio = remaining / item.quantity
  const adjust = item.posPriceAdjust
    ? {
        ...item.posPriceAdjust,
        amountCents: item.posPriceAdjust.unitCents
          ? item.posPriceAdjust.unitCents * remaining
          : Math.round(item.posPriceAdjust.amountCents * ratio),
      }
    : item.posPriceAdjust
  const discount = item.posDiscount ? { ...item.posDiscount, amountCents: Math.round(item.posDiscount.amountCents * ratio) } : item.posDiscount
  const next: Item = { ...item, quantity: remaining, posPriceAdjust: adjust && adjust.amountCents > 0 ? adjust : null, posDiscount: discount }
  const subtotal = Math.max(0, listGross(next) + (next.posPriceAdjust?.amountCents ?? 0) - (next.posDiscount?.amountCents ?? 0))
  return { ...next, subtotal }
}

/**
 * Arma la devolución: qué líneas y cuánto. Devuelve las líneas NUEVAS de la
 * orden (las devueltas del todo salen; las parciales bajan) y el importe.
 */
export function planRefund(items: Item[], request: RefundRequestLine[]): { items: Item[]; lines: PlannedRefundLine[]; amount: number } {
  const byId = new Map(items.map((i) => [String(i._id), i]))
  const removeIds = new Set<string>()
  const resized = new Map<string, Item>()
  const lines: PlannedRefundLine[] = []

  for (const req of request) {
    const item = byId.get(req.lineId)
    if (!item) throw PosError.notFound('Un plato de la devolución ya no está en la venta')
    if (item.comboComponent) throw PosError.validation('Un combo se devuelve entero: elegí el combo, no sus componentes')
    if (req.quantity > item.quantity) throw PosError.validation(`No se pueden devolver más de ${item.quantity} de «${item.name}»`)

    if (item.comboInstanceId) {
      if (req.quantity !== item.quantity) throw PosError.validation('Un combo se devuelve entero')
      for (const other of items) {
        if (other.comboInstanceId === item.comboInstanceId) removeIds.add(String(other._id))
      }
      lines.push({ lineId: req.lineId, menuItemId: item.menuItemId ? String(item.menuItemId) : null, name: item.comboName || item.name, quantity: req.quantity, amount: comboAmount(items, item.comboInstanceId) })
      continue
    }

    if (req.quantity === item.quantity) {
      removeIds.add(req.lineId)
      lines.push({ lineId: req.lineId, menuItemId: item.menuItemId ? String(item.menuItemId) : null, name: item.name, quantity: req.quantity, amount: item.subtotal })
    } else {
      const next = resizedLine(item, item.quantity - req.quantity)
      resized.set(req.lineId, next)
      lines.push({ lineId: req.lineId, menuItemId: item.menuItemId ? String(item.menuItemId) : null, name: item.name, quantity: req.quantity, amount: item.subtotal - next.subtotal })
    }
  }

  const nextItems = items.filter((i) => !removeIds.has(String(i._id))).map((i) => resized.get(String(i._id)) ?? i)
  const amount = lines.reduce((s, l) => s + l.amount, 0)
  if (amount <= 0) throw PosError.validation('Los platos elegidos no tienen importe para devolver')
  return { items: nextItems, lines, amount }
}

function comboAmount(items: Item[], instanceId: string): number {
  return items.filter((i) => i.comboInstanceId === instanceId).reduce((s, i) => s + i.subtotal, 0)
}

/** Lo cobrado NETO por parte: posPayments menos lo ya devuelto de cada una. */
export function netPosPayments<P extends PosPaymentPart>(parts: readonly P[], refunds: readonly RefundRecordLike[] | null | undefined): P[] {
  const refunded = new Map<string, number>()
  for (const r of refunds ?? []) {
    for (const p of r.parts) refunded.set(p.partPosId, (refunded.get(p.partPosId) ?? 0) + p.amount)
  }
  return parts.map((p) => ({ ...p, amount: Math.max(0, p.amount - (refunded.get(p.posId) ?? 0)) }))
}

/** Total devuelto en devoluciones parciales. */
export function refundedTotal(refunds: readonly { amount: number }[] | null | undefined): number {
  return (refunds ?? []).reduce((s, r) => s + r.amount, 0)
}

/**
 * De qué partes del cobro sale la devolución. `method` = el medio elegido
 * por el cajero; sin método, el de la venta si fue uno solo. Nunca más de lo
 * cobrado neto en ese medio.
 */
export function allocateRefund(net: readonly PosPaymentPart[], method: string | null, amount: number): { partPosId: string; method: string; amount: number }[] {
  const available = net.filter((p) => p.amount > 0)
  const methods = [...new Set(available.map((p) => p.method))]
  const chosen = method ?? (methods.length === 1 ? methods[0] : null)
  if (!chosen) throw PosError.validation('La venta se cobró con varios medios: elegí con cuál se devuelve')
  const pool = available.filter((p) => p.method === chosen)
  const poolTotal = pool.reduce((s, p) => s + p.amount, 0)
  if (poolTotal < amount) {
    throw PosError.validation(poolTotal === 0 ? 'La venta no tiene cobro neto en ese medio' : 'El importe a devolver supera lo cobrado con ese medio')
  }
  const out: { partPosId: string; method: string; amount: number }[] = []
  let rest = amount
  for (const p of pool) {
    if (rest <= 0) break
    const take = Math.min(p.amount, rest)
    out.push({ partPosId: p.posId, method: p.method, amount: take })
    rest -= take
  }
  return out
}
