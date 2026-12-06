// ============================================================================
// De la carta al catálogo comercial (05/12/2026, etapa 3 de la Tienda)
// ============================================================================
// Los comercios que no son de gastronomía venden desde Catálogo (productos con
// variantes, códigos y stock por variante). Este módulo convierte categorías
// de carta (las de una carta en JSON, una foto o la carta ya cargada) en
// productos del catálogo:
//
//   · Alta rápida de un comercio que no es gastronomía: lo que se cargó como
//     carta va directo al catálogo (lib/provisioning/provision.ts).
//   · Migración de un comercio existente: scripts/catalog/migrate-menu-to-catalog.ts
//     (simulación por defecto; escribe solo con --apply).
//
// Reglas de conversión (planMenuToCatalog, pura):
//   · Cada ítem de la carta → un producto. Su categoría (o la categoría padre,
//     si está en una subcategoría) → la categoría del producto.
//   · Precio: el de la tienda online (takeaway); si el plato tiene variantes,
//     una variante del producto por cada una, con su precio.
//   · Un único grupo de opciones «elegí una» obligatorio y sin subopciones se
//     convierte en variantes (precio base + extra de cada opción).
//   · Otros adicionales (varios grupos, opcionales, «elegí varias»): el
//     catálogo no los maneja → el ítem queda en la carta y se informa.
//   · Varias sedes: el mismo producto (categoría + nombre) se une; si en una
//     sede no está, cambia de precio o está pausado, la variante lleva la
//     oferta de cada sede (precio y disponible), igual que en el panel.
//   · Códigos: se generan a partir del nombre (únicos en el comercio).
// ============================================================================

import { channelPrice } from '@takeasygo/business'
import type { CatalogProductInput } from './validation'

type AnyObj = Record<string, any>

export interface MenuSource {
  locationId: string
  categories: AnyObj[]
}

export interface PlannedProduct {
  input: CatalogProductInput
  /** De dónde sale: por sede, los _id de los ítems de la carta que reemplaza. */
  sources: Array<{ locationId: string; itemId: string }>
}

export interface SkippedItem {
  name: string
  category: string
  reason: string
}

export interface CatalogPlan {
  products: PlannedProduct[]
  skipped: SkippedItem[]
}

const MAX_NAME = 150
const MAX_CATEGORY = 80
const MAX_DESCRIPTION = 2000

/** Base de código a partir del nombre: mayúsculas, sin acentos ni símbolos. */
export function codeBaseFromName(name: string): string {
  const base = String(name ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 16)
    .replace(/-+$/g, '')
  return base || 'PROD'
}

/** Código libre: base, base-2, base-3… (registra el elegido en `taken`). */
export function uniqueCode(base: string, taken: Set<string>): string {
  let code = base
  for (let n = 2; taken.has(code); n++) code = `${base}-${n}`
  taken.add(code)
  return code
}

const https = (url: unknown) => (typeof url === 'string' && /^https:\/\//i.test(url.trim()) ? url.trim().slice(0, 500) : '')

interface VariantDraft { name: string; price: number }

/**
 * Variantes de un ítem de la carta, o el motivo por el que no se puede pasar.
 * `categoryGroups`: grupos de opciones de su categoría (aplican al ítem).
 */
export function itemVariants(item: AnyObj, categoryGroups: AnyObj[] = []): { variants: VariantDraft[] } | { reason: string } {
  const base = channelPrice(item as never, 'takeaway')
  const groups = [...(item?.customizationGroups ?? []), ...(categoryGroups ?? [])]
  const own = Array.isArray(item?.variants) ? item.variants.filter((v: AnyObj) => v?.name) : []

  if (own.length > 0) {
    if (groups.length > 0) return { reason: 'tiene variantes y además adicionales' }
    return { variants: own.map((v: AnyObj) => ({ name: String(v.name).trim(), price: channelPrice(v as never, 'takeaway') })) }
  }
  if (groups.length === 0) return { variants: [{ name: '', price: base }] }
  if (groups.length > 1) return { reason: 'tiene varios grupos de adicionales' }

  const g = groups[0]
  const options = (g?.options ?? []).filter((o: AnyObj) => o?.name)
  const simple = g?.type === 'single' && g?.required === true && options.length > 0
    && options.every((o: AnyObj) => !(o?.subGroups ?? []).length)
  if (!simple) return { reason: 'tiene adicionales opcionales o de varias opciones' }
  return {
    variants: options.map((o: AnyObj) => ({
      name: String(o.name).trim(),
      price: Math.max(0, base + Math.max(0, Math.round(Number(o.extraPrice) || 0))),
    })),
  }
}

interface Draft {
  key: string
  name: string
  description: string
  category: string
  imageUrl: string
  sortOrder: number
  /** variante (por nombre) → precio y disponibilidad por sede */
  variants: Map<string, Map<string, { price: number; available: boolean }>>
  variantOrder: string[]
  sources: Array<{ locationId: string; itemId: string }>
}

/**
 * Plan de conversión (no toca la base). `existingCodes`: códigos que ya usa el
 * comercio en el catálogo (se respetan). `allLocationIds`: todas las sedes del
 * comercio (si un producto está igual en todas, va sin ofertas por sede).
 */
export function planMenuToCatalog(
  menus: MenuSource[],
  opts: { kind?: 'product' | 'service'; existingCodes?: Iterable<string>; allLocationIds?: string[] } = {},
): CatalogPlan {
  const kind = opts.kind ?? 'product'
  const taken = new Set([...(opts.existingCodes ?? [])].map(c => String(c).toUpperCase()))
  const allLocations = opts.allLocationIds?.length ? opts.allLocationIds : menus.map(m => m.locationId)
  const drafts = new Map<string, Draft>()
  const skipped: SkippedItem[] = []
  const skippedKeys = new Set<string>()
  let order = 0

  for (const menu of menus) {
    const cats = [...(menu.categories ?? [])]
      .filter(c => !c?.catalogCategory)
      .sort((a, b) => (a?.sortOrder ?? 0) - (b?.sortOrder ?? 0))
    for (const cat of cats) {
      const catName = String(cat?.name ?? '').trim().slice(0, MAX_CATEGORY)
      const catGroups = cat?.customizationGroups ?? []
      const subs = [...(cat?.subcategories ?? [])].sort((a: AnyObj, b: AnyObj) => (a?.sortOrder ?? 0) - (b?.sortOrder ?? 0))
      const items = [...(cat?.items ?? []), ...subs.flatMap((s: AnyObj) => s?.items ?? [])]
      for (const item of items) {
        if (!item || item.catalogLink?.productId) continue
        const name = String(item.name ?? '').trim()
        if (name.length < 2) continue
        const key = `${catName.toLowerCase()}|${name.toLowerCase()}`
        const conv = itemVariants(item, catGroups)
        if ('reason' in conv) {
          if (!skippedKeys.has(key)) skipped.push({ name, category: catName, reason: conv.reason })
          skippedKeys.add(key)
          continue
        }
        let d = drafts.get(key)
        if (!d) {
          d = {
            key,
            name: name.slice(0, MAX_NAME),
            description: String(item.description ?? '').trim().slice(0, MAX_DESCRIPTION),
            category: catName,
            imageUrl: https(item.imageUrl),
            sortOrder: order++,
            variants: new Map(),
            variantOrder: [],
            sources: [],
          }
          drafts.set(key, d)
        }
        d.sources.push({ locationId: menu.locationId, itemId: String(item._id ?? '') })
        if (!d.imageUrl) d.imageUrl = https(item.imageUrl)
        const available = item.isAvailable !== false
        for (const v of conv.variants) {
          if (!d.variants.has(v.name)) { d.variants.set(v.name, new Map()); d.variantOrder.push(v.name) }
          d.variants.get(v.name)!.set(menu.locationId, { price: v.price, available })
        }
      }
    }
  }
  // Un ítem salteado en una sede no se pasa en ninguna (quedaría a medias).
  for (const k of skippedKeys) drafts.delete(k)

  const products: PlannedProduct[] = []
  for (const d of drafts.values()) {
    const base = codeBaseFromName(d.name)
    const variants = d.variantOrder.map((vName, i) => {
      const perLoc = d.variants.get(vName)!
      const prices = [...perLoc.values()].map(p => p.price)
      const listPrice = prices.length ? prices[0] : 0
      const uniform = allLocations.every(l => perLoc.has(l))
        && prices.every(p => p === listPrice)
        && [...perLoc.values()].every(p => p.available)
      return {
        code: uniqueCode(d.variantOrder.length > 1 ? `${base}-${i + 1}` : base, taken),
        barcode: null,
        name: vName.slice(0, 120),
        options: [],
        listPrice,
        costCents: null,
        offers: uniform ? [] : [...perLoc.entries()].map(([locationId, p]) => ({
          locationId,
          price: p.price === listPrice ? null : p.price,
          available: p.available,
        })),
        isActive: true,
      }
    })
    products.push({
      input: {
        kind,
        name: d.name,
        description: d.description,
        category: d.category,
        brand: '',
        model: '',
        imageUrl: d.imageUrl,
        attributes: [],
        variants,
        status: 'active',
        sortOrder: d.sortOrder,
      },
      sources: d.sources,
    })
  }
  return { products, skipped }
}

/**
 * Categorías de la carta de una sede después de pasar sus ítems al catálogo:
 *   · se quitan los ítems migrados;
 *   · una categoría que quedó vacía pasa a ser del catálogo (conserva _id,
 *     nombre, orden, descripción y foto: la proyección la vuelve a llenar con
 *     los productos de ese nombre);
 *   · las subcategorías vacías se quitan.
 * Pura: no muta la entrada.
 */
export function stripMigratedItems(categories: AnyObj[], migratedItemIds: Set<string>): AnyObj[] {
  return (categories ?? []).map((cat) => {
    if (cat?.catalogCategory) return cat
    const items = (cat.items ?? []).filter((it: AnyObj) => !migratedItemIds.has(String(it?._id)))
    const subcategories = (cat.subcategories ?? [])
      .map((s: AnyObj) => ({ ...s, items: (s.items ?? []).filter((it: AnyObj) => !migratedItemIds.has(String(it?._id))) }))
    const hadMigrated = items.length !== (cat.items ?? []).length
      || subcategories.some((s: AnyObj, i: number) => s.items.length !== ((cat.subcategories ?? [])[i]?.items ?? []).length)
    const keptSubs = subcategories.filter((s: AnyObj) => s.items.length > 0)
    if (hadMigrated && items.length === 0 && keptSubs.length === 0) {
      return { ...cat, name: String(cat.name ?? '').trim().slice(0, MAX_CATEGORY), items: [], subcategories: [], customizationGroups: [], catalogCategory: true }
    }
    return { ...cat, items, ...(Array.isArray(cat.subcategories) ? { subcategories: hadMigrated ? keptSubs : cat.subcategories } : {}) }
  })
}
