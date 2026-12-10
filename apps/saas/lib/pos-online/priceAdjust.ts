import { PosError } from './errors'
import type { SaasOrderItemDraft } from './orderMapper'
import { adjustForQuantity, distributeCents } from './discounts'

// ============================================================================
// Ajuste de precio HACIA ARRIBA al cobrar en el POS (29/11/2026)
// ============================================================================
// Caso real: el cliente retira un pedido que compró en una app externa
// (PedidosYa, Rappi…) a un precio más alto que la carta del local. El cajero
// cobra lo que el cliente pagó en la app sin tocar la carta.
//
// Modelo: igual que los descuentos (discounts.ts), el ajuste vive EN CADA
// LÍNEA y sube su `subtotal`. Todo lo que ya lee subtotales (total, cobro,
// factura con su IVA por alícuota, Libro IVA, reportes) lo refleja solo.
//   · por plato  → precio nuevo por unidad: `unitCents` = nuevo − carta
//                  (acompaña a la cantidad si después cambia).
//   · por cuenta → importe final: la diferencia se reparte entre las líneas
//                  proporcional a su importe (resto mayor, al centavo).
// Solo SUBE: para cobrar menos está el descuento (con su política).
// Una línea no lleva ajuste y descuento a la vez (el servicio lo valida).
// ============================================================================

export const PRICE_ADJUST_REASONS = {
  external_app: 'Pedido de app externa',
  price_update: 'Precio desactualizado en la carta',
  other: 'Otro',
} as const

export type PriceAdjustReason = keyof typeof PRICE_ADJUST_REASONS

/** Apps externas sugeridas en el POS (texto libre igual se acepta). */
export const EXTERNAL_APP_CHANNELS = ['PedidosYa', 'Rappi', 'Uber Eats', 'MercadoPago Delivery', 'Otra app'] as const

const NOTE_MAX = 140
const CHANNEL_MAX = 40

export interface PriceAdjustInput {
  /** `unit` = precio nuevo por unidad de un plato; `final` = importe final de la cuenta. */
  mode: 'unit' | 'final'
  /** Centavos: precio por unidad (unit) o importe final (final). */
  valueCents: number
  reason: PriceAdjustReason
  channel: string | null
  note: string | null
}

export type AdjustedItem = SaasOrderItemDraft
type StoredAdjust = NonNullable<SaasOrderItemDraft['posPriceAdjust']>

export function isPriceAdjustReason(value: unknown): value is PriceAdjustReason {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(PRICE_ADJUST_REASONS, value)
}

/** Valida el body (400 ante cualquier cosa rara). */
export function parsePriceAdjustInput(body: Record<string, unknown>): PriceAdjustInput {
  const mode = body.mode
  if (mode !== 'unit' && mode !== 'final') throw PosError.validation('mode debe ser unit o final')
  const value = body.valueCents
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw PosError.validation('valueCents debe ser un entero positivo (centavos)')
  }
  if (value > 100_000_000_00) throw PosError.validation('El importe es demasiado alto')
  const reason = body.reason
  if (!isPriceAdjustReason(reason)) {
    throw PosError.validation(`Motivo requerido: ${Object.keys(PRICE_ADJUST_REASONS).join(', ')}`)
  }
  const channel = body.channel
  if (channel !== undefined && channel !== null && (typeof channel !== 'string' || channel.length > CHANNEL_MAX)) {
    throw PosError.validation(`La app es texto de hasta ${CHANNEL_MAX} caracteres`)
  }
  const note = body.note
  if (note !== undefined && note !== null && (typeof note !== 'string' || note.length > NOTE_MAX)) {
    throw PosError.validation(`La nota es texto de hasta ${NOTE_MAX} caracteres`)
  }
  const cleanChannel = typeof channel === 'string' && channel.trim() ? channel.trim() : null
  const cleanNote = typeof note === 'string' && note.trim() ? note.trim() : null
  if (reason === 'external_app' && !cleanChannel) throw PosError.validation('Elegí la app del pedido')
  if (reason === 'other' && !cleanNote) throw PosError.validation('Con motivo «Otro» la nota es obligatoria')
  return { mode, valueCents: value, reason, channel: reason === 'external_app' ? cleanChannel : null, note: cleanNote }
}

/** Importe de carta de la línea: (base + extras) × cantidad, sin ajuste ni descuento. */
export function listGrossOf(item: Pick<SaasOrderItemDraft, 'basePrice' | 'extraPrice' | 'quantity'>): number {
  return (item.basePrice + item.extraPrice) * item.quantity
}

/** Precio de carta por unidad (base + extras). */
export function listUnitOf(item: Pick<SaasOrderItemDraft, 'basePrice' | 'extraPrice'>): number {
  return item.basePrice + item.extraPrice
}

function withAdjust(item: AdjustedItem, adjust: StoredAdjust | null): AdjustedItem {
  const next: AdjustedItem = { ...item, posPriceAdjust: adjust }
  const discount = item.posDiscount?.amountCents ?? 0
  return { ...next, subtotal: listGrossOf(next) + (adjust?.amountCents ?? 0) - discount }
}

/** Líneas que reciben un ajuste de cuenta: con importe y que no son componentes de combo en cero. */
function adjustable(item: AdjustedItem): boolean {
  return listGrossOf(item) > 0
}

/**
 * Aplica un ajuste. `lineId` = precio nuevo por unidad de esa línea (mode
 * unit); sin lineId = importe final de toda la orden (mode final). Devuelve
 * las líneas nuevas y los centavos sumados. El ajuste anterior se reemplaza.
 */
export function applyPriceAdjust(
  items: AdjustedItem[],
  input: PriceAdjustInput,
  meta: { lineId: string | null; by: string; approvedBy: string | null; at: Date }
): { items: AdjustedItem[]; addedCents: number } {
  const base = { reason: input.reason, channel: input.channel, note: input.note, by: meta.by, approvedBy: meta.approvedBy, at: meta.at }

  if (input.mode === 'unit') {
    if (!meta.lineId) throw PosError.validation('El precio por unidad es para un plato: falta lineId')
    let found = false
    let added = 0
    const next = items.map((item) => {
      if (String(item._id) !== meta.lineId) return item
      found = true
      if (item.comboComponent) throw PosError.validation('El precio de un combo se cambia en el combo, no en sus componentes')
      if ((item as { itemType?: string }).itemType === 'reward') throw PosError.validation('Un canje del Club va a $0: no se le cambia el precio')
      const unitCents = input.valueCents - listUnitOf(item)
      if (unitCents <= 0) {
        throw PosError.validation('El precio nuevo tiene que ser mayor al de la carta. Para cobrar menos usá un descuento.')
      }
      added = unitCents * item.quantity
      return withAdjust(item, { ...base, scope: 'item', unitCents, amountCents: added })
    })
    if (!found) throw PosError.notFound('Producto no encontrado en la orden')
    return { items: next, addedCents: added }
  }

  if (meta.lineId) throw PosError.validation('El importe final es para toda la cuenta, no para un plato')
  // El importe final se compara con la cuenta SIN ajustes previos (el nuevo los reemplaza).
  const cleared = items.map((i) => (i.posPriceAdjust ? withAdjust(i, null) : i))
  const current = cleared.reduce((s, i) => s + i.subtotal, 0)
  const extra = input.valueCents - current
  if (extra <= 0) {
    throw PosError.validation('El importe final tiene que ser mayor al total de la cuenta. Para cobrar menos usá un descuento.')
  }
  const weights = cleared.map((i) => (adjustable(i) ? listGrossOf(i) : 0))
  if (weights.every((w) => w <= 0)) throw PosError.conflict('La cuenta no tiene platos con importe para ajustar')
  const shares = distributeExact(weights, extra)
  const next = cleared.map((item, i) =>
    shares[i] > 0 ? withAdjust(item, { ...base, scope: 'order', unitCents: null, amountCents: shares[i] }) : item
  )
  return { items: next, addedCents: extra }
}

/**
 * Reparte `amount` (puede superar Σweights: es un recargo, no un descuento)
 * proporcional a `weights`, al centavo, con resto mayor. Suma exacta.
 */
export function distributeExact(weights: number[], amount: number): number[] {
  const total = weights.reduce((s, w) => s + w, 0)
  if (total <= 0 || amount <= 0) return weights.map(() => 0)
  // distributeCents topea en Σweights: se reparte por vueltas enteras + resto.
  const rounds = Math.floor(amount / total)
  const rest = amount - rounds * total
  const restShares = distributeCents(weights, rest)
  return weights.map((w, i) => w * rounds + restShares[i])
}

/** Quita el ajuste de una línea (lineId) o de todas. */
export function removePriceAdjust(items: AdjustedItem[], lineId: string | null): AdjustedItem[] {
  return items.map((item) => (!item.posPriceAdjust || (lineId && String(item._id) !== lineId) ? item : withAdjust(item, null)))
}

/** Total sumado por ajustes en las líneas. */
export function adjustOfItems(items: AdjustedItem[]): number {
  return items.reduce((s, i) => s + (i.posPriceAdjust?.amountCents ?? 0), 0)
}

/** Re-export para el servicio (cantidad nueva de una línea ajustada). */
export { adjustForQuantity }
