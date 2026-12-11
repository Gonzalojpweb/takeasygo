import mongoose from 'mongoose'
import StoreRedemption from '@/models/StoreRedemption'
import StoreItem from '@/models/StoreItem'
import LoyaltyMember from '@/models/LoyaltyMember'
import Location from '@/models/Location'
import Tenant from '@/models/Tenant'
import Order from '@/models/Order'
import PreClosePrintJob from '@/models/PreClosePrintJob'
import { encrypt, safeDecrypt } from '@/lib/crypto'
import { printerForDocument } from '@/lib/printers/select'
import { escPosFromLines } from '@/lib/cash/z-ticket'
import { sendWhatsApp } from '@/lib/whatsapp'
import { generateOrderNumber } from '@/lib/orderNumber'
import { toSaasOrder, type PosOrderInput } from '@/lib/pos-online/orderMapper'
import { printRolesForLocation, withPrintRoles } from '@/lib/pos-online/printRoles'
import { withCatalogLines } from '@/lib/pos-online/catalogLines'
import { loadPosCatalog } from '@/lib/pos-online/catalogPrices'
import { tenantUsesCatalog } from '@/lib/catalog/usage'
import { codeRedemptionLine, preparePosRewards, rewardLineShape } from './pos-rewards'
import { loadLocationMenu, resolveRewardDelivery } from './reward-delivery'
import { expiryAfterArrival, newRedemptionSecret, phoneLast4, redemptionDynamicCode, redemptionPayload, redemptionRef } from './redemption-code'
import type { TicketLine } from '@takeasygo/business/escpos'

// ============================================================================
// Canje sin compra: solicitud → llegada → validación → entrega (10/12/2026)
// ============================================================================
// 1. El cliente canjea en la app (puntos descontados en el servidor, sede
//    elegida) → etapa «saved».
// 2. Marca «Ya estoy en el local» → etapa «arrived»: vence en
//    max(vencimiento, llegada + 2 h), sale el TICKET DE CANJE por la impresora
//    de caja, se avisa por WhatsApp a la sede (si el superadmin lo activó) y
//    aparece arriba de todo en la bandeja «Canjes» del POS.
// 3. Validación: la caja escanea el QR dinámico del cliente → venta de
//    mostrador a $0 con la línea «CANJE» (comanda de cocina + inventario).
//    Con redemptionKitchenMode 'on_arrival' esa venta la crea el servidor
//    apenas el cliente llega (la comanda sale sola).
// 4. Entrega: la caja cierra la venta (cobro $0 → entregada).
// Regla de oro contra el fraude: se entrega solo lo que aparece en el POS.
// ============================================================================

const TZ_DEFAULT = 'America/Argentina/Buenos_Aires'
const STANDALONE = { $or: [{ source: 'standalone' }, { source: null, orderId: null }] }
/** Una sede recibe como mucho un WhatsApp de canjes cada 2 minutos (los demás se agrupan). */
const WHATSAPP_WINDOW_MS = 2 * 60 * 1000

type Oid = mongoose.Types.ObjectId

interface RedemptionDoc {
  _id: Oid
  tenantId: Oid
  memberId: Oid
  storeItemId: Oid
  status: string
  source?: string | null
  redemptionCode: string
  pointsUsed: number
  locationId?: Oid | null
  orderId?: Oid | null
  expiresAt?: Date | null
  claimedAt?: Date | null
  createdAt: Date
  fulfillment?: { stage?: 'saved' | 'arrived'; arrivedAt?: Date | null; notifiedAt?: Date | null; ticketQueuedAt?: Date | null; acceptedBy?: string | null; acceptedVia?: string | null; acceptedAt?: Date | null } | null
}

export class RedemptionFlowError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

function hhmm(date: Date, timezone?: string): string {
  return new Intl.DateTimeFormat('es-AR', { hour: '2-digit', minute: '2-digit', timeZone: timezone || TZ_DEFAULT }).format(date)
}

/** «Juan Pérez» → «Juan P.» (el ticket y el WhatsApp no llevan el apellido completo). */
export function shortName(name: string | null | undefined): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'Cliente'
  return parts.length === 1 ? parts[0] : `${parts[0]} ${parts[parts.length - 1][0]}.`
}

/** Líneas del ticket de canje que sale en caja cuando el cliente llega. */
export function redemptionTicketLines(input: {
  locationName: string
  memberName: string
  phoneLast4: string | null
  rewardName: string
  deliverLine: string | null
  arrivedAt: Date
  timezone?: string
  codeHint: string
  kitchenAuto: boolean
}): TicketLine[] {
  return [
    { text: 'CANJE DEL CLUB', bold: true, center: true, large: true },
    { text: input.locationName, center: true },
    { text: '' },
    { text: `Cliente: ${input.memberName}`, bold: true },
    ...(input.phoneLast4 ? [{ text: `Celular: termina en ${input.phoneLast4}` }] : []),
    { text: `Premio: ${input.rewardName}`, bold: true },
    ...(input.deliverLine ? [{ text: `Entregar: ${input.deliverLine}` }] : []),
    { text: `Llegó: ${hhmm(input.arrivedAt, input.timezone)}` },
    { text: `Código: ...${input.codeHint}` },
    { text: '' },
    { text: input.kitchenAuto ? 'La comanda ya salió a cocina.' : 'Validá el QR del cliente en el POS > Canjes.' },
    { text: 'Sin validar en el POS no se entrega.', bold: true },
    { text: '' },
  ]
}

/** Texto del WhatsApp a la sede: uno o un resumen si llegaron varios juntos. */
export function redemptionWhatsappText(locationName: string, arrivals: Array<{ memberName: string; rewardName: string; at: string }>): string {
  if (arrivals.length === 1) {
    const a = arrivals[0]
    return `🎁 Canje del Club · ${locationName}\n${a.memberName} está en el local para retirar «${a.rewardName}» (llegó ${a.at}).\nValidalo en el POS > Canjes escaneando su QR.`
  }
  const list = arrivals.slice(0, 6).map((a) => `• ${a.memberName}: «${a.rewardName}» (${a.at})`).join('\n')
  const more = arrivals.length > 6 ? `\n… y ${arrivals.length - 6} más` : ''
  return `🎁 ${arrivals.length} canjes del Club en ${locationName}\n${list}${more}\nValidalos en el POS > Canjes escaneando el QR de cada cliente.`
}

// ── Crear el canje: sede obligatoria y producto disponible ────────────────

/** Sede del canje: la elegida (activa) o, si el comercio tiene una sola, esa. */
export async function resolveRedemptionLocation(tenantId: Oid, raw: unknown): Promise<Oid> {
  if (typeof raw === 'string' && mongoose.isValidObjectId(raw)) {
    const loc = await Location.findOne({ _id: raw, tenantId, isActive: true }).select('_id').lean<{ _id: Oid }>()
    if (!loc) throw new RedemptionFlowError(400, 'La sede elegida no está disponible')
    return loc._id
  }
  const all = await Location.find({ tenantId, isActive: true }).select('_id').limit(2).lean<{ _id: Oid }[]>()
  if (all.length === 1) return all[0]._id
  throw new RedemptionFlowError(400, 'Elegí en qué sede vas a retirar el premio')
}

/** Si el premio entrega un producto, tiene que estar disponible hoy en esa sede. */
export async function assertRewardAvailableAt(tenantId: Oid, locationId: Oid, item: { name: string; delivers?: unknown }): Promise<void> {
  const delivery = resolveRewardDelivery(item.delivers as never, await loadLocationMenu(String(tenantId), String(locationId)))
  if (delivery.kind === 'missing' || (delivery.kind === 'item' && !delivery.available)) {
    throw new RedemptionFlowError(409, `«${item.name}» no está disponible hoy en esa sede`)
  }
}

/** Campos nuevos de un canje sin compra recién creado. */
export function newStandaloneFields(arrived: boolean, now = new Date()) {
  return {
    qrSecretEnc: encrypt(newRedemptionSecret()),
    fulfillment: arrived ? { stage: 'arrived' as const, arrivedAt: now } : { stage: 'saved' as const },
  }
}

// ── Llegada del cliente ───────────────────────────────────────────────────

/**
 * «Ya estoy en el local». Idempotente: si ya llegó devuelve el mismo canje
 * sin repetir ticket ni WhatsApp. Lanza RedemptionFlowError con el motivo.
 */
export async function markRedemptionArrived(params: { tenantId: Oid; memberId: string; redemptionId: string; locationId?: unknown }): Promise<{ redemption: RedemptionDoc; already: boolean }> {
  if (!mongoose.isValidObjectId(params.redemptionId)) throw new RedemptionFlowError(404, 'Canje no encontrado')
  const current = await StoreRedemption.findOne({ _id: params.redemptionId, tenantId: params.tenantId, memberId: params.memberId, ...STANDALONE })
    .lean<RedemptionDoc>()
  if (!current) throw new RedemptionFlowError(404, 'Canje no encontrado')
  if (current.status !== 'pending') throw new RedemptionFlowError(409, current.status === 'claimed' ? 'Este canje ya se validó en el local' : 'Este canje ya no está vigente')
  const now = new Date()
  if (current.expiresAt && current.expiresAt <= now) throw new RedemptionFlowError(410, 'El canje venció: los puntos vuelven a tu cuenta')
  if (current.fulfillment?.stage === 'arrived') return { redemption: current, already: true }

  const locationId = current.locationId ?? await resolveRedemptionLocation(params.tenantId, params.locationId)
  const fulfillment = { ...(current.fulfillment ?? {}), stage: 'arrived' as const, arrivedAt: now }
  const updated = await StoreRedemption.findOneAndUpdate(
    { _id: current._id, status: 'pending', 'fulfillment.stage': { $ne: 'arrived' } },
    { $set: { fulfillment, locationId, expiresAt: expiryAfterArrival(current.expiresAt, now) } },
    { new: true }
  ).lean<RedemptionDoc>()
  if (!updated) {
    const again = await StoreRedemption.findById(current._id).lean<RedemptionDoc>()
    if (again?.status === 'pending' && again.fulfillment?.stage === 'arrived') return { redemption: again, already: true }
    throw new RedemptionFlowError(409, 'El canje cambió: actualizá la pantalla')
  }
  return { redemption: updated, already: false }
}

/**
 * Efectos de la llegada (después de guardar): ticket en caja, WhatsApp y,
 * con comanda automática, la venta a $0. Nunca tira: cada efecto se registra
 * por separado y un fallo no frena a los otros.
 */
export async function onRedemptionArrived(redemption: RedemptionDoc): Promise<{ ticket: boolean; whatsapp: boolean; autoOrder: boolean }> {
  const out = { ticket: false, whatsapp: false, autoOrder: false }
  if (!redemption.locationId) return out
  const [tenant, location, member, item] = await Promise.all([
    Tenant.findById(redemption.tenantId).select('name slug store.redemptionKitchenMode features.whatsappRedemptionNotify notifications.whatsappPhone').lean<any>(),
    Location.findById(redemption.locationId).select('name timezone settings.whatsappPhone').lean<any>(),
    LoyaltyMember.findById(redemption.memberId).select('name phone').lean<{ name?: string; phone?: string }>(),
    StoreItem.findById(redemption.storeItemId).select('name delivers').lean<any>(),
  ])
  if (!tenant || !location || !item) return out
  const kitchenAuto = tenant.store?.redemptionKitchenMode === 'on_arrival'
  const ctx = { tenantId: String(redemption.tenantId), locationId: String(redemption.locationId) }
  const lineInfo = await codeRedemptionLine(ctx, redemption.storeItemId).catch(() => null)
  const deliverLine = lineInfo?.line.productId ? `${lineInfo.line.quantity} x ${lineInfo.line.name}` : null
  const arrivedAt = redemption.fulfillment?.arrivedAt ?? new Date()

  if (kitchenAuto) {
    try {
      out.autoOrder = await createRedemptionOrder({ redemption, tenantSlug: tenant.slug, memberName: member?.name ?? '' })
    } catch (err) {
      console.error('[club/canje] no se pudo crear la venta automática del canje:', err)
    }
  }

  try {
    out.ticket = await enqueueRedemptionTicket({
      tenantId: redemption.tenantId,
      locationId: redemption.locationId,
      redemptionId: redemption._id,
      lines: redemptionTicketLines({
        locationName: location.name ?? tenant.name,
        memberName: shortName(member?.name),
        phoneLast4: phoneLast4(safeDecrypt(member?.phone ?? '')),
        rewardName: item.name,
        deliverLine,
        arrivedAt,
        timezone: location.timezone,
        codeHint: redemptionRef(redemption.redemptionCode).slice(-4),
        kitchenAuto: out.autoOrder,
      }),
    })
  } catch (err) {
    console.error('[club/canje] no se pudo encolar el ticket de canje:', err)
  }

  try {
    out.whatsapp = await notifyArrivalWhatsapp({ tenant, location, redemptionId: redemption._id, locationId: redemption.locationId })
  } catch (err) {
    console.error('[club/canje] no se pudo avisar por WhatsApp:', err)
  }
  return out
}

async function enqueueRedemptionTicket(input: { tenantId: Oid; locationId: Oid; redemptionId: Oid; lines: TicketLine[] }): Promise<boolean> {
  const printer = (await printerForDocument(input.tenantId, input.locationId, 'ticket'))
    ?? (await printerForDocument(input.tenantId, input.locationId, 'precuenta'))
  if (!printer) return false
  const wide = printer.paperWidth === 80 || printer.paperWidth >= 576
  try {
    await PreClosePrintJob.create({
      kind: 'other',
      tenantId: input.tenantId,
      locationId: input.locationId,
      printerName: printer.name,
      connectionType: printer.connectionType,
      ip: printer.ip,
      port: printer.port,
      paperWidth: wide ? 80 : 58,
      data: escPosFromLines(input.lines),
      status: 'pending',
      dedupeKey: `canje-llegada:${input.redemptionId}`,
    })
  } catch (err) {
    if ((err as { code?: number })?.code === 11000) return true // ya encolado
    throw err
  }
  await StoreRedemption.updateOne({ _id: input.redemptionId }, { $set: { 'fulfillment.ticketQueuedAt': new Date() } })
  return true
}

async function notifyArrivalWhatsapp(input: { tenant: any; location: any; redemptionId: Oid; locationId: Oid }): Promise<boolean> {
  if (input.tenant.features?.whatsappRedemptionNotify !== true) return false
  const phone = (input.location.settings?.whatsappPhone || input.tenant.notifications?.whatsappPhone || '').trim()
  if (!phone || !process.env.WHAPI_TOKEN) return false
  const now = Date.now()
  // Ventana por sede: si hace menos de 2 min salió un aviso, este se agrupa
  // en el próximo (la bandeja del POS y el ticket ya lo muestran).
  const recent = await StoreRedemption.exists({ tenantId: input.tenant._id, locationId: input.locationId, 'fulfillment.notifiedAt': { $gte: new Date(now - WHATSAPP_WINDOW_MS) } })
  if (recent) return false
  const pending = await StoreRedemption.find({
    tenantId: input.tenant._id,
    locationId: input.locationId,
    status: 'pending',
    'fulfillment.stage': 'arrived',
    'fulfillment.notifiedAt': null,
    'fulfillment.arrivedAt': { $gte: new Date(now - 30 * 60 * 1000) },
  }).sort({ 'fulfillment.arrivedAt': 1 }).limit(20).select('memberId storeItemId fulfillment').lean<RedemptionDoc[]>()
  if (pending.length === 0) return false
  const [members, items] = await Promise.all([
    LoyaltyMember.find({ _id: { $in: pending.map((p) => p.memberId) } }).select('name').lean<{ _id: Oid; name?: string }[]>(),
    StoreItem.find({ _id: { $in: pending.map((p) => p.storeItemId) } }).select('name').lean<{ _id: Oid; name: string }[]>(),
  ])
  const nameOf = new Map(members.map((m) => [String(m._id), shortName(m.name)]))
  const itemOf = new Map(items.map((i) => [String(i._id), i.name]))
  const text = redemptionWhatsappText(input.location.name ?? input.tenant.name, pending.map((p) => ({
    memberName: nameOf.get(String(p.memberId)) ?? 'Cliente',
    rewardName: itemOf.get(String(p.storeItemId)) ?? 'Premio',
    at: hhmm(p.fulfillment?.arrivedAt ?? new Date(), input.location.timezone),
  })))
  await StoreRedemption.updateMany({ _id: { $in: pending.map((p) => p._id) } }, { $set: { 'fulfillment.notifiedAt': new Date() } })
  await sendWhatsApp(phone, text)
  return true
}

// ── Venta a $0 creada por el servidor (comanda automática) ────────────────

/**
 * Crea la venta de mostrador a $0 con la línea «CANJE» del canje (posId
 * determinístico: `canje-<id>`, un reintento no duplica). Imprime la comanda
 * y descuenta inventario como cualquier venta confirmada del POS.
 */
export async function createRedemptionOrder(params: { redemption: RedemptionDoc; tenantSlug: string; memberName: string }): Promise<boolean> {
  const { redemption } = params
  if (!redemption.locationId) return false
  const tenantId = String(redemption.tenantId)
  const locationId = String(redemption.locationId)
  const posId = `canje-${redemption._id}`
  if (await Order.exists({ tenantId: redemption.tenantId, posId })) return true

  const item = await StoreItem.findOne({ _id: redemption.storeItemId, tenantId: redemption.tenantId }).select('name delivers').lean<any>()
  if (!item) return false
  const menu = await loadLocationMenu(tenantId, locationId)
  const delivery = resolveRewardDelivery(item.delivers, menu)
  if (delivery.kind === 'missing' || (delivery.kind === 'item' && !delivery.available)) return false
  const line = rewardLineShape(item, delivery.kind === 'item' ? delivery : null)

  const input: PosOrderInput = {
    id: posId,
    status: 'confirmed',
    notes: `Canje del Club · ${shortName(params.memberName)}`,
    items: [{ productId: line.productId, name: line.name, quantity: line.quantity, unitPrice: 0, total: 0, reward: { redemptionId: String(redemption._id), code: redemption.redemptionCode } }],
  }
  const draft = toSaasOrder(input, { tenantId, locationId, tenantSlug: params.tenantSlug }) as any
  draft.customer.name = shortName(params.memberName)
  withPrintRoles(draft.items, await printRolesForLocation(tenantId, locationId))
  const orderId = new mongoose.Types.ObjectId()
  const rewards = await preparePosRewards({ tenantId, locationId }, { lines: draft.items, inputs: [{ redemptionId: String(redemption._id), code: redemption.redemptionCode }], orderId, auto: true })
  draft._id = orderId
  if (await tenantUsesCatalog(tenantId)) withCatalogLines(draft.items, await loadPosCatalog(tenantId, locationId))

  let created
  try {
    try {
      created = await Order.create(draft)
    } catch (error) {
      if ((error as { code?: number; keyPattern?: Record<string, unknown> })?.code === 11000 && (error as any).keyPattern?.orderNumber) {
        draft.orderNumber = generateOrderNumber(params.tenantSlug)
        created = await Order.create(draft)
      } else {
        throw error
      }
    }
  } catch (error) {
    if (rewards) await rewards.rollback().catch((e) => console.error('[club/canje] rollback falló:', e))
    if ((error as { code?: number })?.code === 11000) return true // carrera: otra llamada la creó
    throw error
  }
  const { onOrderConfirmed } = await import('@/lib/printing')
  await onOrderConfirmed(created)
  return true
}

// ── Bandeja «Canjes» del POS ──────────────────────────────────────────────

export interface PosRedemptionRequest {
  id: string
  item: string
  memberName: string
  phoneLast4: string | null
  stage: 'saved' | 'arrived' | 'preparing'
  arrivedAt: string | null
  createdAt: string
  expiresAt: string | null
  /** Línea «CANJE» para cargarlo en la venta (null = el premio se borró). */
  line: { name: string; quantity: number; productId: string } | null
  available: boolean
  codeHint: string
  /** Venta del canje ya validado (para cerrarla al entregar). */
  order: { posId: string; orderNumber: string; status: string } | null
  acceptedVia: string | null
}

type InboxOrder = { _id: Oid; posId?: string; orderNumber: string; status: string }
type MemberOrder = { _id: Oid; orderNumber: string; status: string; updatedAt: Date }
type NamedLocation = { _id: Oid; name: string }

export async function posRedemptionInbox(ctx: { tenantId: string; locationId: string }) {
  const tenantId = new mongoose.Types.ObjectId(ctx.tenantId)
  const locationId = new mongoose.Types.ObjectId(ctx.locationId)
  const now = new Date()
  const since = new Date(now.getTime() - 12 * 60 * 60 * 1000)
  const [tenant, docs] = await Promise.all([
    Tenant.findById(tenantId).select('store.redemptionKitchenMode store.enabled').lean<any>(),
    StoreRedemption.find({
      tenantId,
      $and: [
        STANDALONE,
        {
          $or: [
            { status: 'pending', $or: [{ locationId }, { locationId: null }], $and: [{ $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }] }] },
            { status: 'claimed', locationId, orderId: { $ne: null }, claimedAt: { $gte: since } },
          ],
        },
      ],
    }).sort({ createdAt: 1 }).limit(200).lean<RedemptionDoc[]>(),
  ])

  const orderIds = docs.filter((d) => d.status === 'claimed' && d.orderId).map((d) => d.orderId as Oid)
  const [members, items, orders, menu] = await Promise.all([
    LoyaltyMember.find({ _id: { $in: docs.map((d) => d.memberId) } }).select('name phone').lean<{ _id: Oid; name?: string; phone?: string }[]>(),
    StoreItem.find({ _id: { $in: docs.map((d) => d.storeItemId) } }).select('name delivers').lean<any[]>(),
    orderIds.length ? Order.find({ _id: { $in: orderIds } }).select('posId orderNumber status').lean<InboxOrder[]>() : Promise.resolve([] as InboxOrder[]),
    loadLocationMenu(ctx.tenantId, ctx.locationId),
  ])
  const memberOf = new Map(members.map((m) => [String(m._id), m]))
  const itemOf = new Map(items.map((i) => [String(i._id), i]))
  const orderOf = new Map(orders.map((o) => [String(o._id), o]))

  const requests: PosRedemptionRequest[] = []
  for (const d of docs) {
    const member = memberOf.get(String(d.memberId))
    const item = itemOf.get(String(d.storeItemId))
    const order = d.orderId ? orderOf.get(String(d.orderId)) : undefined
    if (d.status === 'claimed' && (!order || order.status === 'delivered' || order.status === 'cancelled')) continue
    const delivery = item ? resolveRewardDelivery(item.delivers, menu) : null
    requests.push({
      id: String(d._id),
      item: item?.name ?? 'Premio',
      memberName: member?.name ?? 'Cliente',
      phoneLast4: phoneLast4(safeDecrypt(member?.phone ?? '')),
      stage: d.status === 'claimed' ? 'preparing' : d.fulfillment?.stage === 'arrived' ? 'arrived' : 'saved',
      arrivedAt: d.fulfillment?.arrivedAt ? new Date(d.fulfillment.arrivedAt).toISOString() : null,
      createdAt: new Date(d.createdAt).toISOString(),
      expiresAt: d.expiresAt ? new Date(d.expiresAt).toISOString() : null,
      line: item ? rewardLineShape(item, delivery?.kind === 'item' ? delivery : null) : null,
      available: Boolean(delivery && (delivery.kind === 'none' || (delivery.kind === 'item' && delivery.available))),
      codeHint: redemptionRef(d.redemptionCode).slice(-4),
      order: order ? { posId: order.posId ?? String(order._id), orderNumber: order.orderNumber, status: order.status } : null,
      acceptedVia: d.fulfillment?.acceptedVia ?? null,
    })
  }
  const arrivedFirst = (a: PosRedemptionRequest, b: PosRedemptionRequest) => (a.arrivedAt ?? a.createdAt).localeCompare(b.arrivedAt ?? b.createdAt)
  return {
    kitchenMode: tenant?.store?.redemptionKitchenMode === 'on_arrival' ? 'on_arrival' : 'on_accept',
    arrived: requests.filter((r) => r.stage === 'arrived').sort(arrivedFirst),
    preparing: requests.filter((r) => r.stage === 'preparing'),
    saved: requests.filter((r) => r.stage === 'saved'),
  }
}

// ── Vista del cliente ─────────────────────────────────────────────────────

export type MemberRedemptionStage = 'saved' | 'arrived' | 'preparing' | 'delivered' | 'expired' | 'cancelled'

/** Etapa que ve el cliente (misma que ve la caja). */
export function memberStageOf(r: { status: string; fulfillment?: { stage?: string } | null; orderId?: unknown }, orderStatus: string | null): MemberRedemptionStage {
  if (r.status === 'expired') return 'expired'
  if (r.status === 'cancelled') return 'cancelled'
  if (r.status === 'claimed') {
    if (!r.orderId || !orderStatus) return 'delivered'
    if (orderStatus === 'cancelled') return 'cancelled'
    return orderStatus === 'delivered' ? 'delivered' : 'preparing'
  }
  return r.fulfillment?.stage === 'arrived' ? 'arrived' : 'saved'
}

/** Completa la lista del cliente con etapa, sede y venta (sin secretos). */
export async function decorateMemberRedemptions<T extends { _id: unknown; status: string; locationId?: unknown; orderId?: unknown; fulfillment?: { stage?: string } | null }>(list: T[]) {
  const orderIds = list.map((r) => r.orderId).filter(Boolean) as Oid[]
  const locationIds = list.map((r) => r.locationId).filter(Boolean) as Oid[]
  const [orders, locations] = await Promise.all([
    orderIds.length ? Order.find({ _id: { $in: orderIds } }).select('orderNumber status updatedAt').lean<MemberOrder[]>() : Promise.resolve([] as MemberOrder[]),
    locationIds.length ? Location.find({ _id: { $in: locationIds } }).select('name').lean<NamedLocation[]>() : Promise.resolve([] as NamedLocation[]),
  ])
  const orderOf = new Map(orders.map((o) => [String(o._id), o]))
  const locationOf = new Map(locations.map((l) => [String(l._id), l.name]))
  return list.map((r) => {
    const order = r.orderId ? orderOf.get(String(r.orderId)) : undefined
    return {
      ...r,
      stage: memberStageOf(r, order?.status ?? null),
      locationName: r.locationId ? locationOf.get(String(r.locationId)) ?? null : null,
      orderNumber: order?.orderNumber ?? null,
      deliveredAt: order?.status === 'delivered' ? order.updatedAt : null,
    }
  })
}

/** QR dinámico vigente del canje (crea el secreto en canjes viejos). */
export async function memberRedemptionCode(params: { tenantId: Oid; memberId: string; redemptionId: string }) {
  if (!mongoose.isValidObjectId(params.redemptionId)) throw new RedemptionFlowError(404, 'Canje no encontrado')
  const r = await StoreRedemption.findOne({ _id: params.redemptionId, tenantId: params.tenantId, memberId: params.memberId, ...STANDALONE })
    .select('status expiresAt redemptionCode +qrSecretEnc')
    .lean<{ _id: Oid; status: string; expiresAt?: Date | null; redemptionCode: string; qrSecretEnc?: string | null }>()
  if (!r) throw new RedemptionFlowError(404, 'Canje no encontrado')
  if (r.status !== 'pending') throw new RedemptionFlowError(409, 'Este canje ya no está pendiente')
  if (r.expiresAt && r.expiresAt <= new Date()) throw new RedemptionFlowError(410, 'El canje venció')
  let secret = r.qrSecretEnc ? safeDecrypt(r.qrSecretEnc) : null
  if (!secret) {
    secret = newRedemptionSecret()
    await StoreRedemption.updateOne({ _id: r._id, qrSecretEnc: null }, { $set: { qrSecretEnc: encrypt(secret) } })
    const fresh = await StoreRedemption.findById(r._id).select('+qrSecretEnc').lean<{ qrSecretEnc?: string | null }>()
    secret = fresh?.qrSecretEnc ? safeDecrypt(fresh.qrSecretEnc) : secret
  }
  const { code, secondsLeft } = redemptionDynamicCode(secret)
  return { ...redemptionPayload(String(r._id), r.redemptionCode, code), secondsLeft }
}
