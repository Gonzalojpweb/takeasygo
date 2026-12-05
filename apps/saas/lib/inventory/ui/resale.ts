// ============================================================================
// Productos de reventa — lógica pura del panel (sin React ni red)
// ============================================================================
// Qué ítems se pueden marcar como «se vende tal cual» y cuáles se proponen
// tildados de entrada. En un comercio que no es de gastronomía todo lo de la
// carta es reventa; en gastronomía se proponen solo las categorías típicas
// (bebidas, golosinas, cigarrillos…) y el resto queda para cargar receta.
// ============================================================================

export interface ResaleCandidateInput {
  menuItemId: string
  name: string
  categoryName: string
  source: 'menu' | 'catalog'
  coverage: string
  variantStates: Array<{ name: string }>
}

/** Categorías o nombres que suelen venderse tal cual en un local gastronómico. */
const RESALE_HINT =
  /\b(bebidas?|gaseosas?|aguas?|jugos?|cervezas?|vinos?|espumantes?|latas?|botellas?|golosinas?|alfajores?|chocolates?|caramelos?|chicles?|snacks?|papas fritas de paquete|cigarr\w*|tabaco|kiosco|almac[eé]n|helados? de palito|energizantes?|isot[oó]nicas?)\b/i

/** Ítems de la carta sin receta: los únicos que se pueden marcar (los del catálogo ya descuentan). */
export function resaleCandidates<T extends ResaleCandidateInput>(items: T[]): T[] {
  return items.filter((i) => i.source === 'menu' && i.coverage === 'no_recipe')
}

export function looksLikeResale(item: Pick<ResaleCandidateInput, 'name' | 'categoryName'>): boolean {
  return RESALE_HINT.test(item.categoryName) || RESALE_HINT.test(item.name)
}

/** Selección inicial del panel. */
export function initialResaleSelection(items: ResaleCandidateInput[], gastronomic: boolean, requested: string[] | null): Set<string> {
  const candidates = resaleCandidates(items)
  if (requested && requested.length > 0) {
    const ok = new Set(candidates.map((c) => c.menuItemId))
    return new Set(requested.filter((id) => ok.has(id)))
  }
  if (!gastronomic) return new Set(candidates.map((c) => c.menuItemId))
  return new Set(candidates.filter(looksLikeResale).map((c) => c.menuItemId))
}
