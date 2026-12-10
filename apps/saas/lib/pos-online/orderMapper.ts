import mongoose from 'mongoose'
import type {
  ItemCourse,
  OrderItem as PosOrderItem,
  OrderStatus as PosOrderStatus,
  PaymentMethod,
} from '@takeasygo/types'
import { calculateOrderTotal, sanitizeHeldCourses, validateOrderItems } from '@takeasygo/business'
import { generateOrderNumber } from '@/lib/orderNumber'
import { PosError } from './errors'

// ============================================================================
// Mapper POS (wire contract) ⇄ SaaS (Order document)
// ============================================================================
// Invariantes del contrato (docs/POS-ONLINE-PLAN.md §1.3):
//
//  · El id del POS (`crypto.randomUUID()`) se guarda en `posId`; `_id` sigue
//    siendo ObjectId. El contrato expuesto al POS usa `id = posId`.
//  · `posId` es además la Idempotency-Key.
//  · DINERO EN CENTAVOS EN AMBOS LADOS — no hay conversión. (El SaaS documenta
//    `@storedAs cents` y el POS usa toPesos() solo para mostrar.)
//  · El SERVER recalcula totales. Si el cliente manda un total que no cierra,
//    se rechaza en vez de guardar el número que mandó.
//
// Campos del POS que NO se persisten en el server (documentado, no es una
// pérdida silenciosa):
//  · `customerId` — hoy nunca se setea (useOrders.createOrder no lo pasa).
//    Si empieza a usarse, hay que agregarle columna acá.
// ============================================================================

/** Estado que el POS puede mandar (subconjunto del enum del server). */
export type PosOrderStatusValue = PosOrderStatus

export interface PosOrderItemInput {
  productId: string
  name: string
  quantity: number
  /** Precio base unitario en centavos (sin modificadores). */
  unitPrice: number
  /** (unitPrice + sum(modifiers.price)) * quantity, en centavos. */
  total: number
  modifiers?: { name: string; price: number; listPrice?: number }[]
  /** Combos: une las líneas de un combo vendido. */
  comboId?: string
  comboInstanceId?: string
  comboName?: string
  comboComponent?: boolean
  /** Nota de cocina. El POS manda string, nunca null. */
  notes?: string
  /** Curso (Fase C): entrada / principal / postre. */
  course?: ItemCourse
  /**
   * Canje del Club (10/12/2026): línea «CANJE» a $0. { storeItemId } = canje
   * nuevo con puntos del socio (`clubPhone` de la orden); { redemptionId,
   * code } = canje hecho en la app. Lo valida lib/club/pos-rewards.
   */
  reward?: { storeItemId?: string; redemptionId?: string; code?: string }
}

export interface PosOrderInput {
  /** posId — UUID generado por el POS. Obligatorio. */
  id: string
  /** posId de la mesa (no _id). */
  tableId?: string | null
  menuVersion?: number
  notes?: string | null
  status?: PosOrderStatusValue
  paymentMethod?: PaymentMethod
  items: PosOrderItemInput[]
  /** Piloto 06/11: tiempos que esperan la marcha del mozo (lista explícita). */
  holdCourses?: ItemCourse[]
  /** Celular del socio que canjea puntos en esta ronda (líneas con reward.storeItemId). */
  clubPhone?: string
}

export interface PosOrderWriteContext {
  /** ObjectId string del tenant (ya resuelto y autorizado por la ruta). */
  tenantId: string
  /** ObjectId string de la sede. */
  locationId: string
  /** Slug del tenant — define el prefijo del orderNumber. */
  tenantSlug: string
}

/**
 * Shape listo para `new Order(doc)` / `Order.create(doc)`.
 * Se devuelve un objeto plano a propósito: Mongoose es quien valida el enum,
 * los min y los required al persistir.
 */
export interface SaasOrderDraft {
  posId: string
  tenantId: mongoose.Types.ObjectId
  locationId: mongoose.Types.ObjectId
  orderNumber: string
  orderMode: 'dine-in' | 'takeaway'
  status: PosOrderStatusValue
  /** Orden creada ya comandada: hora de comanda (30/10). */
  statusTimestamps?: { confirmedAt: Date }
  /** POS offline: hora real de la ronda tomada sin internet (si no, la pone Mongoose). */
  createdAt?: Date
  source: 'pos'
  items: SaasOrderItemDraft[]
  subtotal: number
  total: number
  discountAmount: number
  menuVersion: number
  posTableId: string | null
  /** Número de la mesa (la ruta lo copia de la mesa). */
  posTableNumber?: number
  /** Tiempos en espera de la marcha (piloto 06/11). */
  heldCourses?: ItemCourse[]
  /** Comensales (Fase G): la ruta los copia de la mesa a su primera ronda. */
  guests?: number
  notes: string
  customer: { name: string; phone: string; email: string }
  payment: {
    status: 'pending' | 'approved' | 'rejected' | 'cancelled'
    method: PaymentMethod
    baseTotal: number
    surchargePercent: number
    surchargeAmount: number
    platformFeeAmount: number
  }
}

export interface SaasOrderItemDraft {
  menuItemId: mongoose.Types.ObjectId | null
  itemType: 'menuItem' | 'combo' | 'reward'
  /** Canje del Club (10/12/2026): premio y canje de la línea «CANJE». */
  storeItemId?: mongoose.Types.ObjectId | null
  redemptionId?: mongoose.Types.ObjectId | null
  selectedVariant?: { name: string; price: number; variantId?: string } | null
  promotionTitle?: string | null
  comboId?: string
  comboInstanceId?: string
  comboName?: string
  comboComponent?: boolean
  categoryName: string
  name: string
  description: string
  shortDescription: string
  basePrice: number
  extraPrice: number
  price: number
  quantity: number
  subtotal: number
  customizations: {
    groupName: string
    selectedOptions: { name: string; extraPrice: number }[]
  }[]
  notes: string | null
  /** Estación de la comanda (cocina/barra). La asigna el server (printRoles.ts). */
  printRole?: 'kitchen' | 'bar' | 'both'
  /** Multi-rubro: producto y variante del catálogo (lib/pos-online/catalogLines). */
  catalogProductId?: string
  catalogVariantId?: string
  itemKind?: 'dish' | 'product' | 'service'
  course: ItemCourse | null
  /** Descuento de la línea (Fase D, lib/pos-online/discounts). */
  posDiscount?: {
    kind: 'percent' | 'amount'
    value: number
    amountCents: number
    scope: 'item' | 'order'
    reason: string
    note?: string | null
    by?: string
    approvedBy?: string | null
    at?: Date
  } | null
  /** Ajuste de precio hacia arriba al cobrar (29/11/2026, lib/pos-online/priceAdjust). */
  posPriceAdjust?: {
    amountCents: number
    unitCents: number | null
    scope: 'item' | 'order'
    reason: 'external_app' | 'price_update' | 'other'
    channel: string | null
    note: string | null
    by: string
    approvedBy: string | null
    at: Date
  } | null
  /** Presente en documentos leídos de Mongo (id de la línea). */
  _id?: mongoose.Types.ObjectId
}

/** Estados con los que el POS puede CREAR una orden. */
const INITIAL_STATUSES = new Set<string>(['pending', 'confirmed'])

const KNOWN_PAYMENT_METHODS = new Set<string>([
  'cash',
  'mercadopago',
  'posnet_debit',
  'posnet_credit',
  'kripton',
  'transfer',
])

/** Nombre usado cuando el POS no informa comensal (el schema exige no vacío). */
const DEFAULT_CUSTOMER_NAME = 'Consumidor final'

/**
 * Recalcula los totales de la orden a partir de items ya maquetados.
 * Se usa en toda mutación de items (agregar/quitar/cantidad): el server es
 * quien decide el importe, nunca el que manda el cliente.
 */
export function recomputeOrderTotals(items: SaasOrderItemDraft[]): {
  subtotal: number
  total: number
  baseTotal: number
} {
  const subtotal = items.reduce((sum, item) => sum + item.subtotal, 0)
  return { subtotal, total: subtotal, baseTotal: subtotal }
}

/** Grupo único donde el POS vuelca sus modifiers planos. */
const MODIFIERS_GROUP_NAME = 'Modificadores'

/** Cursos válidos por plato (Fase C). */
const ITEM_COURSES = new Set<string>(['entrada', 'principal', 'postre'])

/** Largo máximo de la nota por plato (entra en 3 renglones de comanda). */
const MAX_ITEM_NOTE = 140

function assertPositiveInteger(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw PosError.validation(`${field} debe ser un entero >= 0`, `got: ${String(value)}`)
  }
  return value
}

/** Convierte el productId del POS en ObjectId, o null si no lo es. */
function toMenuItemId(productId: string): mongoose.Types.ObjectId | null {
  if (!productId) return null
  return mongoose.isValidObjectId(productId) ? new mongoose.Types.ObjectId(productId) : null
}

function sumModifiers(modifiers: { name: string; price: number }[] | undefined): number {
  if (!modifiers?.length) return 0
  return modifiers.reduce((sum, m) => sum + assertPositiveInteger(m.price, 'modifier.price'), 0)
}

// ============================================================================
// POS → SaaS
// ============================================================================

/**
 * Mapea un item del POS al item del SaaS, RECALCULANDO precios.
 *
 * Relación:
 *   basePrice  = unitPrice                       (precio de carta, centavos)
 *   extraPrice = Σ modifiers.price               (por unidad)
 *   price      = basePrice + extraPrice
 *   subtotal   = price * quantity                ← debe ser igual al `total`
 *                                                       que mandó el POS
 */
export function toSaasOrderItem(item: PosOrderItemInput): SaasOrderItemDraft {
  if (!item || typeof item.name !== 'string' || item.name.trim().length === 0) {
    throw PosError.validation('Item sin nombre')
  }

  const quantity = assertPositiveInteger(item.quantity, `items[${item.name}].quantity`)
  if (quantity < 1) {
    throw PosError.validation(`Item "${item.name}" con quantity < 1`, `got: ${quantity}`)
  }

  const basePrice = assertPositiveInteger(item.unitPrice, `items[${item.name}].unitPrice`)
  const extraPrice = sumModifiers(item.modifiers)
  const price = basePrice + extraPrice
  const subtotal = price * quantity

  const clientTotal = assertPositiveInteger(item.total, `items[${item.name}].total`)
  if (clientTotal !== subtotal) {
    // El server no "arregla" el total en silencio: un descuadre es o un cliente
    // desactualizado o un intento de alterar el importe. Ambos merecen un 400.
    throw PosError.validation(
      `Item "${item.name}": total del cliente no coincide con el recalculado`,
      `client=${clientTotal} computed=${subtotal} ((${basePrice}+${extraPrice})*${quantity})`
    )
  }

  const modifiers = item.modifiers ?? []

  // Nota del plato: texto libre del operador que viaja a la comanda.
  if (item.notes !== undefined && item.notes !== null && (typeof item.notes !== 'string' || item.notes.length > MAX_ITEM_NOTE)) {
    throw PosError.validation(`Item "${item.name}": la nota debe ser texto de hasta ${MAX_ITEM_NOTE} caracteres`)
  }
  const notes = typeof item.notes === 'string' && item.notes.trim() ? item.notes.trim() : null
  if (item.course !== undefined && item.course !== null && !ITEM_COURSES.has(item.course)) {
    throw PosError.validation(`Item "${item.name}": curso inválido`)
  }
  const course = item.course ?? null

  // Canje del Club: siempre $0, sin extras ni combo. El server completa el
  // producto y el canje (lib/club/pos-rewards) antes de guardar.
  if (item.reward) {
    if (basePrice !== 0 || extraPrice !== 0 || item.comboInstanceId) {
      throw PosError.validation(`Canje "${item.name}": va a $0 y sin extras`)
    }
    return {
      menuItemId: toMenuItemId(item.productId),
      itemType: 'reward',
      categoryName: '',
      name: item.name,
      description: '',
      shortDescription: '',
      basePrice: 0,
      extraPrice: 0,
      price: 0,
      quantity,
      subtotal: 0,
      customizations: [],
      notes,
      course,
    }
  }

  const isComboParent = Boolean(item.comboInstanceId) && !item.comboComponent
  return {
    menuItemId: isComboParent ? null : toMenuItemId(item.productId),
    itemType: isComboParent ? 'combo' : 'menuItem',
    ...(item.comboInstanceId
      ? {
          comboId: String(item.comboId ?? ''),
          comboInstanceId: String(item.comboInstanceId).slice(0, 64),
          comboName: String(item.comboName ?? '').slice(0, 200),
          comboComponent: Boolean(item.comboComponent),
        }
      : {}),
    categoryName: '',
    name: item.name,
    description: '',
    shortDescription: '',
    basePrice,
    extraPrice,
    price,
    quantity,
    subtotal,
    customizations:
      modifiers.length > 0
        ? [
            {
              groupName: MODIFIERS_GROUP_NAME,
              selectedOptions: modifiers.map((m) => ({
                name: m.name,
                extraPrice: assertPositiveInteger(m.price, 'modifier.price'),
              })),
            },
          ]
        : [],
    notes,
    course,
  }
}

/**
 * Construye el documento SaaS a partir del contrato POS.
 * Lanza `PosError.validation` ante cualquier descuadre.
 */
export function toSaasOrder(input: PosOrderInput, ctx: PosOrderWriteContext): SaasOrderDraft {
  if (!input?.id || typeof input.id !== 'string') {
    throw PosError.validation('Falta id (posId) de la orden')
  }
  if (!mongoose.isValidObjectId(ctx.tenantId) || !mongoose.isValidObjectId(ctx.locationId)) {
    throw PosError.validation('tenantId/locationId inválidos')
  }
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw PosError.validation('La orden debe tener al menos un item')
  }
  // Una orden NACE pendiente o confirmada (enviada a cocina). Cualquier otro
  // estado inicial salteaba el grafo de transiciones (p. ej. nacer
  // `delivered` sin pasar por el PATCH que valida y libera la mesa).
  if (input.status !== undefined && !INITIAL_STATUSES.has(input.status)) {
    throw PosError.validation('Estado inicial inválido', `got: ${String(input.status)}`)
  }
  if (input.paymentMethod !== undefined && !KNOWN_PAYMENT_METHODS.has(input.paymentMethod)) {
    throw PosError.validation('paymentMethod inválido')
  }

  const validation = validateOrderItems(input.items)
  if (!validation.valid) {
    throw PosError.validation('Items inválidos', validation.errors.join('; '))
  }

  const items = input.items.map(toSaasOrderItem)
  const subtotal = calculateOrderTotal(input.items)

  // Verificación cruzada: la suma de los subtotales recalculados debe coincidir
  // con calculateOrderTotal (mismo código que usa el POS client-side).
  const recomputedSubtotal = items.reduce((sum, i) => sum + i.subtotal, 0)
  if (recomputedSubtotal !== subtotal) {
    throw PosError.validation(
      'Subtotal recalculado no coincide con la suma de items',
      `sum(items)=${recomputedSubtotal} calculateOrderTotal=${subtotal}`
    )
  }

  const tableId = input.tableId ?? null

  // Tiempos en espera: solo los presentes en la ronda; sin lista, ninguno
  // (un POS viejo nunca deja platos en espera que no sabe marchar).
  const heldCourses = sanitizeHeldCourses(input.holdCourses, items)
  if (heldCourses === null) {
    throw PosError.validation('holdCourses inválido: solo tiempos presentes en la ronda')
  }

  return {
    posId: input.id,
    tenantId: new mongoose.Types.ObjectId(ctx.tenantId),
    locationId: new mongoose.Types.ObjectId(ctx.locationId),
    orderNumber: generateOrderNumber(ctx.tenantSlug),
    // Con mesa es salón; sin mesa es takeaway. El POS no manda el modo.
    orderMode: tableId ? 'dine-in' : 'takeaway',
    status: input.status ?? 'pending',
    ...(input.status === 'confirmed' ? { statusTimestamps: { confirmedAt: new Date() } } : {}),
    source: 'pos',
    items,
    subtotal,
    total: subtotal,
    discountAmount: 0,
    menuVersion: input.menuVersion ?? 1,
    posTableId: tableId,
    ...(heldCourses.length > 0 ? { heldCourses } : {}),
    notes: input.notes ?? '',
    customer: {
      name: DEFAULT_CUSTOMER_NAME,
      phone: '',
      email: '',
    },
    payment: {
      status: (input.paymentMethod ?? 'cash') === 'cash' ? 'approved' : 'pending',
      method: input.paymentMethod ?? 'cash',
      baseTotal: subtotal,
      surchargePercent: 0,
      surchargeAmount: 0,
      platformFeeAmount: 0,
    },
  }
}

// ============================================================================
// SaaS → POS (read model: lo que el POS escribe en Dexie)
// ============================================================================

/** Contrato mínimo que el mapper garantiza al POS. */
export interface PosOrderContract {
  id: string
  tenantId: string
  source: string
  status: string
  tableId?: string
  /** Número de la mesa al comandar (piloto 06/11). */
  tableNumber?: number
  /** Tiempos en espera de la marcha (piloto 06/11). */
  heldCourses?: ItemCourse[]
  courseFires?: { course: ItemCourse; firedAt: Date }[]
  items: PosOrderItem[]
  total: number
  menuVersion: number
  notes?: string
  /** Desglose del cobro (Order.posPayments). Ausente si no se cobró. */
  payments?: { method: PaymentMethod; amount: number; reference?: string }[]
  paymentSource?: 'pos_charged'
  /** Venta anulada (Order.voided). */
  voided?: { at: Date; reason: string }
  /** Devoluciones parciales (Order.posRefunds, 29/11/2026). */
  refunds?: {
    id: string
    at: Date
    reason: string
    note?: string
    amount: number
    lines: { lineId: string; name: string; quantity: number; amount: number }[]
    parts: { method: PaymentMethod; amount: number }[]
    creditNote?: 'electronic' | 'controller'
  }[]
  /** Cuándo se comandó (mandó a cocina): statusTimestamps.confirmedAt. */
  sentToKitchenAt?: Date
  createdAt: Date
  updatedAt: Date
}

function toPosModifiers(customizations: SaasOrderItemDraft['customizations']): { name: string; price: number }[] {
  const out: { name: string; price: number }[] = []
  for (const group of customizations ?? []) {
    for (const opt of group.selectedOptions ?? []) {
      out.push({ name: opt.name, price: opt.extraPrice })
    }
  }
  return out
}

/**
 * Documento SaaS → contrato POS.
 *
 * `id = posId`: el POS reconoce sus propias órdenes por su UUID, nunca por
 * el ObjectId de Mongo. Los `null` opcionales se convierten en `undefined`
 * para que el registro de Dexie respete el tipo del POS.
 */
export function toPosOrder(doc: {
  posId?: string | null
  tenantId: mongoose.Types.ObjectId | string
  source?: string | null
  status: string
  posTableId?: string | null
  posTableNumber?: number | null
  heldCourses?: ItemCourse[] | null
  courseFires?: { course: ItemCourse; firedAt: Date }[] | null
  items: SaasOrderItemDraft[]
  total: number
  menuVersion?: number
  notes?: string | null
  posPayments?: { method: string; amount: number; reference?: string | null }[] | null
  voided?: { at: Date; reason: string } | null
  posRefunds?: {
    refundId: string
    at: Date
    reason: string
    note?: string | null
    amount: number
    lines: { lineId: string; name: string; quantity: number; amount: number }[]
    parts: { method: string; amount: number }[]
    creditNote?: { kind: 'electronic' | 'controller' } | null
  }[] | null
  statusTimestamps?: { confirmedAt?: Date | null } | null
  createdAt: Date
  updatedAt: Date
}): PosOrderContract {
  if (!doc.posId) {
    throw PosError.internal('Orden sin posId en el read model', 'source o posId ausente')
  }

  const payments = doc.posPayments?.length
    ? doc.posPayments.map((p) => ({
        method: p.method as PaymentMethod,
        amount: p.amount,
        ...(p.reference ? { reference: p.reference } : {}),
      }))
    : undefined

  return {
    ...(payments ? { payments, paymentSource: 'pos_charged' as const } : {}),
    ...(doc.voided ? { voided: { at: doc.voided.at, reason: doc.voided.reason } } : {}),
    ...(doc.posRefunds?.length
      ? {
          refunds: doc.posRefunds.map((r) => ({
            id: r.refundId,
            at: r.at,
            reason: r.reason,
            ...(r.note ? { note: r.note } : {}),
            amount: r.amount,
            lines: r.lines.map((l) => ({ lineId: l.lineId, name: l.name, quantity: l.quantity, amount: l.amount })),
            parts: r.parts.map((p) => ({ method: p.method as PaymentMethod, amount: p.amount })),
            ...(r.creditNote ? { creditNote: r.creditNote.kind } : {}),
          })),
        }
      : {}),
    id: doc.posId,
    tenantId: doc.tenantId.toString(),
    source: doc.source ?? 'pos',
    status: doc.status,
    tableId: doc.posTableId ?? undefined,
    ...(typeof doc.posTableNumber === 'number' ? { tableNumber: doc.posTableNumber } : {}),
    ...(doc.heldCourses?.length ? { heldCourses: [...doc.heldCourses] } : {}),
    ...(doc.courseFires?.length ? { courseFires: doc.courseFires.map((f) => ({ course: f.course, firedAt: f.firedAt })) } : {}),
    items: (doc.items ?? []).map((i) => ({
      ...(i._id ? { lineId: String(i._id) } : {}),
      ...(i.course ? { course: i.course } : {}),
      ...(i.posDiscount && i.posDiscount.amountCents > 0
        ? {
            discount: {
              kind: i.posDiscount.kind,
              value: i.posDiscount.value,
              amount: i.posDiscount.amountCents,
              scope: i.posDiscount.scope,
              reason: i.posDiscount.reason,
              ...(i.posDiscount.note ? { note: i.posDiscount.note } : {}),
            },
          }
        : {}),
      ...(i.posPriceAdjust && i.posPriceAdjust.amountCents > 0
        ? {
            priceAdjust: {
              amount: i.posPriceAdjust.amountCents,
              ...(i.posPriceAdjust.unitCents ? { unit: i.posPriceAdjust.unitCents } : {}),
              scope: i.posPriceAdjust.scope,
              reason: i.posPriceAdjust.reason,
              ...(i.posPriceAdjust.channel ? { channel: i.posPriceAdjust.channel } : {}),
              ...(i.posPriceAdjust.note ? { note: i.posPriceAdjust.note } : {}),
            },
          }
        : {}),
      productId: i.menuItemId?.toString() ?? i.comboId ?? '',
      ...(i.itemType === 'reward' ? { itemType: 'reward' as const, ...(i.redemptionId ? { reward: { redemptionId: String(i.redemptionId) } } : {}) } : {}),
      ...(i.comboInstanceId
        ? { comboId: i.comboId, comboInstanceId: i.comboInstanceId, comboName: i.comboName, ...(i.comboComponent ? { comboComponent: true } : {}) }
        : {}),
      name: i.name,
      quantity: i.quantity,
      unitPrice: i.basePrice,
      total: i.subtotal,
      modifiers: toPosModifiers(i.customizations),
      notes: i.notes ?? undefined,
    })),
    total: doc.total,
    menuVersion: doc.menuVersion ?? 1,
    notes: doc.notes || undefined,
    ...(doc.statusTimestamps?.confirmedAt ? { sentToKitchenAt: doc.statusTimestamps.confirmedAt } : {}),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  }
}
