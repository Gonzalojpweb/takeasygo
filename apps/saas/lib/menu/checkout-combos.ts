// ============================================================================
// «Lo que otros combinaron con tu pedido» — sugerencias del checkout (03/12/2026)
// ============================================================================
// Reemplaza al banner del checkout (los 2 primeros platos destacados, iguales
// para todos): en 60 días vendió 0 unidades. Ahora las sugerencias salen de
// lo que OTROS CLIENTES combinaron, mezclando dos fuentes (decisión del dueño):
//   1. Pares del carrito: los platos que más se piden JUNTO con lo que el
//      cliente ya tiene (MenuInsights, 90 días). «Quienes pidieron TYRON
//      también sumaron ACRI».
//   2. Más vendidos (30 días) que se combinan entre sí: primero los que forman
//      el par que más se repite entre los más vendidos.
// Las dos listas se intercalan (1, 2, 1, 2…) sin repetir y sin lo que ya está
// en el carrito. Los likes NO entran: tienen su propia sección en la carta.
// Función pura: sin base de datos ni React. La disponibilidad (pausado, canal,
// horario) la filtra el checkout con la misma regla de la carta y se queda con
// los primeros CHECKOUT_COMBOS_MAX.
// ============================================================================

export const CHECKOUT_COMBOS_MAX = 6
/** Menos que esto no es «otros lo combinaron»: es casualidad. */
export const CHECKOUT_COMBOS_MIN_PAIR = 2
/** Candidatos que devuelve el server (el checkout descarta los no disponibles). */
export const CHECKOUT_COMBOS_CANDIDATES = 18

export interface CoOccurrencePairLike {
  itemA: string
  itemB: string
  count: number
}

export interface CheckoutComboSuggestion {
  itemId: string
  /** Plato del carrito con el que más se combinó (para el título). null = viene de los más vendidos. */
  anchorId: string | null
  /** featured = respaldo del checkout (destacados de la carta), no sale de pedidos de otros. */
  reason: 'pair' | 'best_seller' | 'featured'
}

interface RankInput {
  cartIds: readonly string[]
  pairs: readonly CoOccurrencePairLike[]
  /** Más vendidos, del primero al último. */
  bestSellerIds: readonly string[]
  limit?: number
}

function pairCountMap(pairs: readonly CoOccurrencePairLike[]): Map<string, Map<string, number>> {
  const map = new Map<string, Map<string, number>>()
  const add = (a: string, b: string, c: number) => {
    if (!map.has(a)) map.set(a, new Map())
    const inner = map.get(a)!
    inner.set(b, Math.max(inner.get(b) ?? 0, c))
  }
  for (const p of pairs) {
    if (!p.itemA || !p.itemB || p.itemA === p.itemB || !(p.count > 0)) continue
    add(p.itemA, p.itemB, p.count)
    add(p.itemB, p.itemA, p.count)
  }
  return map
}

export function rankCheckoutCombos({ cartIds, pairs, bestSellerIds, limit = CHECKOUT_COMBOS_CANDIDATES }: RankInput): CheckoutComboSuggestion[] {
  const inCart = new Set(cartIds)
  const counts = pairCountMap(pairs)

  // 1. Pares del carrito: suma de veces que cada plato se pidió con lo del carrito.
  const pairScore = new Map<string, { score: number; anchorId: string; anchorCount: number }>()
  for (const cartId of inCart) {
    for (const [other, count] of counts.get(cartId) ?? []) {
      if (inCart.has(other) || count < CHECKOUT_COMBOS_MIN_PAIR) continue
      const cur = pairScore.get(other)
      if (!cur) pairScore.set(other, { score: count, anchorId: cartId, anchorCount: count })
      else {
        cur.score += count
        if (count > cur.anchorCount) { cur.anchorId = cartId; cur.anchorCount = count }
      }
    }
  }
  const fromPairs = [...pairScore.entries()]
    .sort((a, b) => b[1].score - a[1].score || a[0].localeCompare(b[0]))
    .map(([itemId, v]): CheckoutComboSuggestion => ({ itemId, anchorId: v.anchorId, reason: 'pair' }))

  // 2. Más vendidos que se combinan entre sí: fuerza = veces que forman par con
  //    otro más vendido (el par que más se repite queda adelante); empate → ranking.
  const top = bestSellerIds.filter((id, i) => id && bestSellerIds.indexOf(id) === i)
  const rank = new Map(top.map((id, i) => [id, i]))
  const strength = (id: string) => {
    let s = 0
    for (const other of top) if (other !== id) s = Math.max(s, counts.get(id)?.get(other) ?? 0)
    return s >= CHECKOUT_COMBOS_MIN_PAIR ? s : 0
  }
  const fromBestSellers = top
    .filter((id) => !inCart.has(id))
    .sort((a, b) => strength(b) - strength(a) || rank.get(a)! - rank.get(b)!)
    .map((itemId): CheckoutComboSuggestion => ({ itemId, anchorId: null, reason: 'best_seller' }))

  // 3. Intercaladas (pares primero), sin repetir.
  const out: CheckoutComboSuggestion[] = []
  const seen = new Set<string>()
  const push = (s: CheckoutComboSuggestion | undefined) => {
    if (!s || seen.has(s.itemId) || out.length >= limit) return
    seen.add(s.itemId)
    out.push(s)
  }
  for (let i = 0; i < Math.max(fromPairs.length, fromBestSellers.length) && out.length < limit; i++) {
    push(fromPairs[i])
    push(fromBestSellers[i])
  }
  return out
}
