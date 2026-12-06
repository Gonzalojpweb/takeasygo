// ============================================================================
// Búsqueda compartida de TakeasyGO (06/12/2026) — SaaS, menú público, POS y Sync
// ============================================================================
// Un solo criterio de búsqueda en todo el sistema:
//
//   · Normalización: minúsculas, sin tildes, sin signos y sin espacios de más.
//     «MILANESA», «milanésa» y «Milanesa» son lo mismo.
//   · Palabras: todas las palabras de la búsqueda tienen que aparecer, en
//     cualquier orden y en cualquier campo («pizza muza»).
//   · Orden: código exacto > empieza con > alguna palabra empieza con >
//     contiene > con error de tipeo. Empates: el criterio de cada pantalla
//     (más vendidos, alfabético…) y, si no hay, el orden original.
//   · Errores de tipeo: una letra de diferencia en palabras de 4 a 7 letras,
//     dos desde 8 («milaneza» → «milanesa»). Solo entran cuando no hay ningún
//     resultado sin errores, para no llenar la lista de ruido.
//
// Puro (sin dependencias ni DOM): se usa igual en el navegador, el POS sin
// conexión y el servidor. Para listas chicas y medianas (miles de ítems) se
// prepara una vez (prepareSearch) y cada tecla solo compara.
//
// Servidor (Mongo): searchRegexSources arma expresiones que ignoran tildes,
// una por palabra, para combinar con $and/$or SIEMPRE después del tenantId.
// ============================================================================

// ─── Normalización ───────────────────────────────────────────────────────────

/** Texto comparable: minúsculas, sin tildes, signos → espacio, espacios simples. */
export function normalizeSearch(text: unknown): string {
  if (text == null) return ''
  return String(text)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/** Palabras de un texto (ya normalizadas). */
export function searchWords(text: unknown): string[] {
  const n = normalizeSearch(text)
  return n ? n.split(' ') : []
}

/** Código comparable (sin espacios ni guiones): «fun-neg» = «FUN NEG» = «funneg». */
export function normalizeSearchCode(text: unknown): string {
  return normalizeSearch(text).replace(/ /g, '')
}

// ─── Distancia de edición (con límite) ───────────────────────────────────────

/**
 * Distancia de Damerau-Levenshtein (transposición de vecinas incluida) con
 * corte: devuelve max + 1 apenas se sabe que supera `max`.
 */
// Filas reutilizables (sin reservar memoria en cada comparación: cada tecla
// puede comparar miles de palabras en una tablet modesta).
let rowA = new Int32Array(64)
let rowB = new Int32Array(64)
let rowC = new Int32Array(64)

export function editDistance(a: string, b: string, max = 2): number {
  if (a === b) return 0
  const n = a.length
  const m = b.length
  if (Math.abs(n - m) > max) return max + 1
  if (m + 1 > rowA.length) {
    rowA = new Int32Array(m + 1)
    rowB = new Int32Array(m + 1)
    rowC = new Int32Array(m + 1)
  }
  let prevPrev = rowA
  let prev = rowB
  let cur = rowC
  for (let j = 0; j <= m; j++) prev[j] = j
  for (let i = 1; i <= n; i++) {
    cur[0] = i
    let rowMin = i
    const ai = a.charCodeAt(i - 1)
    const aPrev = i > 1 ? a.charCodeAt(i - 2) : -1
    for (let j = 1; j <= m; j++) {
      const bj = b.charCodeAt(j - 1)
      const cost = ai === bj ? 0 : 1
      let v = prev[j] + 1
      const ins = cur[j - 1] + 1
      if (ins < v) v = ins
      const sub = prev[j - 1] + cost
      if (sub < v) v = sub
      if (i > 1 && j > 1 && ai === b.charCodeAt(j - 2) && aPrev === bj) {
        const tr = prevPrev[j - 2] + 1
        if (tr < v) v = tr
      }
      cur[j] = v
      if (v < rowMin) rowMin = v
    }
    if (rowMin > max) return max + 1
    const t = prevPrev
    prevPrev = prev
    prev = cur
    cur = t
  }
  return prev[m]
}

/** Errores de tipeo permitidos según el largo de la palabra buscada. */
export function typoBudget(wordLength: number): number {
  if (wordLength < 4) return 0
  if (wordLength < 8) return 1
  return 2
}

// ─── Índice y coincidencias ──────────────────────────────────────────────────

/** Campo buscable: texto, peso (el nombre pesa más que la descripción) y si es un código. */
export interface SearchField {
  text: unknown
  /** Peso del campo (por defecto 1; el primero suele ser el nombre). */
  weight?: number
  /** Código / SKU / código de barras: el texto completo igual gana a todo. */
  code?: boolean
}

export type SearchFieldInput = SearchField | string | number | null | undefined

export type SearchTier = 'code' | 'prefix' | 'word' | 'contains' | 'fuzzy'

const TIER_SCORE: Record<SearchTier, number> = { code: 1000, prefix: 100, word: 80, contains: 50, fuzzy: 20 }
const TIER_RANK: Record<SearchTier, number> = { code: 0, prefix: 1, word: 2, contains: 3, fuzzy: 4 }

interface PreparedField { norm: string; words: string[]; compact: string; weight: number; code: boolean }

export interface PreparedEntry<T> { item: T; index: number; fields: PreparedField[] }

export interface PreparedSearch<T> { entries: PreparedEntry<T>[] }

export interface SearchHit<T> {
  item: T
  /** Peor coincidencia entre las palabras (define el grupo en el orden). */
  tier: SearchTier
  score: number
  /** Posición en la lista original. */
  index: number
}

export interface SearchOptions<T> {
  /** Máximo de resultados (sin límite por defecto). */
  limit?: number
  /** Desempate dentro del mismo grupo (por defecto: orden original). */
  tieBreak?: (a: T, b: T) => number
  /** Permitir errores de tipeo cuando no hay resultados exactos (por defecto sí). */
  fuzzy?: boolean
}

function toField(f: SearchFieldInput, i: number): PreparedField | null {
  if (f == null || f === '') return null
  const field: SearchField = typeof f === 'object' ? f : { text: f }
  const norm = normalizeSearch(field.text)
  if (!norm) return null
  return {
    norm,
    words: norm.split(' '),
    compact: norm.replace(/ /g, ''),
    // El primer campo (el nombre) pesa un poco más si no se indicó otra cosa.
    weight: field.weight ?? (i === 0 ? 1.2 : 1),
    code: field.code === true,
  }
}

/** Prepara una lista para buscar muchas veces (cada tecla) sin volver a normalizar. */
export function prepareSearch<T>(items: readonly T[], getFields: (item: T) => SearchFieldInput[]): PreparedSearch<T> {
  const entries: PreparedEntry<T>[] = []
  items.forEach((item, index) => {
    const fields = getFields(item).map(toField).filter((f): f is PreparedField => f !== null)
    entries.push({ item, index, fields })
  })
  return { entries }
}

/** Mejor coincidencia de una palabra en un campo (null = no aparece). */
function matchToken(token: string, field: PreparedField, allowFuzzy: boolean): SearchTier | null {
  if (field.norm.startsWith(token)) return 'prefix'
  if (field.words.some(w => w.startsWith(token))) return 'word'
  // «Contiene» solo desde 2 letras: «1» no tiene que traer «21» (sí «10» por palabra).
  if (token.length >= 2 && (field.norm.includes(token) || field.compact.includes(token))) return 'contains'
  if (!allowFuzzy) return null
  const budget = typoBudget(token.length)
  if (budget === 0) return null
  const t0 = token.charCodeAt(0)
  const t1 = token.charCodeAt(1)
  for (const w of field.words) {
    if (w.length < 3) continue
    // Atajo barato: con un solo error, alguna de las dos primeras letras coincide
    // (cambio, falta, sobra o inversión de una letra).
    const w0 = w.charCodeAt(0)
    const w1 = w.charCodeAt(1)
    if (budget === 1 && w0 !== t0 && w0 !== t1 && w1 !== t0 && w1 !== t1) continue
    if (Math.abs(w.length - token.length) <= budget && editDistance(token, w, budget) <= budget) return 'fuzzy'
    // Palabra a medio escribir: «milanez» contra el comienzo de «milanesa».
    if (w.length > token.length) {
      for (let len = token.length - 1; len <= token.length + 1; len++) {
        if (len < 4) continue
        if (editDistance(token, w.slice(0, len), budget) <= budget) return 'fuzzy'
      }
    }
  }
  return null
}

function scoreEntry<T>(entry: PreparedEntry<T>, tokens: string[], queryCompact: string, allowFuzzy: boolean): SearchHit<T> | null {
  if (entry.fields.length === 0) return null
  // Código / SKU exacto: gana a todo.
  if (queryCompact && entry.fields.some(f => f.code && f.compact === queryCompact)) {
    return { item: entry.item, tier: 'code', score: TIER_SCORE.code, index: entry.index }
  }
  let worst: SearchTier = 'prefix'
  let score = 0
  for (const token of tokens) {
    let best: { tier: SearchTier; value: number } | null = null
    for (const f of entry.fields) {
      const tier = matchToken(token, f, allowFuzzy)
      if (!tier) continue
      const value = TIER_SCORE[tier] * f.weight
      if (!best || value > best.value) best = { tier, value }
    }
    if (!best) return null
    score += best.value
    if (TIER_RANK[best.tier] > TIER_RANK[worst]) worst = best.tier
  }
  // Toda la búsqueda como comienzo del nombre: arriba de todo.
  const first = entry.fields[0]
  if (first && first.norm.startsWith(tokens.join(' '))) score += 40
  return { item: entry.item, tier: worst, score, index: entry.index }
}

function sortHits<T>(hits: SearchHit<T>[], tieBreak?: (a: T, b: T) => number): SearchHit<T>[] {
  return hits.sort((a, b) =>
    TIER_RANK[a.tier] - TIER_RANK[b.tier]
    || b.score - a.score
    || (tieBreak ? tieBreak(a.item, b.item) : 0)
    || a.index - b.index)
}

/**
 * Busca en una lista preparada. Primero sin errores de tipeo; si no hay nada,
 * con errores de tipeo. Búsqueda vacía = sin resultados.
 */
export function runSearch<T>(prepared: PreparedSearch<T>, query: string, opts: SearchOptions<T> = {}): SearchHit<T>[] {
  const tokens = searchWords(query)
  if (tokens.length === 0) return []
  const compact = tokens.join('')
  const collect = (allowFuzzy: boolean) => {
    const out: SearchHit<T>[] = []
    for (const e of prepared.entries) {
      const hit = scoreEntry(e, tokens, compact, allowFuzzy)
      if (hit) out.push(hit)
    }
    return out
  }
  let hits = collect(false)
  if (hits.length === 0 && opts.fuzzy !== false) hits = collect(true)
  sortHits(hits, opts.tieBreak)
  return opts.limit ? hits.slice(0, opts.limit) : hits
}

/** Atajo: prepara y busca (para listas que cambian en cada render). */
export function searchItems<T>(items: readonly T[], query: string, getFields: (item: T) => SearchFieldInput[], opts: SearchOptions<T> = {}): T[] {
  return runSearch(prepareSearch(items, getFields), query, opts).map(h => h.item)
}

/**
 * Filtra una lista con el criterio de búsqueda SIN reordenarla (listados del
 * panel donde el orden lo eligió el usuario). Búsqueda vacía = la lista entera.
 */
export function filterBySearch<T>(items: readonly T[], query: string, getFields: (item: T) => SearchFieldInput[], opts: { fuzzy?: boolean } = {}): T[] {
  if (!searchWords(query).length) return [...items]
  const keep = new Set(runSearch(prepareSearch(items, getFields), query, { fuzzy: opts.fuzzy }).map(h => h.index))
  return items.filter((_, i) => keep.has(i))
}

/** ¿Un ítem coincide? Sin errores de tipeo salvo que se pidan (decisiones de a uno). */
export function matchesSearch(fields: SearchFieldInput[], query: string, opts: { fuzzy?: boolean } = {}): boolean {
  const tokens = searchWords(query)
  if (tokens.length === 0) return true
  const entry: PreparedEntry<null> = { item: null, index: 0, fields: fields.map(toField).filter((f): f is PreparedField => f !== null) }
  return scoreEntry(entry, tokens, tokens.join(''), opts.fuzzy === true) !== null
}

/**
 * Predicado para listas anidadas o con otros filtros (categorías con platos,
 * subcategorías…): misma regla que runSearch — los errores de tipeo solo se
 * usan si NADA de `universe` coincide sin errores. Búsqueda vacía = todo pasa.
 */
export function searchPredicate(query: string, universe: SearchFieldInput[][]): (fields: SearchFieldInput[]) => boolean {
  if (searchWords(query).length === 0) return () => true
  const fuzzy = !universe.some(f => matchesSearch(f, query))
  return (fields) => matchesSearch(fields, query, { fuzzy })
}

// ─── Resaltado ───────────────────────────────────────────────────────────────

/**
 * Tramos del texto ORIGINAL que coinciden con las palabras buscadas (para
 * resaltar). Ignora tildes y mayúsculas: «Milanésa» resalta con «milanesa».
 */
export function highlightRanges(text: string, query: string): Array<[number, number]> {
  const tokens = searchWords(query)
  if (!text || tokens.length === 0) return []
  // Texto normalizado carácter por carácter, con el índice original de cada uno.
  let norm = ''
  const map: number[] = []
  for (let i = 0; i < text.length; i++) {
    const n = text[i].normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    const c = /^[a-z0-9]$/.test(n) ? n : ' '
    norm += c
    map.push(i)
  }
  const ranges: Array<[number, number]> = []
  for (const t of tokens) {
    let from = 0
    while (from <= norm.length) {
      const at = norm.indexOf(t, from)
      if (at < 0) break
      ranges.push([map[at], map[at + t.length - 1] + 1])
      from = at + t.length
    }
  }
  ranges.sort((a, b) => a[0] - b[0])
  const merged: Array<[number, number]> = []
  for (const r of ranges) {
    const last = merged[merged.length - 1]
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1])
    else merged.push([r[0], r[1]])
  }
  return merged
}

// ─── Servidor (Mongo) ────────────────────────────────────────────────────────

const ACCENTS: Record<string, string> = {
  a: '[aáàâäã]', e: '[eéèêë]', i: '[iíìîï]', o: '[oóòôöõ]', u: '[uúùûü]', n: '[nñ]', c: '[cç]',
}

/**
 * Una expresión por palabra, que ignora tildes y mayúsculas (usar con flag
 * 'i'). Para Mongo: $and de las palabras, cada una con $or de los campos, y
 * SIEMPRE después del filtro por tenantId. Máximo 6 palabras de 40 letras.
 */
export function searchRegexSources(query: string): string[] {
  return searchWords(query)
    .slice(0, 6)
    .map(w => w.slice(0, 40).split('').map(ch => ACCENTS[ch] ?? ch).join(''))
}

// ─── Teclado del autocompletado (mismo comportamiento en SaaS y POS) ─────────

export interface ComboboxState {
  open: boolean
  /** Opción marcada (-1 = ninguna). */
  active: number
  /** Cantidad de opciones visibles. */
  count: number
  /** Hay texto escrito. */
  hasQuery: boolean
}

export type ComboboxEffect = 'none' | 'select' | 'close' | 'clear'

/**
 * Qué hace cada tecla en un autocompletado:
 *   ↓ / ↑   mueven la opción marcada (y abren la lista si estaba cerrada)
 *   Inicio / Fin  primera / última
 *   Enter   elige la marcada (o la primera)
 *   Esc     1) cierra la lista; 2) si ya estaba cerrada, borra el texto;
 *           3) si no hay texto, NO la consume (la usa el diálogo de abajo)
 *   Tab     cierra la lista y deja seguir
 * `handled` = la tecla se consumió (preventDefault + stopPropagation), para
 * no pisar los atajos del POS ni cerrar el diálogo por error.
 */
export function comboboxKey(state: ComboboxState, key: string): { state: ComboboxState; effect: ComboboxEffect; handled: boolean } {
  const { open, active, count, hasQuery } = state
  switch (key) {
    case 'ArrowDown':
      if (count === 0) return { state, effect: 'none', handled: open }
      return { state: { ...state, open: true, active: !open ? 0 : (active + 1) % count }, effect: 'none', handled: true }
    case 'ArrowUp':
      if (count === 0) return { state, effect: 'none', handled: open }
      return { state: { ...state, open: true, active: !open || active <= 0 ? count - 1 : active - 1 }, effect: 'none', handled: true }
    case 'Home':
      if (!open || count === 0) return { state, effect: 'none', handled: false }
      return { state: { ...state, active: 0 }, effect: 'none', handled: true }
    case 'End':
      if (!open || count === 0) return { state, effect: 'none', handled: false }
      return { state: { ...state, active: count - 1 }, effect: 'none', handled: true }
    case 'Enter':
      if (!open || count === 0) return { state, effect: 'none', handled: false }
      return { state: { ...state, open: false, active: active < 0 ? 0 : active }, effect: 'select', handled: true }
    case 'Escape':
      if (open) return { state: { ...state, open: false, active: -1 }, effect: 'close', handled: true }
      if (hasQuery) return { state: { ...state, active: -1 }, effect: 'clear', handled: true }
      return { state, effect: 'none', handled: false }
    case 'Tab':
      return { state: { ...state, open: false, active: -1 }, effect: open ? 'close' : 'none', handled: false }
    default:
      return { state, effect: 'none', handled: false }
  }
}
