// ============================================================================
// De la carta al catálogo — operaciones con base de datos (05/12/2026)
// ============================================================================
// · importCategoriesToCatalog: alta rápida de un comercio que no es
//   gastronomía (la carta cargada va al catálogo).
// · migrateMenuToCatalog: comercio existente; por defecto SOLO simula (no
//   escribe). Con apply: crea los productos, saca de la carta los ítems
//   pasados y proyecta el catálogo a las sedes. La usa
//   scripts/catalog/migrate-menu-to-catalog.ts, que antes guarda un respaldo.
// Reglas de conversión: lib/catalog/from-menu.ts. Todo filtrado por tenantId.
// ============================================================================

import mongoose from 'mongoose'
import CatalogProduct from '@/models/CatalogProduct'
import Menu from '@/models/Menu'
import Location from '@/models/Location'
import InventorySKU from '@/models/InventorySKU'
import InventoryRecipe from '@/models/InventoryRecipe'
import { ensureMerchandiseSkus, saveCatalogProduct, syncCatalogToLocations } from './service'
import { parseCatalogProductInput } from './validation'
import { planMenuToCatalog, stripMigratedItems, type CatalogPlan, type MenuSource, type SkippedItem } from './from-menu'

type AnyObj = Record<string, any>

async function existingCodes(tenantId: mongoose.Types.ObjectId): Promise<string[]> {
  const docs = await CatalogProduct.find({ tenantId }).select('variants.code').lean<Array<{ variants?: Array<{ code?: string }> }>>()
  return docs.flatMap(d => (d.variants ?? []).map(v => String(v.code ?? ''))).filter(Boolean)
}

/**
 * Crea los productos del plan (validados como en el panel) y sus insumos de
 * mercadería. Si uno falla, borra lo creado y vuelve a lanzar el error: o se
 * crean todos o ninguno.
 */
async function createPlannedProducts(tenantId: mongoose.Types.ObjectId, plan: CatalogPlan, locationIds: Set<string>) {
  const created: Array<{ _id: mongoose.Types.ObjectId; variants: Array<{ _id: unknown }> }> = []
  try {
    for (const p of plan.products) {
      const input = parseCatalogProductInput(p.input, locationIds)
      const doc = await saveCatalogProduct(tenantId, null, input)
      if (!doc) throw new Error(`No se pudo crear «${p.input.name}»`)
      const obj = doc.toObject() as AnyObj
      created.push({ _id: obj._id, variants: obj.variants ?? [] })
      await ensureMerchandiseSkus(tenantId, obj as never)
    }
    return created
  } catch (err) {
    const ids = created.map(c => c._id)
    const variantIds = created.flatMap(c => c.variants.map(v => String(v._id)))
    await InventorySKU.deleteMany({ tenantId, catalogVariantId: { $in: variantIds } }).catch(() => undefined)
    await CatalogProduct.deleteMany({ tenantId, _id: { $in: ids } }).catch(() => undefined)
    throw err
  }
}

/** Da _id a los ítems que no lo tienen (cartas recién leídas de un JSON o una foto). */
export function ensureItemIds(categories: AnyObj[]): AnyObj[] {
  const withId = (it: AnyObj) => (it?._id ? it : { ...it, _id: new mongoose.Types.ObjectId() })
  return (categories ?? []).map(c => ({
    ...c,
    items: (c.items ?? []).map(withId),
    ...(Array.isArray(c.subcategories) ? { subcategories: c.subcategories.map((s: AnyObj) => ({ ...s, items: (s.items ?? []).map(withId) })) } : {}),
  }))
}

export interface ImportResult {
  products: number
  variants: number
  skipped: SkippedItem[]
  /** Lo que queda en la carta (los ítems que el catálogo no maneja). */
  remainingCategories: AnyObj[]
}

/**
 * Alta rápida: la carta del alta (igual en todas las sedes) pasa al catálogo.
 * Devuelve las categorías que quedan en la carta de cada sede (solo lo que no
 * se pudo pasar). No guarda la carta: lo hace quien llama.
 */
export async function importCategoriesToCatalog(
  tenantId: mongoose.Types.ObjectId,
  categories: AnyObj[],
  locationIds: string[],
  kind: 'product' | 'service' = 'product',
): Promise<ImportResult> {
  const cats = ensureItemIds(categories)
  if (!locationIds.length) return { products: 0, variants: 0, skipped: [], remainingCategories: cats }
  const source: MenuSource = { locationId: locationIds[0], categories: cats }
  const plan = planMenuToCatalog([source], { kind, existingCodes: await existingCodes(tenantId), allLocationIds: [locationIds[0]] })
  if (plan.products.length === 0) return { products: 0, variants: 0, skipped: plan.skipped, remainingCategories: cats }
  await createPlannedProducts(tenantId, plan, new Set(locationIds))
  const migrated = new Set(plan.products.flatMap(p => p.sources.map(s => s.itemId)))
  // En el alta las categorías vacías no hacen falta: la proyección crea las del catálogo.
  const remaining = stripMigratedItems(cats, migrated).filter(c => !c.catalogCategory)
  return {
    products: plan.products.length,
    variants: plan.products.reduce((n, p) => n + p.input.variants.length, 0),
    skipped: plan.skipped,
    remainingCategories: remaining,
  }
}

export interface MigrationReport {
  applied: boolean
  locations: number
  products: Array<{ name: string; category: string; variants: Array<{ code: string; name: string; listPrice: number; offers: number }> }>
  skipped: SkippedItem[]
  /** Pedidos que nombran ítems que se pasan (quedan con su nombre y precio de siempre). */
  ordersReferencing: number
  /** Respaldo de las cartas antes de tocar nada (solo con apply). */
  backup: Array<{ menuId: string; locationId: string; categories: AnyObj[] }> | null
  sync: { menus: number; items: number } | null
}

/**
 * Migra la carta de un comercio al catálogo. Por defecto simula (no escribe).
 * Un ítem con receta de inventario no se pasa (cambiaría su identificador y
 * la receta quedaría huérfana): se informa para pasarlo a mano.
 */
export async function migrateMenuToCatalog(
  tenantId: mongoose.Types.ObjectId,
  opts: { apply?: boolean; kind?: 'product' | 'service'; countOrders?: (itemIds: string[]) => Promise<number> } = {},
): Promise<MigrationReport> {
  const [menus, locations, codes] = await Promise.all([
    Menu.find({ tenantId }).lean<Array<{ _id: mongoose.Types.ObjectId; locationId: mongoose.Types.ObjectId; categories?: AnyObj[] }>>(),
    Location.find({ tenantId }).select('_id').lean<Array<{ _id: mongoose.Types.ObjectId }>>(),
    existingCodes(tenantId),
  ])
  const sources: MenuSource[] = menus.filter(m => m.locationId).map(m => ({ locationId: String(m.locationId), categories: m.categories ?? [] }))
  const allLocationIds = locations.map(l => String(l._id))
  const plan = planMenuToCatalog(sources, { kind: opts.kind, existingCodes: codes, allLocationIds })

  // Ítems con receta: quedan en la carta.
  const itemIds = plan.products.flatMap(p => p.sources.map(s => s.itemId))
  const withRecipe = new Set(
    (await InventoryRecipe.find({ tenantId, menuItemId: { $in: itemIds } }).select('menuItemId').lean<Array<{ menuItemId: string | null }>>())
      .map(r => String(r.menuItemId)),
  )
  if (withRecipe.size > 0) {
    plan.products = plan.products.filter((p) => {
      const blocked = p.sources.some(s => withRecipe.has(s.itemId))
      if (blocked) plan.skipped.push({ name: p.input.name, category: p.input.category, reason: 'tiene receta de inventario (pasarlo a mano desde Catálogo)' })
      return !blocked
    })
  }

  const report: MigrationReport = {
    applied: false,
    locations: allLocationIds.length,
    products: plan.products.map(p => ({
      name: p.input.name,
      category: p.input.category,
      variants: p.input.variants.map(v => ({ code: v.code, name: v.name, listPrice: v.listPrice, offers: v.offers.length })),
    })),
    skipped: plan.skipped,
    ordersReferencing: opts.countOrders ? await opts.countOrders(plan.products.flatMap(p => p.sources.map(s => s.itemId))) : 0,
    backup: null,
    sync: null,
  }
  if (!opts.apply || plan.products.length === 0) return report

  report.backup = menus.map(m => ({ menuId: String(m._id), locationId: String(m.locationId), categories: JSON.parse(JSON.stringify(m.categories ?? [])) }))

  // 1. Productos (todos o ninguno). 2. Sacar de la carta lo pasado. 3. Proyectar.
  await createPlannedProducts(tenantId, plan, new Set(allLocationIds))
  const migratedByLocation = new Map<string, Set<string>>()
  for (const p of plan.products) for (const s of p.sources) {
    const set = migratedByLocation.get(s.locationId) ?? new Set<string>()
    set.add(s.itemId)
    migratedByLocation.set(s.locationId, set)
  }
  for (const m of menus) {
    const migrated = migratedByLocation.get(String(m.locationId))
    if (!migrated?.size) continue
    const doc = await Menu.findOne({ _id: m._id, tenantId })
    if (!doc) continue
    doc.set('categories', stripMigratedItems(doc.toObject().categories ?? [], migrated))
    await doc.save()
  }
  report.sync = await syncCatalogToLocations(tenantId)
  report.applied = true
  return report
}
