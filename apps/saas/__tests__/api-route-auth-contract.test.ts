import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Contrato de autenticación de rutas /api/[tenant].
 *
 * Regla: TODO route.ts bajo app/api/[tenant] debe o (a) exigir sesión /
 * secreto (guard detectable en el código) o (b) estar declarado acá como
 * abierto por diseño (público o protección de consumidor) o pendiente de
 * decisión explícita. Una ruta NUEVA sin sesión ni declaración hace
 * fallar este test — evita regresiones tipo "91 rutas sin sesión".
 *
 * La lista blanca sale de la clasificación del 2026-10-10 (evidencia
 * fuera del repo). Agregar entradas requiere justificación.
 */

const ROUTES_DIR = join(__dirname, '..', 'app', 'api', '[tenant]')

// commissionsTenant (app/api/[tenant]/commissions/_shared.ts): wrapper que exige
// sesión (getSessionUser) + rol de lib/commission-access.ts, como posRoute.
// fiscalAdminContext (lib/fiscal/admin-context.ts): enforcePermissionOrAdmin
// con el permiso de cada ruta de factura electrónica.
// resolveAssistantContext (lib/assistant/route-context.ts): requireAuth +
// getSessionUser para TEO (/assistant/*).
// Multi-marca PR 2: authorizeTenantBySlug (acceso al comercio) y
// getIdentitySession (identidad de quien llama) viven en lib/tenant-access.
// priceContext (lib/menu/price-http.ts): requireTenantRole (Administrador,
// Manager o Cajero; applyOnly sin Cajero) + getSessionUser, para «Actualizar
// precios» (/menu/prices/*).
// discountAdminContext (lib/pos-online/discountAdmin.ts): requireTenantRole
// (Administrador o Encargado; editar la política solo Administrador) +
// getSessionUser con el alcance de sede, para «Descuentos POS» (/pos-discounts/*).
// spacesAdminContext (lib/spaces/admin-access.ts) y reservationsAdminContext
// (lib/reservations/admin-access.ts): requireTenantRole + getSessionUser con
// alcance de sede, para «Salón y espacios» y reportes/contactos de reservas.
// screenPiecesContext (lib/display/pieces-route.ts): requireTenantRole
// (Administrador o Encargado) + enforcePermissionForRequest('promotions.write')
// y alcance de sede, para el contenido de pantallas (/screen-pieces/*).
// resolveMemberId (lib/club/member-auth.ts, 10/12/2026): socio del Club por
// x-member-token (verifyMemberToken) o sesión NextAuth (getSessionUser).
const GUARD_RE =
  /\bresolveMemberId\b|\bspacesAdminContext\b|\breservationsAdminContext\b|\bdiscountAdminContext\b|\bresolveAssistantContext\b|\brequireAuth\b|\brequireTenantRole\b|\brequireAdminRole\b|\brequireSuperAdmin\b|\brequireCronSecret\w*\b|\brequireCorpAccess\b|\bgetSessionUser\b|\bposRoute\b|\binventoryRoute\b|\bmatchesInternalSecret\b|\bmatchesInternalBearer\b|\bgetToken\b|\bauth\(\)|\border\.trackingToken\b|\bverifyMemberToken\b|\benforcePermission\w*\b|\bresolveDashboardScope\b|\bcommissionsTenant\b|\bfiscalAdminContext\b|\bauthorizeTenantBySlug\b|\bgetIdentitySession\b|\bpriceContext\b|\bscreenPiecesContext\b/

const OPEN_BY_DESIGN = new Set([
  // PÚBLICO por diseño (carta, cotizaciones, eventos, feedback, promo)
  'club-discount/route.ts',
  'delivery/quote/route.ts',
  'events/route.ts',
  'feedback/route.ts',
  'kripton/status/route.ts',
  'locations/[locationId]/reservation-slots/route.ts',
  'locations/[locationId]/scheduled-slots/route.ts',
  'menu/insights/[locationId]/route.ts',
  'menu/items/[itemId]/route.ts',
  'menu/[locationId]/promotions/route.ts',
  'menu/[locationId]/combos/route.ts', // carta pública: solo lo que el menú muestra
  'menu/[locationId]/checkout-combos/route.ts', // checkout público: ids de platos de la carta + colores de la marca
  'menu/[locationId]/offer-channels/route.ts', // checkout público: solo título y canales de las promos/combos del carrito
  'payment-methods/route.ts',
  'qr-promo/route.ts',
  'referrals/code/[code]/route.ts', // link de invitación: solo nombre e inicial del que invita; rate limit 30/min por IP
  'scheduled-orders/validate/route.ts',

  // CONSUMIDOR con protección propia (member token / tracking token /
  // rating token / rate limit + hash) — cierre fino en la tanda de débiles
  'club-member/me/route.ts',
  'club-member/reissue-token/route.ts',
  'hidden-rewards/check/route.ts',
  'hidden-rewards/discover/route.ts',
  'impact/badges/route.ts',
  'impact/summary/route.ts',
  'loyalty/lookup/route.ts',
  'loyalty/register/route.ts',
  'menu/items/[itemId]/like/route.ts',
  'nudges/active/route.ts', // rate limit por IP (GET 30/min, POST dismiss 10/min)
  'orders/lookup-by-phone/route.ts', // rate limit 5/min + hashPhone
  'orders/verify-payment-by-number/route.ts', // fallback checkout; rate limit 10/min por número+IP
  'orders/[orderId]/cancel-awaiting/route.ts',
  'orders/[orderId]/cancel-by-client/route.ts',
  'orders/[orderId]/cart-restore/route.ts',
  'orders/[orderId]/change-payment-method/route.ts',
  'orders/[orderId]/confirm-internal/route.ts',
  'orders/[orderId]/external-confirm/route.ts',
  'orders/[orderId]/payment-options/route.ts',
  'orders/[orderId]/rapiboy-debug/route.ts', // dev-only: 404 en producción (NODE_ENV/VERCEL_ENV)
  'orders/[orderId]/rate/route.ts',
  'orders/[orderId]/track/route.ts',
  'orders/[orderId]/verify-payment/route.ts', // fallback checkout; rate limit 10/min por orden+IP
  'payments/create-kripton-preference/route.ts',
  'payments/create-preference/route.ts',
  'promotions/loyalty-register/route.ts',
  'referrals/identify/route.ts', // teléfono + email deben coincidir; rate limit 5/h por IP y por teléfono
  'reservas/preference/route.ts',

  // STAFF-empresa B2B: cerradas con requireCorpAccess (sesión NextAuth +
  // companyAdminEmail/employeeEmails + acceso al tenant). Siguen abiertas
  // solo el consumo por token de sesión grupal y la puerta de entrada
  // verify-email (rate limit propio).
  'business/group-session/[token]/route.ts',
  'business/verify-email/route.ts',

  // PENDIENTES de decisión (no cerrar todavía)
  'menu/translate-all/route.ts', // lo usa el menú público; rate limit IP 5/min + caché por sede
  'print-jobs/route.ts', // agente de impresora sin sesión: token por sede (obligatorio si la sede lo generó)
])

function listRouteFiles(dir: string, prefix = ''): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isDirectory()) {
      out.push(...listRouteFiles(join(dir, entry.name), rel))
    } else if (entry.name === 'route.ts') {
      out.push(rel)
    }
  }
  return out
}

describe('Contrato: toda ruta /api/[tenant] tiene sesión o declaración', () => {
  const files = listRouteFiles(ROUTES_DIR)

  it('escanea el árbol de rutas', () => {
    expect(files.length).toBeGreaterThan(150)
  })

  it.each(files)('%s: guard o declaración', (rel) => {
    const content = readFileSync(join(ROUTES_DIR, rel), 'utf8')
    if (OPEN_BY_DESIGN.has(rel)) return
    expect(
      GUARD_RE.test(content),
      `${rel} no tiene sesión/secret y no está declarado en OPEN_BY_DESIGN. ` +
        `Cerrala con requireAuth/requireCronSecret o justificá la apertura.`
    ).toBe(true)
  })
})
