// ============================================================================
// Rentabilidad por plato (F5) — lógica pura
// ============================================================================
// Transforma la vista de recetas de una sede (loadRecipesView) en filas de
// rentabilidad: precio, costo teórico, margen, food cost y ganancia aportada
// en los últimos 30 días. También arma la comparación del MISMO plato entre
// sedes (el costo cambia por sede porque el costo promedio de cada insumo es
// de su depósito).
//
// Sin acceso a DB: se prueba con datos armados a mano.
//
// Multi-rubro: además de platos con receta hay PRODUCTOS DE REVENTA (se
// venden tal cual: una gaseosa, una funda). Su costo es el de la unidad
// comprada (costo promedio del insumo de mercadería) y se evalúan con otra
// vara: en reventa un costo del 70 % del precio es normal; en cocina, no.
// ============================================================================

import { normalizeName } from '@takeasygo/business/inventory'

/** Food cost (costo / precio) a partir del cual el plato se marca. */
export const FOOD_COST_WATCH_PCT = 30
export const FOOD_COST_HIGH_PCT = 35
/** Costo de reventa (costo de compra / precio) a partir del cual el producto se marca. */
export const RESALE_COST_WATCH_PCT = 80
export const RESALE_COST_HIGH_PCT = 90

/**
 * · dish:    plato con receta de ingredientes (food cost).
 * · resale:  producto que se vende tal cual (1 unidad de mercadería).
 * · service: servicio del catálogo (sin stock ni costo de mercadería).
 */
export type ItemKind = 'dish' | 'resale' | 'service'

export type ProfitStatus = 'healthy' | 'watch' | 'high' | 'loss' | 'incomplete' | 'no_recipe' | 'service'

export function costThresholds(kind: ItemKind): { watch: number; high: number } {
  return kind === 'resale' ? { watch: RESALE_COST_WATCH_PCT, high: RESALE_COST_HIGH_PCT } : { watch: FOOD_COST_WATCH_PCT, high: FOOD_COST_HIGH_PCT }
}

/** Lo mínimo que se necesita de la vista de recetas (subconjunto de DishView). */
export interface RecipeCostInput {
  costCents: number
  missingCost: number
  usesBaseRecipe?: boolean
  /** Insumo de mercadería cuando la receta es «1 unidad de un producto de reventa». */
  stockSkuId?: string | null
}
export interface DishInput {
  menuItemId: string
  name: string
  categoryName: string
  priceCents: number
  soldLast30d: number
  /** Por defecto 'dish'. */
  kind?: ItemKind
  base: RecipeCostInput | null
  variantStates: Array<{ name: string; priceCents: number; status: string; soldLast30d: number; recipe: RecipeCostInput | null }>
}

export interface ProfitRow {
  /** Clave estable entre sedes: nombre normalizado + variante. */
  key: string
  menuItemId: string
  name: string
  variantName: string | null
  categoryName: string
  kind: ItemKind
  priceCents: number
  /** null = sin receta (no se puede costear). */
  costCents: number | null
  marginCents: number | null
  marginPct: number | null
  /** Costo / precio. En platos es el food cost; en reventa, el costo de compra. */
  foodCostPct: number | null
  /** Insumos de la receta sin costo cargado: el costo está subestimado. */
  missingCost: number
  soldLast30d: number
  /** Margen × vendidos en 30 días. */
  profitLast30dCents: number | null
  /** Venta a precio de carta en 30 días (precio × vendidos). */
  revenueLast30dCents: number
  status: ProfitStatus
  /** Reventa: insumo de mercadería que descuenta (para mostrar cuánto queda). */
  stockSkuId: string | null
  /** Unidades que quedan en el depósito de la sede (null = sin dato). */
  stockUnits: number | null
  /** Días que alcanza el stock al ritmo de venta actual (null = sin dato). */
  coverageDays: number | null
  /** El stock nunca se contó: el número es una estimación sin base. */
  stockNeverCounted: boolean
}

const round1 = (n: number) => Math.round(n * 10) / 10

export function profitStatus(priceCents: number, costCents: number | null, missingCost: number, kind: ItemKind = 'dish'): ProfitStatus {
  if (kind === 'service' && costCents === null) return 'service'
  if (costCents === null) return 'no_recipe'
  if (missingCost > 0 || costCents <= 0) return 'incomplete'
  if (priceCents <= 0) return 'incomplete'
  if (costCents >= priceCents) return 'loss'
  const pct = (costCents / priceCents) * 100
  const t = costThresholds(kind)
  if (pct > t.high) return 'high'
  if (pct > t.watch) return 'watch'
  return 'healthy'
}

export function rowKey(name: string, variantName: string | null): string {
  return `${normalizeName(name)}|${variantName ? normalizeName(variantName) : ''}`
}

function buildRow(
  dish: DishInput,
  variantName: string | null,
  priceCents: number,
  recipe: RecipeCostInput | null,
  soldLast30d: number,
): ProfitRow {
  const kind: ItemKind = dish.kind ?? 'dish'
  const costCents = recipe ? recipe.costCents : null
  const missingCost = recipe?.missingCost ?? 0
  const status = profitStatus(priceCents, costCents, missingCost, kind)
  const costed = costCents !== null && costCents > 0 && priceCents > 0
  const marginCents = costed ? priceCents - costCents! : null
  return {
    key: rowKey(dish.name, variantName),
    menuItemId: dish.menuItemId,
    name: dish.name,
    variantName,
    categoryName: dish.categoryName,
    kind,
    priceCents,
    costCents,
    marginCents,
    marginPct: costed ? round1((marginCents! / priceCents) * 100) : null,
    foodCostPct: costed ? round1((costCents! / priceCents) * 100) : null,
    missingCost,
    soldLast30d,
    profitLast30dCents: marginCents !== null ? marginCents * soldLast30d : null,
    revenueLast30dCents: Math.max(priceCents, 0) * soldLast30d,
    status,
    stockSkuId: recipe?.stockSkuId ?? null,
    stockUnits: null,
    coverageDays: null,
    stockNeverCounted: false,
  }
}

export interface StockInfo {
  units: number
  coverageDays: number | null
  anchored: boolean
}

/**
 * Agrega a las filas de reventa cuánto queda en el depósito de la sede y para
 * cuántos días alcanza. Pura: el mapa de stock lo arma quien llama.
 */
export function attachStock(rows: ProfitRow[], stockBySku: Map<string, StockInfo>): ProfitRow[] {
  return rows.map((r) => {
    if (!r.stockSkuId) return r
    const s = stockBySku.get(r.stockSkuId)
    if (!s) return { ...r, stockUnits: 0, coverageDays: null, stockNeverCounted: true }
    return { ...r, stockUnits: Math.round(s.units * 100) / 100, coverageDays: s.coverageDays, stockNeverCounted: !s.anchored }
  })
}

/**
 * Una fila por plato sin variantes, o una por variante (cada variante tiene su
 * precio). Variante que usa la receta base (D-26) → costo de la base con el
 * precio de la variante. Variante sin confirmar → sin receta (no se inventa).
 */
export function buildProfitRows(dishes: DishInput[]): ProfitRow[] {
  const rows: ProfitRow[] = []
  for (const d of dishes) {
    const ownBase = d.base && !d.base.usesBaseRecipe ? d.base : null
    if (d.variantStates.length === 0) {
      rows.push(buildRow(d, null, d.priceCents, ownBase, d.soldLast30d))
      continue
    }
    for (const v of d.variantStates) {
      let recipe: RecipeCostInput | null = null
      if (v.status === 'own' && v.recipe && !v.recipe.usesBaseRecipe) recipe = v.recipe
      else if (v.status === 'base_confirmed') recipe = ownBase
      rows.push(buildRow(d, v.name, v.priceCents || d.priceCents, recipe, v.soldLast30d))
    }
  }
  return rows
}

export interface ProfitSummary {
  /** Filas evaluables (platos y productos; los servicios no cuentan). */
  dishes: number
  costed: number
  /** Margen ponderado por lo vendido en 30 días (solo filas costeadas). */
  weightedMarginPct: number | null
  /** Costo / venta ponderado por lo vendido en 30 días (platos + reventa). */
  weightedFoodCostPct: number | null
  /** Food cost ponderado SOLO de platos con receta. */
  dishFoodCostPct: number | null
  /** Costo de compra / venta ponderado SOLO de productos de reventa. */
  resaleCostPct: number | null
  profitLast30dCents: number
  revenueCostedLast30dCents: number
  /** Venta total a precio de carta en 30 días (con o sin costo cargado). */
  revenueLast30dCents: number
  /** Parte de la venta que tiene costo: cuánto se puede confiar en el margen. */
  costedRevenueSharePct: number | null
  high: number
  loss: number
  incomplete: number
  noRecipe: number
  /** Cantidad de filas por tipo. */
  byKind: { dish: number; resale: number; service: number }
  /** Productos de reventa sin stock o por debajo de 3 días de cobertura. */
  lowStock: number
}

export const LOW_STOCK_DAYS = 3

export function summarize(rows: ProfitRow[]): ProfitSummary {
  const acc = { dish: { revenue: 0, cost: 0 }, resale: { revenue: 0, cost: 0 } }
  let profit = 0
  let revenueAll = 0
  const evaluable = rows.filter((r) => r.kind !== 'service')
  const count = (s: ProfitStatus) => evaluable.filter((r) => r.status === s).length
  for (const r of evaluable) {
    revenueAll += r.revenueLast30dCents
    if (r.costCents === null || r.marginCents === null || r.status === 'incomplete') continue
    const bucket = r.kind === 'resale' ? acc.resale : acc.dish
    bucket.revenue += r.priceCents * r.soldLast30d
    bucket.cost += r.costCents * r.soldLast30d
    profit += r.marginCents * r.soldLast30d
  }
  const revenue = acc.dish.revenue + acc.resale.revenue
  const cost = acc.dish.cost + acc.resale.cost
  const pctOf = (c: number, rev: number) => (rev > 0 ? round1((c / rev) * 100) : null)
  return {
    dishes: evaluable.length,
    costed: evaluable.filter((r) => r.marginCents !== null && r.status !== 'incomplete').length,
    weightedMarginPct: revenue > 0 ? round1(((revenue - cost) / revenue) * 100) : null,
    weightedFoodCostPct: pctOf(cost, revenue),
    dishFoodCostPct: pctOf(acc.dish.cost, acc.dish.revenue),
    resaleCostPct: pctOf(acc.resale.cost, acc.resale.revenue),
    profitLast30dCents: profit,
    revenueCostedLast30dCents: revenue,
    revenueLast30dCents: revenueAll,
    costedRevenueSharePct: revenueAll > 0 ? round1((revenue / revenueAll) * 100) : null,
    high: count('high'),
    loss: count('loss'),
    incomplete: count('incomplete'),
    noRecipe: count('no_recipe'),
    byKind: {
      dish: rows.filter((r) => r.kind === 'dish').length,
      resale: rows.filter((r) => r.kind === 'resale').length,
      service: rows.filter((r) => r.kind === 'service').length,
    },
    lowStock: rows.filter((r) => r.kind === 'resale' && r.stockUnits !== null && !r.stockNeverCounted && (r.stockUnits <= 0 || (r.coverageDays !== null && r.coverageDays < LOW_STOCK_DAYS))).length,
  }
}

// ---------------------------------------------------------------------------
// Comparación entre sedes
// ---------------------------------------------------------------------------

export interface LocationRows {
  locationId: string
  locationName: string
  rows: ProfitRow[]
}

export interface CompareCell {
  locationId: string
  priceCents: number
  costCents: number | null
  marginPct: number | null
  soldLast30d: number
  status: ProfitStatus
}

export interface CompareRow {
  key: string
  name: string
  variantName: string | null
  categoryName: string
  kind: ItemKind
  /** Una celda por sede, en el orden de `locations` (null = el plato no está en esa sede). */
  cells: Array<CompareCell | null>
  /** Diferencia de costo entre la sede más cara y la más barata (solo costeadas). */
  costSpreadCents: number | null
  costSpreadPct: number | null
  /** Diferencia de margen % entre la mejor y la peor sede. */
  marginSpreadPts: number | null
  /** Sede con el costo más alto (si hay al menos 2 costeadas). */
  priciestLocationId: string | null
}

/**
 * Cruza las filas de cada sede por nombre de plato + variante (las cartas son
 * por sede y los ids de plato no coinciden entre sedes). Solo platos que están
 * en 2 o más sedes, ordenados por la mayor diferencia de costo.
 */
export function compareLocations(locations: LocationRows[]): CompareRow[] {
  const byKey = new Map<string, { sample: ProfitRow; cells: Map<string, CompareCell> }>()
  for (const loc of locations) {
    for (const r of loc.rows) {
      const entry = byKey.get(r.key) ?? { sample: r, cells: new Map<string, CompareCell>() }
      if (!entry.cells.has(loc.locationId)) {
        entry.cells.set(loc.locationId, {
          locationId: loc.locationId,
          priceCents: r.priceCents,
          costCents: r.costCents,
          marginPct: r.marginPct,
          soldLast30d: r.soldLast30d,
          status: r.status,
        })
      }
      byKey.set(r.key, entry)
    }
  }

  const out: CompareRow[] = []
  for (const [key, { sample, cells }] of byKey) {
    if (cells.size < 2) continue
    const costed = [...cells.values()].filter((c) => c.costCents !== null && c.costCents > 0 && c.status !== 'incomplete')
    let costSpreadCents: number | null = null
    let costSpreadPct: number | null = null
    let marginSpreadPts: number | null = null
    let priciestLocationId: string | null = null
    if (costed.length >= 2) {
      const sorted = [...costed].sort((a, b) => a.costCents! - b.costCents!)
      const min = sorted[0]
      const max = sorted[sorted.length - 1]
      costSpreadCents = max.costCents! - min.costCents!
      costSpreadPct = round1((costSpreadCents / min.costCents!) * 100)
      priciestLocationId = costSpreadCents > 0 ? max.locationId : null
      const margins = costed.map((c) => c.marginPct).filter((m): m is number => m !== null)
      if (margins.length >= 2) marginSpreadPts = round1(Math.max(...margins) - Math.min(...margins))
    }
    out.push({
      key,
      name: sample.name,
      variantName: sample.variantName,
      categoryName: sample.categoryName,
      kind: sample.kind,
      cells: locations.map((l) => cells.get(l.locationId) ?? null),
      costSpreadCents,
      costSpreadPct,
      marginSpreadPts,
      priciestLocationId,
    })
  }
  out.sort((a, b) => (b.costSpreadPct ?? -1) - (a.costSpreadPct ?? -1) || a.name.localeCompare(b.name, 'es'))
  return out
}
