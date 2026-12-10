import { withCatalogLines } from '@/lib/pos-online/catalogLines'
import { NextResponse } from 'next/server'
import Order from '@/models/Order'
import Table from '@/models/Table'
import { logAudit } from '@/lib/audit'
import type { OrderStatus } from '@takeasygo/types'
import { canEditOrderItems } from '@takeasygo/business'
import { posRoute, readPosBody } from '@/lib/pos-online/route'
import { syncOrderConsumptionSafe } from '@/lib/inventory/sales'
import { PosError } from '@/lib/pos-online/errors'
import { toPosOrder, toSaasOrderItem, recomputeOrderTotals, type PosOrderItemInput } from '@/lib/pos-online/orderMapper'
import { printRolesForLocation, withPrintRoles } from '@/lib/pos-online/printRoles'
import { assertItemMatchesCatalog, loadPosCatalog } from '@/lib/pos-online/catalogPrices'
import { applyPosMenuPromos, loadPosMenuDiscounts } from '@/lib/pos-online/menuPromos'
import { trustedOfflineAt } from '@/lib/pos-online/offlineReplay'
import { assertNotPaid, findPosOrder, type PosOrderDoc } from '@/lib/pos-online/orderRepo'

// ============================================================================
// POST /api/[tenant]/pos/orders/[id]/items — agrega un item a la orden
// ============================================================================

export const POST = posRoute('orders.write', async (ctx, { id }) => {
  const current = await findPosOrder(ctx, id)

  if (!canEditOrderItems(current.status as OrderStatus)) {
    // 409 y no 403: el rol está bien, lo que viola es el ciclo de vida.
    throw PosError.conflict(`No se pueden editar items en estado ${current.status}`)
  }

  assertNotPaid(current)

  // Fase C: mesa con la cuenta pedida → no se agrega hasta reabrirla.
  if (current.posTableId) {
    const table = await Table.findOne({ tenantId: ctx.tenantId, locationId: ctx.locationId, posId: current.posTableId })
      .select('needsBill')
      .lean()
    if (table?.needsBill) {
      throw PosError.conflict('La mesa pidió la cuenta: reabrila para agregar productos')
    }
  }

  const body = await readPosBody(ctx.request)
  // Canje del Club: solo en una ronda nueva (POST /pos/orders), donde se
  // valida el socio y se descuentan los puntos.
  if ((body as { reward?: unknown }).reward) {
    throw PosError.validation('El canje del Club se carga en una ronda nueva, no sobre una ya enviada')
  }
  // Forma e interna primero (400), después el catálogo vigente (409).
  const item = toSaasOrderItem(body as unknown as PosOrderItemInput)
  const products = await loadPosCatalog(ctx.tenantId, ctx.locationId)
  assertItemMatchesCatalog(body as unknown as PosOrderItemInput, products)
  // Multi-rubro: producto y variante del catálogo comercial de la línea.
  withCatalogLines([item], products)

  // 21/11/2026: promo «Descuento %» vigente → descuento de la línea. Un plato
  // cargado sin internet queda como lo cobró el equipo (sin promo).
  if (!(await trustedOfflineAt(ctx))) {
    const rules = await loadPosMenuDiscounts(ctx.tenantId, ctx.locationId)
    applyPosMenuPromos([item], [body as unknown as PosOrderItemInput], products, rules, current.posTableId ? 'dine-in' : 'takeaway')
  }

  // Cocina o barra (Fase B): la estación sale de la carta, nunca del POS.
  withPrintRoles([item], await printRolesForLocation(ctx.tenantId, ctx.locationId))
  const items = [...(current.items ?? []), item]
  const { subtotal, total, baseTotal } = recomputeOrderTotals(items)

  const updated = await Order.findOneAndUpdate(
    {
      tenantId: ctx.tenantId,
      locationId: ctx.locationId,
      posId: current.posId,
      // Concurrency optimista: si alguien más tocó la orden en el medio, no
      // pisamos su escritura, devolvemos 409 y el POS reintenta.
      updatedAt: current.updatedAt,
    },
    { $set: { items, subtotal, total, 'payment.baseTotal': baseTotal } },
    { new: true }
  )
    .lean()
    .exec()

  if (!updated) {
    throw PosError.conflict('La orden cambió mientras se procesaba la petición', `posId=${current.posId}`)
  }

  // Inventario: una ronda agregada a una orden ya confirmada descuenta insumos.
  await syncOrderConsumptionSafe(updated as never)

  await logAudit({
    tenantId: ctx.tenantId,
    action: 'pos.order.item.add',
    entity: 'Order',
    entityId: String(current.posId),
    details: { item: item.name, quantity: item.quantity, total },
    request: ctx.request,
    userId: ctx.user.id,
    userRole: ctx.user.role,
  })

  return NextResponse.json(
    { order: toPosOrder(updated as unknown as PosOrderDoc) },
    { status: 201 }
  )
})
