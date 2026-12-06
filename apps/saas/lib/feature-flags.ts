// ============================================================================
// feature-flags.ts — Feature flags por tenant (Oleada 1 multisede)
// ============================================================================
// No existía un mecanismo de feature flags en el SaaS (solo env + PlatformConfig
// booleans como maintenanceMode). Este helper agrega flags **por tenant**, que es
// lo que pide el plan multisede: activar por tenant en staging, medir, y recién
// después encender en producción.
//
// Precedencia (de mayor a menor):
//   1. Env de emergencia  (process.env[ENV_PREFIX + KEY])  -> fuerza on/off global
//   2. tenant.flags[key]  (por tenant, en DB)
//   3. defaultValue       (sin-cambio: mantiene el comportamiento actual)
//
// Regla de oro: el default es SIEMPRE `false` (o el comportamiento actual). Un
// tenant, o un flag ausente, jamás cambia conducta por el solo hecho de existir
// este helper.
// ============================================================================

/**
 * Catálogo de flags multisede. Mantener las claves "dotted" (namespace.accion)
// para que `tenant.flags` sea un mapa plano sin colisiones.
 */
export const FLAGS = {
  /** Si está ON, las rutas validan que el user tenga permiso sobre el locationId
   *  solicitado (403 si la sede es ajena). Off = comportamiento actual. */
  STRICT_LOCATION_ID: 'multisede.strictLocationId',
  /** Reservado Oleada 2: habilita el modelo de roles por sede (user_location_roles). */
  RBAC_SEDE_SCOPE: 'rbac.sedeScope',
  /** Config en 3 capas system -> tenant -> sede (Location.settings override). */
  CONFIG_LAYERS: 'config.layers',
  /** RETIRADO (sin efecto): el scoping por sede de caja, conciliación y
   *  auditoría es siempre activo. Se conserva la clave para no romper
   *  tenants que la tengan guardada en `flags`. */
  CASH_SEDE: 'multisede.cashSede',
  /** Numeración por sede de pedidos y reservas: contadores atómicos
   *  (tenant, sede) con prefijo de sede. Off = formato actual sin cambios. */
  NUMBERING_PER_LOCATION: 'numbering.perLocation',
  /** Mercado Pago por sede: cada Location usa su propia cuenta MP
   *  (Location.settings.mpAccountId). Off = cuenta activa del tenant (shared). */
  MP_PER_LOCATION: 'mp.perLocation',
  /** Renovación automática de tokens OAuth MP: el cron mp-oauth-renew
   *  renueva los tokens por vencer. Off = nunca renueva (manual). */
  MP_OAUTH_AUTO_RENEW: 'mp.oauthAutoRenew',
  /** Inventario V3 (contextos Ahora · Productos · Recetas · Actividad). Off =
   *  la pantalla clásica de siempre. La clásica sigue accesible en
   *  /admin/inventario/clasico mientras dure la transición. */
  INVENTORY_V3: 'inventory.v3',
  /** Multi-rubro: habilita el catálogo comercial en un comercio gastronómico
   *  (en los demás rubros viene con el rubro). Ver lib/verticals.ts. */
  MULTIRUBRO_CATALOG: 'multirubro.catalog',
  /** Tienda (05/12/2026): experiencia de tienda (buscador, grilla, ficha y
   *  link /tienda) en comercios con plantilla de tienda. Off = la carta de
   *  siempre con los textos de su plantilla. Ver lib/storefront/templates.ts. */
  STOREFRONT_SHOP: 'storefront.tienda',
  /** Buscador en la carta pública de restaurantes (06/12/2026). Encendido por
   *  defecto (isFlagEnabled(…, true)); el superadmin lo puede apagar. */
  STOREFRONT_CARTA_SEARCH: 'storefront.cartaSearch',
} as const

export type FlagKey = (typeof FLAGS)[keyof typeof FLAGS]

/**
 * Modo de un flag de aislamiento (3 valores):
 *   - `off`     : comportamiento actual (no valida).
 *   - `log`     : valida y **registra** el intento cross-sede, pero NO bloquea.
 *                 Permite medir falsos positivos antes de endurecer.
 *   - `enforce` : valida y bloquea (403 / filtro de listado).
 */
export type FlagMode = 'off' | 'log' | 'enforce'

export type TenantFlags = Record<string, boolean | string | number | null | undefined>

export interface FlaggedTenant {
  flags?: TenantFlags | null
}

const ENV_PREFIX = 'NEXT_PUBLIC_FF_'

/**
 * Lee el override de entorno para una flag. Devuelve undefined si no está
 * definido (para caer al nivel siguiente). Acepta 'true'/'1'/'on' = on y
 * 'false'/'0'/'off' = off (case-insensitive).
 */
function envOverride(flag: string): boolean | undefined {
  const raw = process.env[ENV_PREFIX + flag]
  if (raw === undefined || raw === null || raw === '') return undefined
  const normalized = raw.trim().toLowerCase()
  if (['true', '1', 'on', 'yes'].includes(normalized)) return true
  if (['false', '0', 'off', 'no'].includes(normalized)) return false
  return undefined
}

/**
 * Valor guardado de una flag. La clave es plana con punto ('inventory.v3').
 * 06/12/2026: el botón de Inventario V3 la guardaba con $set por ruta
 * ('flags.inventory.v3'), que Mongo convierte en { inventory: { v3 } }; esa
 * forma anidada (heredada) también se lee, para que esos comercios funcionen.
 * La plana manda si existen las dos. Para escribir: setTenantFlag
 * (lib/feature-flags-server.ts).
 */
export function readFlagValue(tenant: FlaggedTenant | null | undefined, flag: string): boolean | string | number | null | undefined {
  const flags = tenant?.flags as Record<string, unknown> | null | undefined
  if (!flags) return undefined
  const flat = flags[flag]
  if (flat !== undefined) return flat as boolean | string | number | null
  let node: unknown = flags
  for (const part of flag.split('.')) {
    if (!node || typeof node !== 'object') return undefined
    node = (node as Record<string, unknown>)[part]
  }
  return node === undefined || (node !== null && typeof node === 'object') ? undefined : (node as boolean | string | number | null)
}

/**
 * Resuelve una flag booleana para un tenant. `tenant` puede ser un documento
 * Mongoose o un objeto plano (`.lean()`), ya que `flags` es un campo Mixed.
 */
export function isFlagEnabled(
  tenant: FlaggedTenant | null | undefined,
  flag: string,
  defaultValue = false
): boolean {
  const env = envOverride(flag)
  if (env !== undefined) return env

  const raw = readFlagValue(tenant, flag)
  if (raw === undefined || raw === null) return defaultValue
  if (typeof raw === 'boolean') return raw
  return raw === 'true' || raw === 1 || raw === '1'
}

/** Conveniencia tipada para la flag de aislamiento estricto por sede. */
export function isStrictLocationIdEnabled(tenant: FlaggedTenant | null | undefined): boolean {
  return getStrictLocationIdMode(tenant) !== 'off'
}

/**
 * Lee el override de entorno para una flag de modo. Acepta `off`/`log`/`enforce`
 * (case-insensitive) y, por compatibilidad, `false`/`off` => off y
 * `true`/`on` => enforce.
 */
function envModeOverride(flag: string): FlagMode | undefined {
  const raw = process.env[ENV_PREFIX + flag]
  if (raw === undefined || raw === null || raw === '') return undefined
  return normalizeMode(raw)
}

/** Normaliza un valor crudo (boolean/string/number) a un `FlagMode`. */
function normalizeMode(raw: unknown): FlagMode | undefined {
  if (typeof raw === 'boolean') return raw ? 'enforce' : 'off'
  if (typeof raw === 'number') {
    if (raw === 0) return 'off'
    if (raw === 1) return 'enforce'
    return undefined
  }
  const n = String(raw).trim().toLowerCase()
  if (n === 'enforce' || n === 'true' || n === 'on' || n === 'yes' || n === '1') return 'enforce'
  if (n === 'log') return 'log'
  if (n === 'off' || n === 'false' || n === 'no' || n === '0') return 'off'
  return undefined
}

/**
 * Resuelve un flag de modo para un tenant. Misma precedencia que `isFlagEnabled`:
 *   env de emergencia > tenant.flags[key] > defaultMode ('off' por defecto).
 *
 * Retrocompatibilidad: un flag booleano `true` se interpreta como `enforce`
 * (comportamiento previo) y `false` como `off`.
 */
export function getFlagMode(
  tenant: FlaggedTenant | null | undefined,
  flag: string,
  defaultMode: FlagMode = 'off'
): FlagMode {
  const env = envModeOverride(flag)
  if (env !== undefined) return env

  const raw = readFlagValue(tenant, flag)
  if (raw === undefined || raw === null) return defaultMode
  return normalizeMode(raw) ?? defaultMode
}

/** Modo del flag de aislamiento estricto por sede (`off` | `log` | `enforce`). */
export function getStrictLocationIdMode(tenant: FlaggedTenant | null | undefined): FlagMode {
  return getFlagMode(tenant, FLAGS.STRICT_LOCATION_ID, 'off')
}
