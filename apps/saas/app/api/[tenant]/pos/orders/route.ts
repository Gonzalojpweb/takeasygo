import { withCatalogLines } from '@/lib/pos-online/catalogLines'
import { tenantUsesCatalog } from '@/lib/catalog/usage'
import { NextResponse } from 'next/server'
import Order from '@/models/Order'
import Table from '@/models/Table'
import { logAudit } from '@/lib/audit'
import { generateOrderNumber } from '@/lib/orderNumber'
import { posRoute, readPosBody, requireFields } from '@/lib/pos-online/route'
import { PosError } from '@/lib/pos-online/errors'
import {
  toSaasOrder,
  toPosOrder,
  type PosOrderInput,
  type SaasOrderDraft,
} from '@/lib/pos-online/orderMapper'
import { assertOrderAgainstCatalog, loadPosCatalog } from '@/lib/pos-online/catalogPrices'
import { applyPosMenuPromos, loadPosMenuDiscounts, totalsAfterPromos } from '@/lib/pos-online/menuPromos'
import { printedOffline, trustedOfflineAt } from '@/lib/pos-online/offlineReplay'
import { printRolesForLocation, withPrintRoles } from '@/lib/pos-online/printRoles'
import mongoose from 'mongoose'
import { requireManagerApproval } from '@/lib/pos-online/approval'
import { preparePosRewards, readRewardInput, type PreparedPosRewards } from '@/lib/club/pos-rewards'

// ============================================================================
// GET  /api/[tenant]/pos/orders — lista (habilita el diff-then-put de M5)
// POST /api/[tenant]/pos/orders — crea con idempotencia por posId
// ============================================================================

const MAX_LIMIT = 500
const DEFAULT_LIMIT = 200

/** Documento mínimo que el read model necesita. */
type PosOrderDoc = Parameters<typeof toPosOrder>[0]

/**
 * Huella del contenido de una orden.
 *
 * Es lo que compara el server ante un reintento con el mismo `posId`:
 * mismo payload → replay idéntico (200); payload distinto → 409.
 * Sin esto, "idempotente" sería "silenciosamente acepto lo que sea".
 */
/**
 * Firma para la idempotencia del alta. Usa los importes ANTES de descuento
 * (Fase D/E): una orden a la que después se le aplicó un descuento sigue
 * reconociéndose como la misma si el POS reintenta el alta (p. ej. el
 * Mostrador descuenta y el cobro se corta).
 */
function orderSignature(order: {
  items?: { name: string; quantity: number; basePrice: number; price: number; subtotal: number; posDiscount?: { amountCents: number } | null }[]
  total: number
  posTableId?: string | null
  menuVersion?: number
}): string {
  const items = (order.items ?? []).map((i) => [i.name, i.quantity, i.basePrice, i.price, i.subtotal + (i.posDiscount?.amountCents ?? 0)] as const)
  return JSON.stringify({
    total: items.reduce((s, i) => s + i[4], 0),
    table: order.posTableId ?? null,
    menuVersion: order.menuVersion ?? 1,
    items,
  })
}

function isDuplicateKey(error: unknown, field: string): boolean {
  const e = error as { code?: number; keyPattern?: unknown }
  if (e?.code !== 11000) return false
  const pattern = e.keyPattern
  if (typeof pattern !== 'object' || pattern === null) return false
  return Object.prototype.hasOwnProperty.call(pattern, field)
}

function readSearchFilters(url: string) {
  const searchParams = new URL(url).searchParams
  const statuses = searchParams.get('status')
  const tableId = searchParams.get('tableId')
  const updatedSinceRaw = searchParams.get('updatedSince')
  const limitRaw = searchParams.get('limit')

  // El read model del POS solo guarda órdenes del POS. `posId: $type: 'string'`
  // garantiza que nunca llegue acá un documento sin posId (el mapper lo
  // rechazaría y tiraría abajo toda la lista con un 500).
  const filter: Record<string, unknown> = { source: 'pos', posId: { $type: 'string' } }

  if (statuses) {
    const list = statuses
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 20)
    if (list.length) filter.status = { $in: list }
  }

  if (tableId) filter.posTableId = tableId

  if (updatedSinceRaw) {
    const since = new Date(updatedSinceRaw)
    if (Number.isNaN(since.getTime())) {
      throw PosError.validation('updatedSince debe ser una fecha ISO válida')
    }
    filter.updatedAt = { $gt: since }
  }

  const parsedLimit = limitRaw ? Number.parseInt(limitRaw, 10) : DEFAULT_LIMIT
  if (!Number.isInteger(parsedLimit) || parsedLimit < 1) {
    throw PosError.validation('limit debe ser un entero > 0')
  }
  return { filter, limit: Math.min(parsedLimit, MAX_LIMIT) }
}

async function assertTableExists(
  posTableId: string,
  tenantId: string,
  locationId: string
): Promise<{ needsBill: boolean; guests: number | null; number: number | null }> {
  // `tableId` es el `posId` de la mesa: un UUID que genera el POS, NO un
  // ObjectId. Se exige string acotado para que no llegue un operador de
  // query ($ne, objeto, etc.) al filtro.
  if (typeof posTableId !== 'string' || posTableId.length === 0 || posTableId.length > 100) {
    throw PosError.validation('tableId inválido')
  }
  const table = await Table.findOne({ tenantId, locationId, posId: posTableId })
    .select('_id needsBill guests number')
    .lean()
  if (!table) {
    throw PosError.notFound('Mesa no encontrada en esta sede')
  }
  return { needsBill: Boolean(table.needsBill), guests: table.guests ?? null, number: typeof table.number === 'number' ? table.number : null }
}

function findExisting(tenantId: string, posId: string): Promise<PosOrderDoc | null> {
  return Order.findOne({ tenantId, posId })
    .lean()
    .exec() as unknown as Promise<PosOrderDoc | null>
}

/**
 * Reintento con el mismo posId.
 *  · payload idéntico → 200 con la orden ya creada (el POS no duplica nada)
 *  · payload distinto  → 409: mismo id, dos significados distintos
 */
function replayOrConflict(existing: PosOrderDoc, draft: SaasOrderDraft): NextResponse {
  if (orderSignature(existing) !== orderSignature(draft)) {
    throw PosError.idempotencyMismatch(
      'Ya existe una orden con este posId y un contenido distinto',
      `posId=${draft.posId}`
    )
  }
  return NextResponse.json({ order: toPosOrder(existing) }, { status: 200 })
}

export const GET = posRoute('orders.read', async (ctx) => {
  const { filter, limit } = readSearchFilters(ctx.request.url)

  const orders = await Order.find({
    tenantId: ctx.tenantId,
    locationId: ctx.locationId,
    ...filter,
  })
    .sort({ updatedAt: -1 })
    .limit(limit)
    .lean()
    .exec()

  return NextResponse.json({
    orders: orders.map((o) => toPosOrder(o as unknown as PosOrderDoc)),
    serverTime: new Date().toISOString(),
  })
})

export const POST = posRoute('orders.write', async (ctx) => {
  const body = await readPosBody(ctx.request)
  requireFields(body, ['id', 'items'])

  const input = body as unknown as PosOrderInput

  // La Idempotency-Key del header, si viene, tiene que ser el mismo posId.
  const headerKey = ctx.request.headers.get('idempotency-key')?.trim()
  if (headerKey && headerKey !== input.id) {
    throw PosError.idempotencyMismatch(
      'Idempotency-Key y body.id no coinciden',
      `header=${headerKey} body=${input.id}`
    )
  }

  const draft = toSaasOrder(input, {
    tenantId: ctx.tenantId,
    locationId: ctx.locationId,
    tenantSlug: ctx.tenantSlug,
  })

  const table = draft.posTableId
    ? await assertTableExists(draft.posTableId, ctx.tenantId, ctx.locationId)
    : null

  const existing = await findExisting(ctx.tenantId, draft.posId)
  if (existing) return replayOrConflict(existing, draft)

  // Fase C: la mesa que pidió la cuenta no recibe rondas nuevas hasta que se
  // reabre (la precuenta ya salió; agregar sin avisar descuadra la cuenta).
  if (table?.needsBill) {
    throw PosError.conflict('La mesa pidió la cuenta: reabrila para agregar productos')
  }

  // Precios contra el catálogo VIGENTE: se valida DESPUÉS del replay para que
  // un reintento idéntico de una orden ya aceptada siga devolviendo 200 aunque
  // la carta haya cambiado entre medio. Toda orden NUEVA cierra contra carta.
  // POS offline: una ronda tomada sin internet por un equipo habilitado se
  // guarda con su hora real y con el precio vigente en ese momento (la carta
  // pudo cambiar antes de que volviera la red).
  const offlineAt = await trustedOfflineAt(ctx)
  if (offlineAt) {
    draft.createdAt = offlineAt
    if (draft.statusTimestamps?.confirmedAt) draft.statusTimestamps.confirmedAt = offlineAt
  } else {
    await assertOrderAgainstCatalog(input.items, ctx.tenantId, ctx.locationId)
    // 21/11/2026: promos «Descuento %» vigentes → descuento de la línea.
    const rules = await loadPosMenuDiscounts(ctx.tenantId, ctx.locationId)
    if (rules.length > 0) {
      const products = await loadPosCatalog(ctx.tenantId, ctx.locationId)
      if (applyPosMenuPromos(draft.items, input.items, products, rules, draft.orderMode)) {
        const { subtotal, total, baseTotal } = totalsAfterPromos(draft.items)
        draft.subtotal = subtotal
        draft.total = total
        draft.payment.baseTotal = baseTotal
      }
    }
  }
  // Fase G: comensales de la mesa en su PRIMERA ronda abierta (KPI del POS).
  // Si otra ronda abierta de la mesa ya los tiene, esta no los repite.
  if (draft.posTableId && table?.guests) {
    const counted = await Order.exists({
      tenantId: ctx.tenantId,
      locationId: ctx.locationId,
      posTableId: draft.posTableId,
      status: { $nin: ['delivered', 'cancelled'] },
      guests: { $gt: 0 },
    })
    if (!counted) draft.guests = table.guests
  }

  // Piloto 06/11: la comanda y la marcha imprimen «MESA 5».
  if (table?.number !== null && table?.number !== undefined) draft.posTableNumber = table.number

  // Cocina o barra por ítem (sin esto la comanda no llegaba a las estaciones).
  withPrintRoles(draft.items, await printRolesForLocation(ctx.tenantId, ctx.locationId))

  // Canjes del Club (10/12/2026): línea «CANJE» a $0. Con internet y con
  // autorización de encargado/admin (el cajero pide el PIN). Descuenta puntos
  // y cupo y completa la línea con el producto que entrega el premio ANTES
  // de guardar; si la venta no se guarda, se deshace.
  const rewardInputs = (input.items ?? []).map((i) => readRewardInput(i.reward))
  let rewards: PreparedPosRewards | null = null
  if (rewardInputs.some(Boolean)) {
    if (offlineAt || ctx.offline) {
      throw PosError.conflict('Los canjes del Club se hacen con internet: quitá el canje para guardar la venta')
    }
    // Canje con puntos en el local: lo autoriza un encargado (el cajero pide
    // el PIN). El canje hecho en la app se valida con su QR dinámico: no
    // necesita PIN (con 10 clientes en la fila sería pura fricción).
    if (rewardInputs.some((r) => r?.storeItemId)) {
      await requireManagerApproval(ctx, 'club.reward.redeem', 'El canje del Club lo autoriza un encargado')
    }
    const orderId = new mongoose.Types.ObjectId()
    rewards = await preparePosRewards(ctx, { lines: draft.items as never, inputs: rewardInputs, clubPhone: input.clubPhone, orderId, actor: ctx.user.id })
    ;(draft as SaasOrderDraft & { _id?: mongoose.Types.ObjectId })._id = orderId
  }

  // Multi-rubro: producto y variante del catálogo comercial por línea (stock
  // por variante e identificación del pedido). Solo si el comercio usa catálogo.
  if (await tenantUsesCatalog(ctx.tenantId)) {
    withCatalogLines(draft.items, await loadPosCatalog(ctx.tenantId, ctx.locationId))
  }

  let created
  try {
    try {
      created = await Order.create(draft)
    } catch (error) {
      if (isDuplicateKey(error, 'posId')) {
        // Carrera entre dos reintentos simultáneos: gana el primero. Los
        // canjes de ESTA petición se deshacen (los del ganador quedan).
        const winner = await findExisting(ctx.tenantId, draft.posId)
        if (winner) {
          if (rewards) await rewards.rollback().catch((e) => console.error('[pos/orders] rollback de canjes falló:', e))
          rewards = null
          return replayOrConflict(winner, draft)
        }
        throw error
      }
      if (isDuplicateKey(error, 'orderNumber')) {
        // Colisión del número aleatorio del día: reintenta con otro.
        draft.orderNumber = generateOrderNumber(ctx.tenantSlug)
        created = await Order.create(draft)
      } else {
        throw error
      }
    }
  } catch (error) {
    // Sin venta no hay canje: puntos, cupo y códigos vuelven.
    if (rewards) await rewards.rollback().catch((e) => console.error('[pos/orders] rollback de canjes falló:', e))
    throw error
  }

  // Nace confirmada (enviada a cocina): misma comanda que el PATCH a
  // `confirmed` (ver orders/[id]/route.ts).
  if (created.status === 'confirmed') {
    const { onOrderConfirmed } = await import('@/lib/printing')
    await onOrderConfirmed(created, { skipPrinterIds: await printedOffline(ctx) })
  }

  await logAudit({
    tenantId: ctx.tenantId,
    action: 'pos.order.create',
    entity: 'Order',
    entityId: String(created._id),
    details: { posId: draft.posId, total: draft.total, source: 'pos', ...(rewards ? { clubRewards: rewards.summary, approvedBy: ctx.approval?.approvedBy ?? null } : {}) },
    request: ctx.request,
    userId: ctx.user.id,
    userRole: ctx.user.role,
  })

  return NextResponse.json(
    { order: toPosOrder(created.toObject() as unknown as PosOrderDoc) },
    { status: 201 }
  )
})
