import mongoose from 'mongoose'
import Order from '@/models/Order'
import Menu from '@/models/Menu'
import Location from '@/models/Location'
import { DEFAULT_TIMEZONE, getDayAndMidnightInTimezone, getTodayStrInTimezone } from '@/lib/restaurant-time'

// ============================================================================
// Métricas de ventas — fuente única (Fase G, 2026-10)
// ============================================================================
// Pedido 24/10: «el POS debe calcular todas las ventas, siempre separado y
// ordenado por canal, sin generar confusiones». Antes el POS sumaba su caché
// local (200 órdenes: semana y mes incompletos) y el SaaS sumaba todo junto.
// Esta función es LA regla para los dos lados.
//
// CANAL (derivado de cada venta, sin migrar datos viejos):
//   · salon      — venta del POS con mesa
//   · mostrador  — venta del POS sin mesa
//   · app        — pedido online de la App TakeasyGO (SaaS)
//   · delivery   — app de delivery integrada (channel = plataforma)
// Un comercio puede tener solo POS, solo SaaS o los dos: cada canal aparece
// con lo que tenga (los vacíos dan 0) y los totales nunca mezclan sin
// mostrar el desglose.
//
// QUÉ ES UNA VENTA (facturado):
//   · POS: cobrada (tiene posPayments), no anulada, no cancelada.
//   · Online: misma regla que Reportes — sin canceladas, sin awaiting_payment
//     y sin pagos rechazados/cancelados.
//   Las anuladas se informan aparte (cantidad y monto), no suman ingresos.
//
// COMENSALES (KPI obligatorio del POS): Order.guests, que la ruta copia de la
// mesa a su primera ronda. Ticket por comensal = ingresos de Salón ÷
// comensales de Salón (Mostrador y App no tienen comensales).
// ============================================================================

export type SaleChannel = 'salon' | 'mostrador' | 'app' | 'delivery'
export const SALE_CHANNELS: SaleChannel[] = ['salon', 'mostrador', 'app', 'delivery']
export const DELIVERY_PLATFORM_IDS = new Set(['pedidosya', 'rappi', 'uber_eats', 'didi_food'])

export interface MetricOrder {
  _id?: unknown
  source?: string | null
  posTableId?: string | null
  channel?: string | null
  status: string
  total: number
  discountAmount?: number | null
  guests?: number | null
  createdAt: Date
  payment?: { method?: string | null; status?: string | null } | null
  posPayments?: { method: string; amount: number }[] | null
  voided?: { at: Date } | null
  posRefunds?: { parts: { method: string; amount: number }[] }[] | null
  items?: {
    menuItemId?: unknown
    name: string
    categoryName?: string | null
    quantity: number
    subtotal: number
    posDiscount?: { amountCents?: number } | null
    itemType?: string | null
    comboId?: string | null
    comboInstanceId?: string | null
    comboComponent?: boolean | null
  }[]
  itemVoids?: { quantity: number; unitPrice: number; wasted: boolean }[] | null
  /** Mesa anulada sin cobrar (19/11/2026): una entrada por ronda. */
  tableVoid?: { amount: number; wasted: boolean; voidId: string } | null
}

export interface ChannelMetrics {
  sales: number
  revenue: number
  avgTicket: number
  guests: number
}

export interface SalesMetrics {
  totals: ChannelMetrics & {
    perGuest: number
    discounts: number
    voided: { count: number; amount: number }
    itemVoids: { count: number; amount: number; wasteAmount: number }
    /** Mesas anuladas sin cobrar: cuántas mesas, importe y lo que fue a merma. */
    tableVoids: { count: number; amount: number; wasteAmount: number }
  }
  byChannel: Record<SaleChannel, ChannelMetrics>
  byPayment: { method: string; amount: number; count: number }[]
  byCategory: { category: string; quantity: number; revenue: number }[]
  byHour: { hour: number; sales: number; revenue: number }[]
  topProducts: { name: string; quantity: number; revenue: number }[]
  byCombo: ComboMetric[]
  /** Facturación por día (YYYY-MM-DD en la zona de la sede). Tablero del grupo. */
  byDay: { date: string; sales: number; revenue: number }[]
  /** Facturación por día de semana (0 = domingo) × hora. Mapa de horas pico. */
  byWeekdayHour: number[][]
  /** Margen: ventas de platos con receta y su costo teórico (centavos). */
  cost: { costedRevenue: number; cogs: number }
}

export interface ComboMetric {
  comboId: string
  name: string
  quantity: number
  revenue: number
  avgTicket: number
  components: { name: string; quantity: number }[]
}

/**
 * Ventas por combo. El dinero vive en la línea padre; los platos solo suman
 * cantidad (no hay reparto proporcional del precio).
 */
export function computeComboMetrics(orders: Pick<MetricOrder, 'items'>[]): ComboMetric[] {
  const combos = new Map<string, { name: string; quantity: number; revenue: number; components: Map<string, number> }>()
  const entry = (id: string, name: string) => {
    let c = combos.get(id)
    if (!c) {
      c = { name, quantity: 0, revenue: 0, components: new Map() }
      combos.set(id, c)
    }
    return c
  }
  for (const order of orders) {
    for (const item of order.items ?? []) {
      if (!item.comboId) continue
      if (item.comboComponent) {
        const c = entry(item.comboId, item.name)
        c.components.set(item.name, (c.components.get(item.name) ?? 0) + item.quantity)
      } else if (item.itemType === 'combo') {
        const c = entry(item.comboId, item.name)
        c.name = item.name
        c.quantity += item.quantity
        c.revenue += item.subtotal
      }
    }
  }
  return [...combos.entries()]
    .map(([comboId, c]) => ({
      comboId,
      name: c.name,
      quantity: c.quantity,
      revenue: c.revenue,
      avgTicket: c.quantity > 0 ? Math.round(c.revenue / c.quantity) : 0,
      components: [...c.components.entries()].map(([name, quantity]) => ({ name, quantity })).sort((a, b) => b.quantity - a.quantity),
    }))
    .sort((a, b) => b.revenue - a.revenue)
}

/**
 * Cobro por medio NETO de devoluciones parciales (29/11/2026): lo devuelto en
 * cada medio se descuenta de sus partes. Pura.
 */
export function netPaymentsByMethod(
  parts: readonly { method: string; amount: number }[],
  refunds: readonly { parts: { method: string; amount: number }[] }[] | null | undefined
): { method: string; amount: number }[] {
  const refunded = new Map<string, number>()
  for (const r of refunds ?? []) for (const p of r.parts) refunded.set(p.method, (refunded.get(p.method) ?? 0) + p.amount)
  return parts
    .map((p) => {
      const pending = refunded.get(p.method) ?? 0
      const take = Math.min(pending, p.amount)
      refunded.set(p.method, pending - take)
      return { method: p.method, amount: p.amount - take }
    })
    .filter((p) => p.amount > 0)
}

export function saleChannelOf(order: Pick<MetricOrder, 'source' | 'posTableId' | 'channel'>): SaleChannel {
  if (order.channel && DELIVERY_PLATFORM_IDS.has(order.channel)) return 'delivery'
  if (order.source === 'pos') return order.posTableId ? 'salon' : 'mostrador'
  return 'app'
}

/** ¿Cuenta como venta facturada? (anuladas: aparte). */
export function isBilledSale(order: MetricOrder): boolean {
  if (order.status === 'cancelled') return false
  if (order.source === 'pos') return Boolean(order.posPayments?.length)
  if (order.status === 'awaiting_payment') return false
  return !['rejected', 'cancelled'].includes(order.payment?.status ?? '')
}

function emptyChannel(): ChannelMetrics {
  return { sales: 0, revenue: 0, avgTicket: 0, guests: 0 }
}

function dayIn(date: Date, timezone: string): string {
  return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: timezone }).format(date)
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
function weekdayIn(date: Date, timezone: string): number {
  return WEEKDAYS.indexOf(new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: timezone }).format(date))
}

function hourIn(date: Date, timezone: string): number {
  const h = new Intl.DateTimeFormat('es-AR', { hour: '2-digit', hour12: false, timeZone: timezone }).format(date)
  return Number(h) % 24
}

/** Cálculo puro sobre órdenes ya filtradas por sede y fecha. */
export function computeSalesMetrics(
  orders: MetricOrder[],
  opts: { timezone?: string; categoryByItem?: Map<string, string>; productLimit?: number; costByItem?: Map<string, number> } = {}
): SalesMetrics {
  const tz = opts.timezone || DEFAULT_TIMEZONE
  const byChannel = Object.fromEntries(SALE_CHANNELS.map((c) => [c, emptyChannel()])) as Record<SaleChannel, ChannelMetrics>
  const payments = new Map<string, { amount: number; count: number }>()
  const categories = new Map<string, { quantity: number; revenue: number }>()
  const products = new Map<string, { quantity: number; revenue: number }>()
  const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, sales: 0, revenue: 0 }))
  const days = new Map<string, { sales: number; revenue: number }>()
  const weekdayHour = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0))
  const cost = { costedRevenue: 0, cogs: 0 }
  let discounts = 0
  const voided = { count: 0, amount: 0 }
  const itemVoids = { count: 0, amount: 0, wasteAmount: 0 }
  const tableVoids = { count: 0, amount: 0, wasteAmount: 0 }
  const tableVoidIds = new Set<string>()

  for (const order of orders) {
    if (order.tableVoid) {
      if (!tableVoidIds.has(order.tableVoid.voidId)) {
        tableVoidIds.add(order.tableVoid.voidId)
        tableVoids.count++
      }
      tableVoids.amount += order.tableVoid.amount
      if (order.tableVoid.wasted) tableVoids.wasteAmount += order.tableVoid.amount
    }
    for (const v of order.itemVoids ?? []) {
      itemVoids.count += v.quantity
      itemVoids.amount += v.quantity * v.unitPrice
      if (v.wasted) itemVoids.wasteAmount += v.quantity * v.unitPrice
    }
    if (order.voided) {
      if (order.status !== 'cancelled') { voided.count++; voided.amount += order.total }
      continue
    }
    if (!isBilledSale(order)) continue

    const channel = saleChannelOf(order)
    const c = byChannel[channel]
    c.sales++
    c.revenue += order.total
    if (channel === 'salon' && order.guests) c.guests += order.guests

    // 29/11/2026: cobro NETO de devoluciones parciales (suma = total de la venta).
    const methods = order.posPayments?.length
      ? netPaymentsByMethod(order.posPayments, order.posRefunds)
      : [{ method: order.payment?.method ?? 'otro', amount: order.total }]
    for (const p of methods) {
      const cur = payments.get(p.method) ?? { amount: 0, count: 0 }
      cur.amount += p.amount
      cur.count++
      payments.set(p.method, cur)
    }

    discounts += order.discountAmount ?? 0
    for (const item of order.items ?? []) {
      discounts += item.posDiscount?.amountCents ?? 0
      const category =
        item.categoryName ||
        (item.menuItemId ? opts.categoryByItem?.get(String(item.menuItemId)) : undefined) ||
        'Sin categoría'
      const cat = categories.get(category) ?? { quantity: 0, revenue: 0 }
      cat.quantity += item.quantity
      cat.revenue += item.subtotal
      categories.set(category, cat)
      const prod = products.get(item.name) ?? { quantity: 0, revenue: 0 }
      prod.quantity += item.quantity
      prod.revenue += item.subtotal
      products.set(item.name, prod)
      const unitCost = item.menuItemId ? opts.costByItem?.get(String(item.menuItemId)) : undefined
      if (unitCost && item.subtotal > 0) {
        cost.costedRevenue += item.subtotal
        cost.cogs += unitCost * item.quantity
      }
    }

    const at = new Date(order.createdAt)
    const hourOf = hourIn(at, tz)
    const h = hours[hourOf]
    h.sales++
    h.revenue += order.total
    const dayKey = dayIn(at, tz)
    const d = days.get(dayKey) ?? { sales: 0, revenue: 0 }
    d.sales++
    d.revenue += order.total
    days.set(dayKey, d)
    const wd = weekdayIn(at, tz)
    if (wd >= 0) weekdayHour[wd][hourOf] += order.total
  }

  for (const c of Object.values(byChannel)) c.avgTicket = c.sales ? Math.round(c.revenue / c.sales) : 0
  const sales = SALE_CHANNELS.reduce((s, k) => s + byChannel[k].sales, 0)
  const revenue = SALE_CHANNELS.reduce((s, k) => s + byChannel[k].revenue, 0)
  const guests = byChannel.salon.guests

  return {
    totals: {
      sales,
      revenue,
      avgTicket: sales ? Math.round(revenue / sales) : 0,
      guests,
      perGuest: guests ? Math.round(byChannel.salon.revenue / guests) : 0,
      discounts,
      voided,
      itemVoids,
      tableVoids,
    },
    byChannel,
    byPayment: [...payments.entries()].map(([method, v]) => ({ method, ...v })).sort((a, b) => b.amount - a.amount),
    byCategory: [...categories.entries()].map(([category, v]) => ({ category, ...v })).sort((a, b) => b.revenue - a.revenue),
    byHour: hours,
    byCombo: computeComboMetrics(orders.filter(isBilledSale)),
    topProducts: [...products.entries()].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.quantity - a.quantity).slice(0, opts.productLimit ?? 10),
    byDay: [...days.entries()].map(([date, v]) => ({ date, ...v })).sort((a, b) => a.date.localeCompare(b.date)),
    byWeekdayHour: weekdayHour,
    cost,
  }
}

export interface SalesRange {
  /** YYYY-MM-DD inclusive, en la zona de la sede. */
  from: string
  to: string
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export function assertRange(range: Partial<SalesRange>, timezone: string): SalesRange {
  const today = getTodayStrInTimezone(timezone)
  const from = range.from && DATE_RE.test(range.from) ? range.from : today
  const to = range.to && DATE_RE.test(range.to) ? range.to : from
  if (to < from) throw new Error('El rango de fechas es inválido')
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000
  if (days > 366) throw new Error('El rango máximo es de un año')
  return { from, to }
}

function nextDay(date: string): string {
  const d = new Date(`${date}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

const METRIC_FIELDS =
  'source posTableId channel status total discountAmount guests createdAt payment.method payment.status posPayments voided posRefunds.parts ' +
  'items.menuItemId items.name items.categoryName items.quantity items.subtotal items.posDiscount.amountCents items.itemType items.comboId items.comboComponent itemVoids tableVoid.amount tableVoid.wasted tableVoid.voidId'

/**
 * Carga y calcula las métricas de una sede para un rango de días (zona de la
 * sede). Acotado SIEMPRE por tenant + sede.
 */
export async function loadSalesMetrics(
  tenantId: string,
  locationId: string,
  range: Partial<SalesRange>,
  opts: {
    /** Corta el último día a esta hora (comparar «hoy hasta ahora» con la semana pasada). */
    endAt?: Date
    productLimit?: number
    costByItem?: Map<string, number>
  } = {}
): Promise<{ range: SalesRange; timezone: string; metrics: SalesMetrics }> {
  const location = await Location.findOne({ _id: locationId, tenantId }).select('timezone').lean<{ timezone?: string }>()
  const timezone = location?.timezone || DEFAULT_TIMEZONE
  const r = assertRange(range, timezone)
  const start = getDayAndMidnightInTimezone(r.from, timezone).date
  const dayEnd = getDayAndMidnightInTimezone(nextDay(r.to), timezone).date
  const end = opts.endAt && opts.endAt < dayEnd ? opts.endAt : dayEnd

  const [orders, menus] = await Promise.all([
    Order.find({
      tenantId: new mongoose.Types.ObjectId(tenantId),
      locationId: new mongoose.Types.ObjectId(locationId),
      createdAt: { $gte: start, $lt: end },
      deletedAt: null,
    })
      .select(METRIC_FIELDS)
      .lean<MetricOrder[]>(),
    Menu.find({ tenantId, locationId })
      .select('categories.name categories.items._id categories.subcategories.items._id')
      .lean<{ categories?: { name?: string; items?: { _id: unknown }[]; subcategories?: { items?: { _id: unknown }[] }[] }[] }[]>(),
  ])

  // Categoría vigente por plato: completa las ventas viejas del POS que se
  // guardaron sin categoría.
  const categoryByItem = new Map<string, string>()
  for (const menu of menus) {
    for (const cat of menu.categories ?? []) {
      for (const it of [...(cat.items ?? []), ...(cat.subcategories ?? []).flatMap((s) => s.items ?? [])]) {
        categoryByItem.set(String(it._id), cat.name ?? 'Sin categoría')
      }
    }
  }

  return { range: r, timezone, metrics: computeSalesMetrics(orders, { timezone, categoryByItem, productLimit: opts.productLimit, costByItem: opts.costByItem }) }
}

/**
 * Suma las métricas de varias sedes (dashboard del SaaS, «Hoy por canal»).
 * Solo totales y canales; los tickets se recalculan sobre la suma.
 */
export function mergeChannelTotals(list: SalesMetrics[]): Pick<SalesMetrics, 'byChannel'> & { totals: ChannelMetrics & { perGuest: number } } {
  const byChannel = Object.fromEntries(SALE_CHANNELS.map((c) => [c, emptyChannel()])) as Record<SaleChannel, ChannelMetrics>
  for (const m of list) {
    for (const c of SALE_CHANNELS) {
      byChannel[c].sales += m.byChannel[c].sales
      byChannel[c].revenue += m.byChannel[c].revenue
      byChannel[c].guests += m.byChannel[c].guests
    }
  }
  for (const c of SALE_CHANNELS) byChannel[c].avgTicket = byChannel[c].sales ? Math.round(byChannel[c].revenue / byChannel[c].sales) : 0
  const sales = SALE_CHANNELS.reduce((s, c) => s + byChannel[c].sales, 0)
  const revenue = SALE_CHANNELS.reduce((s, c) => s + byChannel[c].revenue, 0)
  const guests = byChannel.salon.guests
  return {
    byChannel,
    totals: { sales, revenue, avgTicket: sales ? Math.round(revenue / sales) : 0, guests, perGuest: guests ? Math.round(byChannel.salon.revenue / guests) : 0 },
  }
}
