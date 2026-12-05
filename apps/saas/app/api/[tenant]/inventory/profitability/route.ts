import { NextResponse } from 'next/server'
import mongoose from 'mongoose'
import Location from '@/models/Location'
import { canRoleUse, inventoryRoute, InventoryError, type InventoryContext } from '@/lib/inventory/route'
import { loadRecipesView, loadStock } from '@/lib/inventory/read'
import { attachStock, buildProfitRows, compareLocations, summarize, type StockInfo } from '@/lib/inventory/profitability'

/** Tope de sedes en la comparación (cada sede arma su vista de recetas). */
const MAX_COMPARE_LOCATIONS = 15

/**
 * Stock por insumo en la sede: unidades en todos sus depósitos, y días de
 * cobertura según lo que se consume del depósito de ventas.
 */
async function stockBySku(ctx: InventoryContext, locationId: string): Promise<Map<string, StockInfo>> {
  const { rows, storages } = await loadStock(ctx, locationId)
  const consumptionIds = new Set(storages.filter((s) => s.isDefaultConsumption).map((s) => String(s._id)))
  const acc = new Map<string, { units: number; anchored: boolean; daily: number }>()
  for (const r of rows) {
    const cur = acc.get(r.skuId) ?? { units: 0, anchored: false, daily: 0 }
    cur.units += Math.max(r.belief.mu, 0)
    if (consumptionIds.has(r.storageLocationId)) cur.daily += r.belief.dailyUsage
    cur.anchored = cur.anchored || r.belief.anchored
    acc.set(r.skuId, cur)
  }
  return new Map(
    [...acc].map(([id, s]) => [id, { units: s.units, anchored: s.anchored, coverageDays: s.anchored && s.daily > 0 ? Math.round((s.units / s.daily) * 10) / 10 : null }]),
  )
}

/**
 * GET /api/[tenant]/inventory/profitability?locationId=  (recipes)
 * Rentabilidad de una sede, plato por plato y producto por producto: precio,
 * costo (receta × costo promedio del insumo, o costo de compra en reventa),
 * margen, food cost / costo de reventa, ganancia aportada en 30 días y, en
 * los productos de reventa, cuánto queda y para cuántos días alcanza.
 *
 * GET /api/[tenant]/inventory/profitability?compare=1  (recipes)
 * El mismo plato en las sedes del alcance del usuario (máx. 15), con la
 * diferencia de costo y de margen entre sedes.
 *
 * Solo lectura. Rol: back office (admin, manager, operations_manager,
 * kitchen_lead); el alcance por sede lo aplica el contexto.
 */
export const GET = inventoryRoute('recipes', async (ctx) => {
  const sp = ctx.request.nextUrl.searchParams

  if (sp.get('compare') === '1') {
    const scoped = ctx.scopedLocationIds
    const filter: Record<string, unknown> = { tenantId: ctx.tenantObjectId }
    if (scoped) filter._id = { $in: scoped.filter((id) => mongoose.Types.ObjectId.isValid(id)).map((id) => new mongoose.Types.ObjectId(id)) }
    const locations = await Location.find(filter)
      .select('name')
      .sort({ name: 1 })
      .limit(MAX_COMPARE_LOCATIONS + 1)
      .lean<Array<{ _id: mongoose.Types.ObjectId; name: string }>>()
    const truncated = locations.length > MAX_COMPARE_LOCATIONS
    const list = locations.slice(0, MAX_COMPARE_LOCATIONS)

    const perLocation = await Promise.all(
      list.map(async (l) => {
        const view = await loadRecipesView(ctx, String(l._id))
        return { locationId: String(l._id), locationName: l.name, rows: buildProfitRows(view.items) }
      }),
    )
    return NextResponse.json({
      locations: perLocation.map((l) => ({ id: l.locationId, name: l.locationName, summary: summarize(l.rows) })),
      rows: compareLocations(perLocation),
      truncated,
    })
  }

  const locationId = sp.get('locationId')
  if (!locationId) throw InventoryError.validation('locationId requerido')
  const view = await loadRecipesView(ctx, locationId) // valida id y alcance
  const built = buildProfitRows(view.items)
  // Cuánto queda de cada producto de reventa (si hay alguno y el rol puede ver stock).
  const rows = built.some((r) => r.stockSkuId) && canRoleUse(ctx.user.role, 'read') ? attachStock(built, await stockBySku(ctx, locationId)) : built
  return NextResponse.json({ rows, summary: summarize(rows) })
})
