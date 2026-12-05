import { NextResponse } from 'next/server'
import { logAudit } from '@/lib/audit'
import { inventoryRoute, readInventoryBody } from '@/lib/inventory/route'
import { markAsResale, resaleInputSchema } from '@/lib/inventory/resale'

/**
 * POST /api/[tenant]/inventory/resale (recipes)
 * Marca ítems de la carta como «producto de reventa»: cada uno (y cada
 * variante) queda con un insumo de mercadería por unidad y una receta de
 * 1 unidad por venta. Así descuentan stock y tienen costo y margen.
 * Body: { locationId, items: [{ menuItemId, unitCostCents?, variantCosts? }] }
 */
export const POST = inventoryRoute('recipes', async (ctx) => {
  const input = resaleInputSchema.parse(await readInventoryBody(ctx.request))
  const results = await markAsResale(ctx.tenantObjectId, input, ctx.user.id, ctx.assertLocation)
  const linked = results.filter((r) => r.status === 'linked')
  logAudit({
    tenantId: ctx.tenantId,
    action: 'inventory.resale.link',
    entity: 'inventory',
    entityId: input.locationId,
    details: { requested: input.items.length, linked: linked.length, recipes: linked.reduce((s, r) => s + r.recipes, 0) },
    request: ctx.request,
  })
  return NextResponse.json({ results, linked: linked.length })
})
