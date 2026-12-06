// ============================================================================
// Buscador de la tienda (05/12/2026)
// ============================================================================
// Busca en lo que se muestra de la tienda (carta proyectada: platos de la
// carta e ítems del catálogo comercial). Sin servidor: la tienda ya tiene la
// carta completa de la sede.
//
//   · Sin acentos ni mayúsculas: «cafe» encuentra «Café».
//   · Varias palabras: tienen que aparecer todas, en cualquier campo
//     («funda samsung» encuentra la funda de marca Samsung).
//   · Campos: nombre, descripción, marca, modelo, variantes (nombre, código y
//     código de barras), etiquetas y nombre de la categoría/subcategoría.
//
// Módulo puro (cliente y servidor, sin dependencias).
// ============================================================================

type AnyObj = Record<string, any>

/** Texto comparable: minúsculas, sin acentos, espacios simples. */
export function normalizeSearchText(value: unknown): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/** Palabras de la búsqueda (vacío = sin búsqueda). */
export function searchTokens(query: string): string[] {
  return normalizeSearchText(query).split(' ').filter(Boolean)
}

/** Todo el texto buscable de un ítem, ya normalizado. */
export function itemSearchText(item: AnyObj, categoryName = '', subcategoryName = ''): string {
  const link = item?.catalogLink ?? {}
  const parts: unknown[] = [
    item?.name,
    item?.nameTranslations?.en,
    item?.description,
    link.brand,
    link.model,
    categoryName,
    subcategoryName,
    ...(Array.isArray(item?.tags) ? item.tags : []),
    ...(Array.isArray(item?.variants) ? item.variants.map((v: AnyObj) => v?.name) : []),
    ...(Array.isArray(link.variantCodes)
      ? link.variantCodes.flatMap((v: AnyObj) => [v?.name, v?.code, v?.barcode])
      : []),
    ...(Array.isArray(link.specs) ? link.specs.map((s: AnyObj) => s?.value) : []),
  ]
  return normalizeSearchText(parts.filter(p => p != null && p !== '').join(' '))
}

/** ¿El ítem coincide con todas las palabras? Sin palabras = sí. */
export function itemMatchesTokens(item: AnyObj, tokens: string[], categoryName = '', subcategoryName = ''): boolean {
  if (tokens.length === 0) return true
  const text = itemSearchText(item, categoryName, subcategoryName)
  return tokens.every(t => text.includes(t))
}

export interface ShopSearchHit {
  item: AnyObj
  category: AnyObj
  subcategoryId?: string
}

/**
 * Resultados de la búsqueda en toda la carta, en el orden de la tienda
 * (categoría → ítems directos → subcategorías). `isVisible` decide qué se
 * puede mostrar (disponible, del canal y en horario). Un ítem que aparece en
 * dos lugares se muestra una sola vez.
 */
export function searchShopItems(
  categories: AnyObj[],
  query: string,
  isVisible: (item: AnyObj) => boolean,
  limit = 120,
): ShopSearchHit[] {
  const tokens = searchTokens(query)
  if (tokens.length === 0) return []
  const seen = new Set<string>()
  const hits: ShopSearchHit[] = []
  const consider = (item: AnyObj, category: AnyObj, sub?: AnyObj) => {
    if (hits.length >= limit) return
    const key = String(item?._id ?? '')
    if (!key || seen.has(key) || !isVisible(item)) return
    if (!itemMatchesTokens(item, tokens, category?.name ?? '', sub?.name ?? '')) return
    seen.add(key)
    hits.push({ item, category, ...(sub ? { subcategoryId: String(sub._id) } : {}) })
  }
  for (const category of categories ?? []) {
    for (const item of category?.items ?? []) consider(item, category)
    const subs = [...(category?.subcategories ?? [])].sort((a: AnyObj, b: AnyObj) => (a?.sortOrder ?? 0) - (b?.sortOrder ?? 0))
    for (const sub of subs) for (const item of sub?.items ?? []) consider(item, category, sub)
  }
  return hits
}
