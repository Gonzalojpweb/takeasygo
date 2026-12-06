// ============================================================================
// Direcciones públicas del menú con el NOMBRE de la sede (31/10/2026)
// ============================================================================
// Antes: /kekelarry/menu/69f8c0cdd3fcc97fd64bec9d (el _id de la sede).
// Ahora: /kekelarry/menu/palermo (el slug de la sede, único por comercio) y,
// si el comercio tiene una sola sede, /kekelarry/menu a secas.
//
// Las direcciones viejas con el _id SIGUEN FUNCIONANDO (QR impresos, links en
// redes): proxy.ts las manda a /api/menu-link, que busca el slug y redirige
// conservando el resto del camino y la query (?source=qr, mesa, promo…).
//
// Adentro nada cambia: pedidos, pagos, POS e impresión siguen con el _id. El
// slug es solo la dirección pública.
//
// Este archivo es puro (sirve en cliente y servidor).
// ============================================================================

export const OBJECT_ID_RE = /^[0-9a-f]{24}$/i
export const LOCATION_SLUG_RE = /^[a-z0-9-]{1,60}$/

/** Filtro de Mongo para encontrar una sede por slug o (compatibilidad) por _id. */
export function locationRefFilter(ref: string): { _id: string } | { slug: string } {
  return OBJECT_ID_RE.test(ref) ? { _id: ref } : { slug: ref.toLowerCase() }
}

/** Lo que identifica a la sede en la dirección: el slug; el _id solo si no hay slug. */
export function locationPathSegment(location: { slug?: string | null; _id?: unknown; id?: unknown }): string {
  if (location.slug && LOCATION_SLUG_RE.test(location.slug)) return location.slug
  return String(location._id ?? location.id ?? '')
}

/**
 * Dirección pública del menú de una sede.
 *   menuHref('kekelarry', { slug: 'palermo' })               → /kekelarry/menu/palermo
 *   menuHref('kekelarry', { slug: 'palermo' }, 'takeaway')   → /kekelarry/menu/palermo/takeaway
 */
export function menuHref(
  tenantSlug: string,
  location: { slug?: string | null; _id?: unknown; id?: unknown },
  subpath = '',
  /**
   * Tienda (05/12/2026): /<comercio>/tienda/... para los comercios con la
   * experiencia de tienda (lib/storefront/templates → storefrontBaseFor).
   * proxy.ts sirve /tienda con las mismas páginas que /menu; /menu sigue
   * funcionando siempre (QR impresos).
   */
  base: 'menu' | 'tienda' = 'menu'
): string {
  const rest = subpath ? `/${subpath.replace(/^\/+/, '')}` : ''
  return `/${tenantSlug}/${base}/${locationPathSegment(location)}${rest}`
}

/**
 * /<comercio>/tienda[/...] → /<comercio>/menu[/...] (mismas páginas). null si
 * la dirección no es de la tienda. Puro: lo usa proxy.ts.
 */
export function tiendaToMenuPath(pathname: string): string | null {
  const parts = pathname.split('/')
  // ['', comercio, 'tienda', ...resto]
  if (parts.length < 3 || !parts[1] || parts[2] !== 'tienda') return null
  return ['', parts[1], 'menu', ...parts.slice(3)].join('/')
}

/**
 * Dirección vieja con _id ⇒ datos para redirigir. null si no corresponde.
 * /kekelarry/menu/<24 hex>[/resto]
 */
/**
 * Páginas del menú donde se muestra la campaña QR al entrar, y la sede de la
 * dirección (slug o _id; '' en el link general /<comercio>/menu, que con una
 * sola sede ya muestra su menú). La sede la resuelve el servidor.
 *   /que-cachapa/menu                    → { show: true, locationRef: '' }
 *   /que-cachapa/menu/caballito          → { show: true, locationRef: 'caballito' }
 *   /que-cachapa/menu/caballito/takeaway → { show: true, locationRef: 'caballito' }
 *   /que-cachapa/menu/caballito/dine-in  → { show: false, ... }
 */
export function qrPromoMenuPath(pathname: string): { show: boolean; locationRef: string } {
  const parts = pathname.split('/').filter(Boolean)
  // Tienda (05/12/2026): /<comercio>/tienda/... es la misma página que /menu.
  if (parts[1] !== 'menu' && parts[1] !== 'tienda') return { show: false, locationRef: '' }
  const locationRef = parts[2] ?? ''
  const show = parts.length === 2 || parts.length === 3 || (parts.length === 4 && parts[3] === 'takeaway')
  return { show, locationRef }
}

/**
 * Sede de una ruta pública del menú (o de reservas), para atribuir visitas.
 *   /kekelarry/menu                         → { ref: '' }          (link general)
 *   /kekelarry/menu/palermo/takeaway?x=1    → { ref: 'palermo' }
 *   /kekelarry/menu/69f8…9d                 → { ref: '69f8…9d' }   (dirección vieja)
 *   /kekelarry/reservas/69f8…9d             → { ref: '69f8…9d' }
 *   /kekelarry/admin, rutas raras           → null
 * `ref` puede ser slug o _id: lo resuelve locationRefFilter. Vacío = sin sede
 * en la ruta (con una sola sede activa, es esa).
 */
export function parseMenuPathSegment(path: string | null | undefined): { ref: string } | null {
  if (!path) return null
  const parts = path.split(/[?#]/)[0].split('/').filter(Boolean)
  if (parts.length < 2 || (parts[1] !== 'menu' && parts[1] !== 'reservas')) return null
  const ref = (parts[2] ?? '').toLowerCase()
  if (ref && !OBJECT_ID_RE.test(ref) && !LOCATION_SLUG_RE.test(ref)) return null
  return { ref }
}

export function parseLegacyMenuPath(pathname: string): { tenant: string; locationId: string; rest: string } | null {
  const m = /^\/([a-z0-9-]{2,50})\/menu\/([0-9a-f]{24})(\/[A-Za-z0-9/_-]*)?$/i.exec(pathname)
  if (!m) return null
  return { tenant: m[1].toLowerCase(), locationId: m[2].toLowerCase(), rest: m[3] ?? '' }
}
