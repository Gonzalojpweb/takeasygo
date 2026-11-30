import mongoose from 'mongoose'
import Order from '@/models/Order'
import Table from '@/models/Table'
import Location from '@/models/Location'
import { DEFAULT_TIMEZONE, getDayAndMidnightInTimezone } from '@/lib/restaurant-time'
import { DELIVERY_PLATFORM_IDS, assertRange, saleChannelOf, type SaleChannel, type SalesRange } from './sales'

// ============================================================================
// Listado de ventas paginado desde el servidor (Fase I, 2026-10)
// ============================================================================
// Reemplaza la lectura de la caché del dispositivo en el contexto Ventas del
// POS: cualquier rango, completo y igual en todos los equipos. Misma regla de
// «venta» que lib/metrics/sales (POS cobradas; online facturadas) e incluye
// las anuladas marcadas como tales (se ven, no suman).
// Cada fila trae lo necesario para el detalle (canal, mesa y sector, modo,
// plataforma, comensales, platos, pagos, descuentos, anulación) sin exponer
// datos personales del cliente.
// ============================================================================

export interface SaleRow {
  id: string
  /** posId (solo ventas del POS): para anular desde el POS. */
  posId: string | null
  orderNumber: string | null
  createdAt: Date
  channel: SaleChannel
  table: { number: number; section: string | null } | null
  orderMode: string | null
  platform: string | null
  guests: number | null
  items: {
    /** id de la línea (Order.items._id): para devolver platos desde el POS. */
    lineId: string | null
    name: string
    quantity: number
    total: number
    modifiers: string[]
    notes: string | null
    course: string | null
    discount: { kind: string; value: number; amount: number } | null
    /** Precio cambiado al cobrar (29/11/2026, app externa): centavos sumados a la carta. */
    priceAdjust: { amount: number; reason: string; channel: string | null } | null
    /** Combo: componentes (van en cero, se devuelven con el combo). */
    comboComponent: boolean
    comboInstanceId: string | null
  }[]
  payments: { method: string; amount: number; reference: string | null }[]
  /** Devoluciones parciales (29/11/2026). `total` ya está neto de ellas. */
  refunds: { id: string; at: Date; reason: string; note: string | null; amount: number; lines: { name: string; quantity: number; amount: number }[]; parts: { method: string; amount: number }[]; creditNote: string | null }[]
  paymentMethod: string | null
  discounts: number
  total: number
  voided: { at: Date; reason: string } | null
  chargedInPos: boolean
}

export interface SalesListQuery extends Partial<SalesRange> {
  channel?: SaleChannel | 'all'
  q?: string
  page?: number
  pageSize?: number
}

const MAX_PAGE_SIZE = 100

export function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function nextDay(date: string): string {
  const d = new Date(`${date}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

/** Filtro Mongo de «venta» (cobrada/facturada o anulada) — espejo de isBilledSale. */
export const SALE_FILTER = {
  $or: [
    { source: 'pos', 'posPayments.0': { $exists: true }, status: { $ne: 'cancelled' } },
    {
      source: { $ne: 'pos' },
      status: { $nin: ['cancelled', 'awaiting_payment'] },
      'payment.status': { $nin: ['rejected', 'cancelled'] },
    },
  ],
}

export function channelFilter(channel: SaleChannel): Record<string, unknown> {
  const platforms = [...DELIVERY_PLATFORM_IDS]
  switch (channel) {
    case 'salon': return { source: 'pos', posTableId: { $nin: [null, ''] } }
    case 'mostrador': return { source: 'pos', posTableId: { $in: [null, ''] } }
    case 'delivery': return { channel: { $in: platforms } }
    default: return { source: { $ne: 'pos' }, channel: { $nin: platforms } }
  }
}

export type RawOrder = {
  _id: mongoose.Types.ObjectId
  posId?: string | null
  orderNumber?: string | null
  source?: string | null
  posTableId?: string | null
  channel?: string | null
  orderMode?: string | null
  guests?: number | null
  createdAt: Date
  total: number
  discountAmount?: number | null
  payment?: { method?: string | null } | null
  posPayments?: { method: string; amount: number; reference?: string | null }[] | null
  voided?: { at: Date; reason: string } | null
  items?: {
    _id?: unknown
    name: string
    quantity: number
    subtotal: number
    notes?: string | null
    course?: string | null
    customizations?: { selectedOptions?: { name: string }[] }[]
    posDiscount?: { kind: string; value: number; amountCents: number } | null
    posPriceAdjust?: { amountCents: number; reason: string; channel?: string | null } | null
    comboComponent?: boolean | null
    comboInstanceId?: string | null
  }[]
  posRefunds?: { refundId: string; at: Date; reason: string; note?: string | null; amount: number; lines: { name: string; quantity: number; amount: number }[]; parts: { method: string; amount: number }[]; creditNote?: { kind: string } | null }[] | null
}

/** Campos de la orden que lee toSaleRow (listado, vista filtrada y export). */
export const SALE_ROW_FIELDS =
  'posId orderNumber source posTableId channel orderMode guests createdAt total discountAmount payment.method posPayments voided posRefunds ' +
  'items._id items.name items.quantity items.subtotal items.notes items.course items.customizations items.posDiscount items.posPriceAdjust items.comboComponent items.comboInstanceId'

export async function listSales(
  tenantId: string,
  locationId: string,
  query: SalesListQuery
): Promise<{ range: SalesRange; total: number; page: number; pageSize: number; rows: SaleRow[] }> {
  const location = await Location.findOne({ _id: locationId, tenantId }).select('timezone').lean<{ timezone?: string }>()
  const timezone = location?.timezone || DEFAULT_TIMEZONE
  const range = assertRange(query, timezone)
  const start = getDayAndMidnightInTimezone(range.from, timezone).date
  const end = getDayAndMidnightInTimezone(nextDay(range.to), timezone).date
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.floor(query.pageSize ?? 20)))
  const page = Math.max(0, Math.floor(query.page ?? 0))

  const tables = await Table.find({ tenantId, locationId }).select('posId number section').lean<{ posId: string; number: number; section?: string | null }[]>()
  const tableById = new Map(tables.map((t) => [t.posId, t]))

  const and: Record<string, unknown>[] = [
    {
      tenantId: new mongoose.Types.ObjectId(tenantId),
      locationId: new mongoose.Types.ObjectId(locationId),
      createdAt: { $gte: start, $lt: end },
      deletedAt: null,
    },
    SALE_FILTER,
  ]
  if (query.channel && query.channel !== 'all') and.push(channelFilter(query.channel))
  const q = query.q?.trim().slice(0, 60)
  if (q) {
    const rx = new RegExp(escapeRegex(q), 'i')
    const byTable = /^\d{1,3}$/.test(q) ? tables.filter((t) => t.number === Number(q)).map((t) => t.posId) : []
    and.push({ $or: [{ orderNumber: rx }, { posId: rx }, { 'items.name': rx }, ...(byTable.length ? [{ posTableId: { $in: byTable } }] : [])] })
  }
  const filter = { $and: and }

  const [total, docs] = await Promise.all([
    Order.countDocuments(filter),
    Order.find(filter)
      .sort({ createdAt: -1 })
      .skip(page * pageSize)
      .limit(pageSize)
      .select(SALE_ROW_FIELDS)
      .lean<RawOrder[]>(),
  ])

  const rows: SaleRow[] = docs.map((o) => toSaleRow(o, tableById))

  return { range, total, page, pageSize, rows }
}

/**
 * Fila sin montos (el cajero no ve la recaudación). Una sola función para el
 * listado y la vista filtrada: un campo de plata nuevo se oculta acá.
 */
export function redactSaleRow<R extends SaleRow>(r: R): unknown {
  return {
    ...r,
    total: null,
    discounts: null,
    items: r.items.map((i) => ({
      ...i,
      total: null,
      discount: i.discount ? { ...i.discount, amount: null } : null,
      priceAdjust: i.priceAdjust ? { ...i.priceAdjust, amount: null } : null,
    })),
    payments: r.payments.map((x) => ({ ...x, amount: null })),
    refunds: r.refunds.map((x) => ({
      ...x,
      amount: null,
      lines: x.lines.map((l) => ({ ...l, amount: null })),
      parts: x.parts.map((p) => ({ ...p, amount: null })),
    })),
  }
}

/** Fila del listado de ventas (la usan el listado, la vista filtrada y el export). */
export function toSaleRow(o: RawOrder, tableById: Map<string, { number: number; section?: string | null }>): SaleRow {
  const table = o.posTableId ? tableById.get(o.posTableId) : undefined
  const items = (o.items ?? []).map((i) => ({
    lineId: i._id ? String(i._id) : null,
    name: i.name,
    quantity: i.quantity,
    total: i.subtotal,
    modifiers: (i.customizations ?? []).flatMap((c) => (c.selectedOptions ?? []).map((s) => s.name)),
    notes: i.notes ?? null,
    course: i.course ?? null,
    discount: i.posDiscount && i.posDiscount.amountCents > 0
      ? { kind: i.posDiscount.kind, value: i.posDiscount.value, amount: i.posDiscount.amountCents }
      : null,
    priceAdjust: i.posPriceAdjust && i.posPriceAdjust.amountCents > 0
      ? { amount: i.posPriceAdjust.amountCents, reason: i.posPriceAdjust.reason, channel: i.posPriceAdjust.channel ?? null }
      : null,
    comboComponent: Boolean(i.comboComponent),
    comboInstanceId: i.comboInstanceId ?? null,
  }))
  return {
    id: String(o._id),
    posId: o.posId ?? null,
    orderNumber: o.orderNumber ?? null,
    createdAt: o.createdAt,
    channel: saleChannelOf(o),
    table: table ? { number: table.number, section: table.section ?? null } : null,
    orderMode: o.orderMode ?? null,
    platform: o.channel && DELIVERY_PLATFORM_IDS.has(o.channel) ? o.channel : null,
    guests: o.guests ?? null,
    items,
    payments: (o.posPayments ?? []).map((p) => ({ method: p.method, amount: p.amount, reference: p.reference ?? null })),
    paymentMethod: o.payment?.method ?? null,
    discounts: (o.discountAmount ?? 0) + items.reduce((s, i) => s + (i.discount?.amount ?? 0), 0),
    total: o.total,
    voided: o.voided ? { at: o.voided.at, reason: o.voided.reason } : null,
    refunds: (o.posRefunds ?? []).map((r) => ({
      id: r.refundId,
      at: r.at,
      reason: r.reason,
      note: r.note ?? null,
      amount: r.amount,
      lines: r.lines.map((l) => ({ name: l.name, quantity: l.quantity, amount: l.amount })),
      parts: r.parts.map((p) => ({ method: p.method, amount: p.amount })),
      creditNote: r.creditNote?.kind ?? null,
    })),
    chargedInPos: o.source === 'pos' && Boolean(o.posPayments?.length),
  }
}
