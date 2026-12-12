import type { MenuCategory, Product, ProductModifier } from "@takeasygo/types"
import { salonPrice } from "./menu-price"
import { halfShare, normalizeHalfPricing, type HalfAndHalfPricing } from "./order"

// ============================================================================
// Aplanado del menú — la ÚNICA regla, compartida POS ⇄ SaaS
// ============================================================================
// Extraído de apps/sync/src/routes/menu.ts. La colección `menus` es anidada
// (categoria → items → customizationGroups → options → subGroups) y el POS
// consume el menú plano: Product[] + MenuCategory[].
//
// Si esta regla viviera en dos lugares, el POS y el SaaS verían menús
// distintos para el mismo catálogo: mitad-y-mitad, grupos heredados de la
// categoría y desactivados por item dejarían de coincidir.
//
// Tipos estructurales a propósito: ni mongoose ni @takeasygo/db. Cualquier
// `.lean()` de un Menu entra tal cual.
// ============================================================================

export type PriceRule = 'sum' | 'max' | 'average'
export type GroupType = 'single' | 'multiple' | 'fixed'

// ---------------------------------------------------------------------------
// Entrada — forma "cruda" de un Menu leído con .lean()
// ---------------------------------------------------------------------------

export interface RawOptionSubGroup {
  name: string
  type?: string
  fixedCount?: number
  required?: boolean
  priceRule?: string
  options?: Array<{ name: string; extraPrice?: number; imageUrl?: string; subGroups?: RawOptionSubGroup[] }>
}

export interface RawGroupOption {
  _id?: unknown
  name: string
  extraPrice?: number
  /** Familia (sección) de la opción, p. ej. «Chocolates». */
  section?: string
  /** Foto propia de la opción. */
  imageUrl?: string
  subGroups?: RawOptionSubGroup[]
}

export interface RawCustomizationGroup {
  _id?: unknown
  name: string
  type?: string
  fixedCount?: number
  /** Tope de opciones cuando el grupo es de selección múltiple (sin límite si falta). */
  maxSelections?: number
  required?: boolean
  priceRule?: string
  options?: RawGroupOption[]
}

export interface RawMenuItem {
  _id?: unknown
  name: string
  description?: string
  price: number
  /** 23/11/2026: si el precio de salón quedó en 0, el POS usa este (menu-price). */
  takeawayPrice?: number | null
  halfPrice?: number
  isAvailable?: boolean
  /** Fase J: motivo de la pausa (manual / stock) y porciones con stock. */
  pausedReason?: 'manual' | 'stock' | null
  stockPortions?: number | null
  imageUrl?: string
  customizationGroups?: RawCustomizationGroup[]
  disabledGroupIds?: string[]
  disabledOptionIds?: string[]
  /** Opciones agotadas de los grupos propios (ids o nombres). */
  soldOutOptionIds?: string[]
  disabledVariantNames?: string[]
  variants?: Array<{ name: string; price?: number; takeawayPrice?: number | null; customizationGroups?: RawCustomizationGroup[]; variantId?: string | null }>
  /** Multi-rubro: ítem proyectado del catálogo comercial. */
  catalogLink?: {
    productId?: string
    kind?: string | null
    defaultVariantId?: string | null
    variantCodes?: Array<{ variantId?: string; name?: string; code?: string; barcode?: string | null }>
  } | null
}

export interface RawMenuSubCategory {
  _id?: unknown
  name: string
  printRole?: 'kitchen' | 'bar' | 'both' | null
  sortOrder?: number
  customizationGroups?: RawCustomizationGroup[]
  items?: RawMenuItem[]
}

export interface RawMenuCategory {
  _id?: unknown
  name: string
  printRole?: 'kitchen' | 'bar' | 'both' | null
  sortOrder?: number
  isAvailable?: boolean
  customizationGroups?: RawCustomizationGroup[]
  /** Opciones agotadas de los grupos de la categoría (alcanza a sus ítems). */
  soldOutOptionIds?: string[]
  items?: RawMenuItem[]
  subcategories?: RawMenuSubCategory[]
}

export interface RawMenu {
  tenantId: { toString(): string } | string
  categories?: RawMenuCategory[]
  /** Fotos de opciones por nombre (Menu.optionImageRegistry): objeto o Map. */
  optionImageRegistry?: Record<string, string> | Map<string, string> | null
}

/** Foto de una opción: la propia o, si no tiene, la del registro por nombre. */
type OptionImageFor = (name: string, own?: string) => string | undefined

const NO_IMAGES: OptionImageFor = (_name, own) => (own && own.trim() ? own : undefined)

/**
 * 11/12/2026: el POS no mostraba las fotos de las opciones. La carta online
 * usa la foto propia de la opción o la del registro por nombre de la carta
 * (`optionImageRegistry`); el POS ahora recibe la misma. El nombre se busca
 * exacto y, si no está, sin distinguir mayúsculas ni espacios de más.
 */
export function optionImageResolver(registry: RawMenu['optionImageRegistry']): OptionImageFor {
  const entries: Array<[string, string]> = !registry
    ? []
    : registry instanceof Map
      ? [...registry.entries()]
      : Object.entries(registry)
  const exact = new Map<string, string>()
  const loose = new Map<string, string>()
  const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase()
  for (const [name, url] of entries) {
    if (typeof url !== 'string' || !url.trim()) continue
    exact.set(name, url)
    if (!loose.has(norm(name))) loose.set(norm(name), url)
  }
  if (exact.size === 0) return NO_IMAGES
  return (name, own) => (own && own.trim() ? own : exact.get(name) ?? loose.get(norm(name)))
}

export interface FlatMenuResult {
  products: Product[]
  categories: MenuCategory[]
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** ObjectId o string → string. `undefined`/`null` → '' (nunca 'undefined'). */
function oid(value: unknown): string {
  return value === undefined || value === null ? '' : String(value)
}

function toPriceRule(value: string | undefined): PriceRule {
  return value === 'max' || value === 'average' ? value : 'sum'
}

function toGroupType(value: string | undefined): GroupType | undefined {
  return value === 'single' || value === 'multiple' || value === 'fixed' ? value : undefined
}

// ---------------------------------------------------------------------------
// Subgrupos de una opción (profundidad 2 en el catálogo)
// ---------------------------------------------------------------------------

function flattenSubGroups(groups: RawOptionSubGroup[], imageFor: OptionImageFor = NO_IMAGES): ProductModifier[] {
  return groups.map((g) => ({
    name: g.name,
    type: toGroupType(g.type),
    fixedCount: g.fixedCount,
    required: g.required ?? false,
    priceRule: toPriceRule(g.priceRule),
    options: (g.options ?? []).map((o) => {
      const option: ProductModifier['options'][number] = { name: o.name, price: o.extraPrice ?? 0 }
      const image = imageFor(o.name, o.imageUrl)
      if (image) option.imageUrl = image
      return option
    }),
  }))
}

// ---------------------------------------------------------------------------
// Un menú anidado → productos + categorías planos
// ---------------------------------------------------------------------------

/**
 * Grupo con el que el POS elige la variante del plato (tamaño, porción…).
 * Las variantes no son grupos de personalización en la colección: sin este
 * grupo el POS no podía elegirlas (bug 11/11/2026: platos con variantes
 * llegaban sin opciones y se cobraban al precio base).
 */
export const VARIANT_GROUP_NAME = 'Variante'

/** Un grupo del catálogo → modificador del POS, sin las opciones desactivadas. */
function toModifier(g: RawCustomizationGroup, disabledOptions: readonly string[], soldOut: ReadonlySet<string> = new Set(), imageFor: OptionImageFor = NO_IMAGES): ProductModifier {
  const type = toGroupType(g.type)
  return {
    name: g.name,
    type,
    fixedCount: g.fixedCount,
    required: g.required ?? false,
    maxSelections:
      type === 'fixed'
        ? (g.fixedCount ?? 1)
        : type === 'single'
          ? 1
          : g.maxSelections,
    priceRule: toPriceRule(g.priceRule),
    options: (g.options ?? [])
      .filter(
        (o) =>
          !disabledOptions.includes(oid(o._id)) &&
          !disabledOptions.includes(o.name)
      )
      .map((o) => {
        const id = oid(o._id)
        const option: ProductModifier['options'][number] = {
          name: o.name,
          price: o.extraPrice ?? 0,
          subGroups:
            o.subGroups && o.subGroups.length > 0
              ? flattenSubGroups(o.subGroups, imageFor)
              : undefined,
        }
        const image = imageFor(o.name, o.imageUrl)
        if (image) option.imageUrl = image
        // Sabores del día: id para marcar/reponer desde el POS, familia y agotado.
        if (id) option.id = id
        if (o.section) option.section = o.section
        if ((id && soldOut.has(id)) || soldOut.has(o.name)) option.soldOut = true
        return option
      }),
  }
}

/** Un ítem del catálogo → Product, con los grupos heredados ya resueltos. */
function flattenItem(
  item: RawMenuItem,
  inheritedGroups: RawCustomizationGroup[],
  tenantId: string,
  categoryName: string,
  subcategoryId?: string,
  /** Fase J: categoría pausada ⇒ todos sus ítems quedan faltantes. */
  categoryAvailable = true,
  /** Etapa 4 del POS offline: estación de la comanda (como printRoles.ts del server). */
  printRole: 'kitchen' | 'bar' | 'both' = 'kitchen',
  /** Agotadas de la categoría: se suman a las del ítem. */
  categorySoldOut: readonly string[] = [],
  /** 21/11/2026: id de la categoría de primer nivel (promos de descuento). */
  categoryId?: string,
  /** 11/12/2026: fotos de las opciones (propia o registro de la carta). */
  imageFor: OptionImageFor = NO_IMAGES
): Product {
  const disabledGroups = item.disabledGroupIds ?? []
  const disabledOptions = item.disabledOptionIds ?? []
  const soldOut = new Set<string>([...categorySoldOut, ...(item.soldOutOptionIds ?? [])])

  const allGroups = [...inheritedGroups, ...(item.customizationGroups ?? [])].filter(
    (g) => !disabledGroups.includes(oid(g._id)) && !disabledGroups.includes(g.name)
  )

  const topModifiers = allGroups.map((g) => toModifier(g, disabledOptions, soldOut, imageFor))

  // Variantes (no desactivadas y con precio): grupo obligatorio de una sola
  // elección, primero en la hoja. El precio del plato pasa a ser el de la
  // variante más barata y cada opción suma la diferencia, así el contrato de
  // precios no cambia (unitPrice = product.price + modificadores, en
  // centavos). Los grupos propios de cada variante cuelgan de su opción
  // (subgrupos), salvo los que ya estaban declarados arriba o desactivados.
  // 23/11/2026: precio de salón en 0 con precio para llevar → vale ese (antes
  // el POS vendía a $0 los platos cargados solo con «Para llevar»).
  const variants = (item.variants ?? []).filter(
    (v) => !(item.disabledVariantNames ?? []).includes(v.name) && (typeof v.price === 'number' || typeof v.takeawayPrice === 'number') && salonPrice(v) >= 0
  )
  let price = salonPrice(item)
  let variantModifier: ProductModifier | null = null
  if (variants.length > 0) {
    price = Math.min(...variants.map((v) => salonPrice(v)))
    const topNames = new Set(allGroups.map((g) => g.name))
    const groupName = topNames.has(VARIANT_GROUP_NAME) ? `${VARIANT_GROUP_NAME} del plato` : VARIANT_GROUP_NAME
    variantModifier = {
      name: groupName,
      type: 'single',
      required: true,
      maxSelections: 1,
      priceRule: 'sum',
      options: variants.map((v) => {
        const own = (v.customizationGroups ?? []).filter(
          (vg) =>
            !topNames.has(vg.name) &&
            !disabledGroups.includes(oid(vg._id)) &&
            !disabledGroups.includes(vg.name)
        )
        return {
          name: v.name,
          price: salonPrice(v) - price,
          subGroups: own.length > 0 ? own.map((vg) => toModifier(vg, disabledOptions, soldOut, imageFor)) : undefined,
        }
      }),
    }
  }

  const allModifiers = variantModifier ? [variantModifier, ...topModifiers] : topModifiers
  const modifiers: ProductModifier[] | undefined = allModifiers.length > 0 ? allModifiers : undefined

  const product: Product = {
    id: oid(item._id),
    tenantId,
    name: item.name,
    description: item.description ?? '',
    price,
    category: categoryName,
    isAvailable: (item.isAvailable ?? true) && categoryAvailable,
    modifiers,
    printRole,
  }
  if (!product.isAvailable) {
    product.unavailableReason = item.isAvailable === false && item.pausedReason === 'stock' ? 'stock' : 'manual'
  }
  if (typeof item.stockPortions === 'number') product.stockPortions = item.stockPortions
  if (categoryId) product.categoryId = categoryId
  if (subcategoryId) product.subcategoryId = subcategoryId
  if (item.halfPrice !== undefined && item.halfPrice !== null) {
    product.halfPrice = item.halfPrice
  }
  // Mitad y mitad: sabor elegible si tiene variante «Grande» con precio (misma
  // regla que la carta online).
  const grande = variants.find((v) => v.name.toLowerCase() === 'grande')
  if (grande && salonPrice(grande) > 0) {
    product.halfFlavor = { grande: salonPrice(grande), halfPrice: typeof item.halfPrice === 'number' && item.halfPrice > 0 ? item.halfPrice : null }
  }
  if (item.imageUrl) product.imageUrl = item.imageUrl
  const link = item.catalogLink
  if (link?.productId) {
    product.catalog = {
      productId: String(link.productId),
      kind: link.kind === 'service' ? 'service' : 'product',
      defaultVariantId: link.defaultVariantId ? String(link.defaultVariantId) : null,
      variants: (link.variantCodes ?? [])
        .filter((v) => v?.variantId)
        .map((v) => ({ variantId: String(v.variantId), name: String(v.name ?? ''), code: String(v.code ?? ''), barcode: v.barcode ? String(v.barcode) : null })),
    }
  }
  return product
}

export interface FlattenOptions {
  /** Regla de cobro de la mitad y mitad del comercio (default 'max'). */
  halfPricing?: HalfAndHalfPricing | string | null
}

export function flattenMenu(doc: RawMenu, opts: FlattenOptions = {}): FlatMenuResult {
  const products: Product[] = []
  const categories: MenuCategory[] = []
  const tenantId = oid(doc.tenantId)
  const imageFor = optionImageResolver(doc.optionImageRegistry)

  for (const cat of doc.categories ?? []) {
    const categoryId = oid(cat._id)
    categories.push({
      id: categoryId,
      name: cat.name,
      sortOrder: cat.sortOrder ?? 0,
      isVisible: cat.isAvailable ?? true,
    })

    // Los grupos de customización de la categoría se heredan a cada item.
    const inheritedGroups = cat.customizationGroups ?? []

    const categoryAvailable = cat.isAvailable ?? true
    for (const item of cat.items ?? []) {
      products.push(flattenItem(item, inheritedGroups, tenantId, cat.name, undefined, categoryAvailable, cat.printRole ?? 'kitchen', cat.soldOutOptionIds ?? [], categoryId, imageFor))
    }

    // D13 — subcategorías: cada una es una MenuCategory con `parentId`. Sus
    // ítems heredan los grupos de la categoría Y los de la subcategoría, y
    // conservan `category` = nombre del padre (los filtros por categoría del
    // POS siguen funcionando sin conocer la jerarquía).
    for (const sub of cat.subcategories ?? []) {
      const subId = oid(sub._id)
      categories.push({
        id: subId,
        name: sub.name,
        sortOrder: sub.sortOrder ?? 0,
        isVisible: true,
        parentId: categoryId,
      })
      const subGroups = [...inheritedGroups, ...(sub.customizationGroups ?? [])]
      for (const item of sub.items ?? []) {
        products.push(flattenItem(item, subGroups, tenantId, cat.name, subId, categoryAvailable, sub.printRole ?? cat.printRole ?? 'kitchen', cat.soldOutOptionIds ?? [], categoryId, imageFor))
      }
    }
  }

  injectHalfPriceModifiers(products, normalizeHalfPricing(opts.halfPricing))

  return { products, categories }
}

// ---------------------------------------------------------------------------
// Mitad y mitad — modificadores sintéticos inyectados en el plano
// ---------------------------------------------------------------------------

/**
 * Los productos con `halfPrice` necesitan en el POS tres grupos artificiales
 * (`__half_type`, `__half_first`, `__half_second`) que no existen en el
 * catálogo: los arma el server para que todos los dispositivos calculen el
 * mismo precio de "mitad y mitad".
 */
export function injectHalfPriceModifiers(products: Product[], rule: HalfAndHalfPricing = 'max'): void {
  // Los sabores se combinan dentro de la misma (sub)categoría: una pizza de
  // la subcategoría "Especiales" no se mezcla con las "Clásicas".
  const byCategory = new Map<string, Product[]>()
  for (const p of products) {
    const key = `${p.category}\u0000${p.subcategoryId ?? ''}`
    const list = byCategory.get(key) ?? []
    list.push(p)
    byCategory.set(key, list)
  }

  for (const [, catProducts] of byCategory) {
    // Sabores con Grande (misma regla que la carta online). Cada opción vale
    // lo que aporta el sabor según la regla del comercio (lib order: halfShare);
    // el POS suma o toma el máximo según product.halfPricing.
    const halfPriceItems = catProducts.filter((p) => p.halfFlavor)
    if (halfPriceItems.length < 2) continue

    const flavorOptions = halfPriceItems.map((p) => ({
      name: p.name,
      price: halfShare(p.halfFlavor!.grande, p.halfFlavor!.halfPrice, rule),
    }))

    for (const product of halfPriceItems) {
      product.halfPricing = rule
      const existingMods = product.modifiers ?? []
      const tipoGroup: ProductModifier = {
        name: '__half_type',
        type: 'single',
        required: true,
        maxSelections: 1,
        priceRule: 'sum',
        options: [
          { name: 'Un sabor', price: 0 },
          { name: 'Mitad y mitad', price: 0 },
        ],
      }
      const firstHalfGroup: ProductModifier = {
        name: '__half_first',
        type: 'single',
        required: true,
        maxSelections: 1,
        priceRule: 'sum',
        options: flavorOptions,
      }
      const secondHalfGroup: ProductModifier = {
        name: '__half_second',
        type: 'single',
        required: true,
        maxSelections: 1,
        priceRule: 'sum',
        options: flavorOptions,
      }
      product.modifiers = [tipoGroup, firstHalfGroup, secondHalfGroup, ...existingMods]
    }
  }
}

// ---------------------------------------------------------------------------
// Snapshot: uno o varios menús → el blob que consume el POS
// ---------------------------------------------------------------------------

/**
 * Fusiona todos los menú activos de la sede, deduplica categorías por nombre
 * (dos sedes pueden compartir categoría) y las ordena por `sortOrder`.
 *
 * El `version`/`tenantId`/`signature` del `MenuSnapshot` los arma el caller.
 */
export function flattenMenuSnapshot(menus: readonly RawMenu[], opts: FlattenOptions = {}): FlatMenuResult {
  const products: Product[] = []
  const categories: MenuCategory[] = []

  for (const menu of menus) {
    const flat = flattenMenu(menu, opts)
    products.push(...flat.products)
    categories.push(...flat.categories)
  }

  // Primer nivel: dedup por nombre (dos menús de la sede pueden compartir
  // categoría). Se recuerda qué id sobrevivió para cada nombre.
  const topIdByName = new Map<string, string>()
  const topNameById = new Map<string, string>()
  const deduped: MenuCategory[] = []
  for (const c of categories) {
    if (c.parentId) continue
    topNameById.set(c.id, c.name)
    if (topIdByName.has(c.name)) continue
    topIdByName.set(c.name, c.id)
    deduped.push(c)
  }

  // Subcategorías: el padre puede haber sido deduplicado → se reapunta al id
  // que sobrevivió, y se deduplican por (padre, nombre).
  const subIdRemap = new Map<string, string>()
  const seenSub = new Map<string, string>()
  for (const c of categories) {
    if (!c.parentId) continue
    const parentName = topNameById.get(c.parentId)
    const parentId = parentName !== undefined ? topIdByName.get(parentName) : undefined
    if (!parentId) continue
    const key = `${parentId}\u0000${c.name}`
    const kept = seenSub.get(key)
    if (kept) {
      subIdRemap.set(c.id, kept)
      continue
    }
    seenSub.set(key, c.id)
    deduped.push({ ...c, parentId })
  }

  for (const p of products) {
    if (p.subcategoryId && subIdRemap.has(p.subcategoryId)) {
      p.subcategoryId = subIdRemap.get(p.subcategoryId)
    }
  }

  return { products, categories: deduped.sort((a, b) => a.sortOrder - b.sortOrder) }
}
