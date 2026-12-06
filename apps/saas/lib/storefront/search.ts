// ============================================================================
// Buscador de la tienda y de la carta pública (05/12/2026; 06/12 búsqueda compartida)
// ============================================================================
// Busca en lo que se muestra (carta proyectada: platos de la carta e ítems del
// catálogo comercial), sin servidor: la página ya tiene la carta de la sede.
// El criterio es el de todo TakeasyGO (@takeasygo/business → search):
//   · sin tildes ni mayúsculas, todas las palabras en cualquier orden;
//   · código / código de barras exacto primero; después empieza con,
//     palabra que empieza con, contiene y, si no hay nada, errores de tipeo;
//   · campos: nombre, marca, modelo, variantes, códigos, etiquetas,
//     categoría/subcategoría, características y descripción.
// ============================================================================

import { matchesSearch, normalizeSearch, prepareSearch, runSearch, searchWords, type SearchFieldInput } from '@takeasygo/business/browser'

type AnyObj = Record<string, any>

/** Texto comparable: minúsculas, sin tildes, espacios simples. */
export function normalizeSearchText(value: unknown): string {
  return normalizeSearch(value)
}

/** Palabras de la búsqueda (vacío = sin búsqueda). */
export function searchTokens(query: string): string[] {
  return searchWords(query)
}

/** Campos buscables de un ítem de la carta, del más importante al menos. */
export function itemSearchFields(item: AnyObj, categoryName = '', subcategoryName = ''): SearchFieldInput[] {
  const link = item?.catalogLink ?? {}
  const codes: SearchFieldInput[] = Array.isArray(link.variantCodes)
    ? link.variantCodes.flatMap((v: AnyObj) => [{ text: v?.code, code: true }, { text: v?.barcode, code: true }, { text: v?.name, weight: 0.7 }])
    : []
  return [
    item?.name,
    { text: item?.nameTranslations?.en, weight: 0.9 },
    { text: link.brand, weight: 0.9 },
    { text: link.model, weight: 0.9 },
    ...codes,
    ...(Array.isArray(item?.variants) ? item.variants.map((v: AnyObj) => ({ text: v?.name, weight: 0.7 })) : []),
    ...(Array.isArray(item?.tags) ? item.tags.map((t: unknown) => ({ text: t, weight: 0.6 })) : []),
    { text: categoryName, weight: 0.5 },
    { text: subcategoryName, weight: 0.5 },
    ...(Array.isArray(link.specs) ? link.specs.map((s: AnyObj) => ({ text: s?.value, weight: 0.4 })) : []),
    { text: item?.description, weight: 0.3 },
  ]
}

/** Todo el texto buscable de un ítem, ya normalizado (diagnóstico y pruebas). */
export function itemSearchText(item: AnyObj, categoryName = '', subcategoryName = ''): string {
  return itemSearchFields(item, categoryName, subcategoryName)
    .map(f => normalizeSearch(f && typeof f === 'object' ? f.text : f))
    .filter(Boolean)
    .join(' ')
}

/** ¿El ítem coincide con todas las palabras? Sin palabras = sí. */
export function itemMatchesTokens(item: AnyObj, tokens: string[], categoryName = '', subcategoryName = ''): boolean {
  if (tokens.length === 0) return true
  return matchesSearch(itemSearchFields(item, categoryName, subcategoryName), tokens.join(' '))
}

export interface ShopSearchHit {
  item: AnyObj
  category: AnyObj
  subcategoryId?: string
}

/**
 * Resultados de la búsqueda en toda la carta, del más parecido al menos
 * (empate: el orden de la carta). `isVisible` decide qué se puede mostrar
 * (disponible, del canal y en horario). Un ítem que aparece en dos lugares se
 * muestra una sola vez.
 */
export function searchShopItems(
  categories: AnyObj[],
  query: string,
  isVisible: (item: AnyObj) => boolean,
  limit = 120,
): ShopSearchHit[] {
  if (searchWords(query).length === 0) return []
  const seen = new Set<string>()
  const pool: Array<ShopSearchHit & { categoryName: string; subcategoryName: string }> = []
  const consider = (item: AnyObj, category: AnyObj, sub?: AnyObj) => {
    const key = String(item?._id ?? '')
    if (!key || seen.has(key) || !isVisible(item)) return
    seen.add(key)
    pool.push({ item, category, ...(sub ? { subcategoryId: String(sub._id) } : {}), categoryName: category?.name ?? '', subcategoryName: sub?.name ?? '' })
  }
  for (const category of categories ?? []) {
    for (const item of category?.items ?? []) consider(item, category)
    const subs = [...(category?.subcategories ?? [])].sort((a: AnyObj, b: AnyObj) => (a?.sortOrder ?? 0) - (b?.sortOrder ?? 0))
    for (const sub of subs) for (const item of sub?.items ?? []) consider(item, category, sub)
  }
  const prepared = prepareSearch(pool, p => itemSearchFields(p.item, p.categoryName, p.subcategoryName))
  return runSearch(prepared, query, { limit }).map(({ item: p }) => ({
    item: p.item,
    category: p.category,
    ...(p.subcategoryId ? { subcategoryId: p.subcategoryId } : {}),
  }))
}
