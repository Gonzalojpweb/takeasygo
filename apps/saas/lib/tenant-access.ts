import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { getSessionUser } from '@/lib/apiAuth'
import { getAccessMode, recordShadow } from '@/lib/access-central'
import { canOperateTenant } from '@/lib/tenant-membership'

// ============================================================================
// Acceso a un comercio — punto único (multi-marca, PR 2 — 06/11/2026)
// ============================================================================
// Único lugar (junto con lib/apiAuth.ts) donde se decide «¿este usuario puede
// operar este comercio?». Hoy hay dos fuentes:
//   · el JWT de NextAuth (claims congelados hasta 8 h: rol, comercio), y
//   · el usuario leído de la base (getSessionUser: rol, comercio y estado
//     frescos, caché de 30 s).
// El interruptor `access.central` (lib/access-central.ts) elige cuál manda:
// `off` el JWT (como siempre), `log` el JWT registrando las diferencias,
// `enforce` la base. En la Fase 1 (organizaciones) la proyección de
// membresías entra acá: por eso ninguna ruta compara la sesión a mano
// (contrato __tests__/identity-access-contract.test.ts).
// ============================================================================

export { belongsTo, canOperateTenant } from '@/lib/tenant-membership'

export interface SessionIdentity {
  id: string | null
  email: string | null
  name: string | null
  role: string | null
}

/**
 * Identidad de quien llama (id, email, nombre) para registrar, vincular un
 * pedido al cliente o leer sus preferencias. NO decide acceso a un comercio:
 * para eso, authorizeTenantBySlug / requireTenantRole.
 */
export async function getSessionIdentity(): Promise<SessionIdentity | null> {
  const session = await auth()
  const user = session?.user as { id?: string; email?: string | null; name?: string | null; role?: string } | undefined
  if (!user) return null
  return { id: user.id ?? null, email: user.email ?? null, name: user.name ?? null, role: user.role ?? null }
}

/**
 * Misma forma que `auth()` (`session?.user?.email`) pero solo identidad:
 * reemplazo directo en las rutas que usaban `auth()` para saber quién es.
 */
export async function getIdentitySession(): Promise<{ user: SessionIdentity } | null> {
  const identity = await getSessionIdentity()
  return identity ? { user: identity } : null
}

export interface TenantPrincipal {
  id: string | null
  email: string | null
  name: string | null
  /** Rol efectivo en el comercio. */
  role: string
  tenantId: string | null
  assignedLocations: string[]
  via: 'superadmin' | 'home'
}

export type TenantAuthResult =
  | { ok: true; principal: TenantPrincipal }
  | { ok: false; response: NextResponse }

const deny = (status: 401 | 403, error: string): TenantAuthResult => ({ ok: false, response: NextResponse.json({ error }, { status }) })

function pathOf(request?: NextRequest): string | null {
  try {
    return request?.nextUrl?.pathname ?? (request ? new URL(request.url).pathname : null)
  } catch {
    return null
  }
}

interface JwtUser {
  id?: string
  email?: string | null
  name?: string | null
  role?: string
  tenantId?: string | null
  tenantSlug?: string | null
  assignedLocations?: string[] | null
}

/**
 * Autoriza por el slug del path (rutas que hoy comparan `tenantSlug` del JWT).
 * `roles`: si viene, además del comercio exige uno de esos roles (superadmin
 * siempre pasa). Respuestas iguales a las de las rutas: 401 / 403.
 */
export async function authorizeTenantBySlug(
  request: NextRequest | undefined,
  tenantSlug: string,
  opts: { family: string; roles?: readonly string[] }
): Promise<TenantAuthResult> {
  const mode = await getAccessMode()
  const session = await auth()
  const jwt = session?.user as JwtUser | undefined

  // Decisión vieja (JWT): exactamente la de las rutas antes del PR 2.
  const oldTenantOk = Boolean(jwt) && (jwt!.role === 'superadmin' || jwt!.tenantSlug === tenantSlug)
  const oldRoleOk = !opts.roles || jwt?.role === 'superadmin' || (jwt?.role ? opts.roles.includes(jwt.role) : false)
  const oldOk = oldTenantOk && oldRoleOk

  const fromJwt = (): TenantAuthResult => {
    if (!jwt) return deny(401, 'No autorizado')
    if (!oldTenantOk) return deny(403, 'Acceso denegado')
    if (!oldRoleOk) return deny(403, 'Tu rol no puede hacer esta acción')
    return {
      ok: true,
      principal: {
        id: jwt.id ?? null, email: jwt.email ?? null, name: jwt.name ?? null, role: jwt.role ?? '',
        tenantId: jwt.tenantId ?? null, assignedLocations: jwt.assignedLocations ?? [],
        via: jwt.role === 'superadmin' ? 'superadmin' : 'home',
      },
    }
  }
  if (mode === 'off') return fromJwt()

  // Decisión nueva (base): rol, comercio y estado frescos.
  const fresh = (await getSessionUser(request)) as JwtUser | null
  let tenantId: string | null = null
  try {
    const { connectDB } = await import('@/lib/mongoose')
    await connectDB()
    const Tenant = (await import('@/models/Tenant')).default
    const t = await Tenant.findOne({ slug: tenantSlug }).select('_id').lean<{ _id: unknown }>()
    tenantId = t ? String(t._id) : null
  } catch {
    tenantId = null
  }
  const newTenantOk = canOperateTenant(fresh, tenantId)
  const newRoleOk = !opts.roles || fresh?.role === 'superadmin' || (fresh?.role ? opts.roles.includes(fresh.role) : false)
  const newOk = Boolean(fresh) && newTenantOk && newRoleOk

  if (mode === 'log') {
    recordShadow({
      family: opts.family, route: pathOf(request), userId: jwt?.id ?? fresh?.id ?? null, tenantId,
      oldDecision: oldOk, newDecision: newOk, oldRole: jwt?.role ?? null, newRole: fresh?.role ?? null,
      hadJwt: Boolean(jwt), freshFound: Boolean(fresh),
      oldTenantMatches: oldTenantOk, newTenantMatches: newTenantOk,
    })
    return fromJwt()
  }

  // enforce
  if (!fresh) return deny(401, 'No autorizado')
  if (!newTenantOk) return deny(403, 'Acceso denegado')
  if (!newRoleOk) return deny(403, 'Tu rol no puede hacer esta acción')
  return {
    ok: true,
    principal: {
      id: fresh.id ?? null, email: fresh.email ?? null, name: fresh.name ?? null, role: fresh.role ?? '',
      tenantId: fresh.tenantId ?? null, assignedLocations: fresh.assignedLocations ?? [],
      via: fresh.role === 'superadmin' ? 'superadmin' : 'home',
    },
  }
}

/**
 * Guardia de superadmin (lib/apiAuth.requireSuperAdmin delega acá). Con
 * `enforce` el rol sale de la base: quitarle el superadmin a alguien corta el
 * acceso en ≤ 30 s, no en 8 h (S5).
 */
export async function requireSuperAdminCentral(family = 'superadmin', request?: NextRequest): Promise<NextResponse | null> {
  // Recuperación del SuperAdmin (19/11/2026): en cualquier modo, el SuperAdmin
  // se valida contra la base + MFA + cierre de sesiones (lib/superadmin-guard).
  const { getStrictSuperAdmin } = await import('@/lib/superadmin-guard')
  if (!(await getStrictSuperAdmin())) {
    return NextResponse.json({ error: 'Acceso denegado' }, { status: 403 })
  }
  const mode = await getAccessMode()
  const session = await auth()
  const jwtRole = (session?.user as JwtUser | undefined)?.role ?? null
  const oldOk = jwtRole === 'superadmin'
  const denied = NextResponse.json({ error: 'Acceso denegado' }, { status: 403 })
  if (mode === 'off') return oldOk ? null : denied

  const fresh = (await getSessionUser(request)) as JwtUser | null
  const newOk = fresh?.role === 'superadmin'
  if (mode === 'log') {
    recordShadow({
      family, route: pathOf(request), userId: (session?.user as JwtUser | undefined)?.id ?? fresh?.id ?? null, tenantId: null,
      oldDecision: oldOk, newDecision: newOk, oldRole: jwtRole, newRole: fresh?.role ?? null,
      hadJwt: Boolean(session?.user), freshFound: Boolean(fresh),
    })
    return oldOk ? null : denied
  }
  return newOk ? null : denied
}

// ── Páginas del admin (PR 3) ────────────────────────────────────────────────

export interface AdminSessionUser {
  id: string | null
  email: string | null
  name: string | null
  role: string
  tenantId: string | null
  tenantSlug: string | null
  assignedLocations: string[]
  image?: string | null
  /** Multi-marca: rol en la organización si entra por membresía (enforce). */
  membershipRole?: string | null
}

/**
 * Sesión para las páginas del panel de un comercio: misma forma que `auth()`
 * (`session?.user?.role`), pero devuelve null si la persona NO puede operar
 * ese comercio (S4: cada página se protege sola, sin confiar en el layout).
 * El slug sale del parámetro o, si no viene, del encabezado `x-tenant-slug`
 * (en las rutas del comercio lo escribe el proxy; el del cliente se pisa).
 * Respeta `access.central`: off/log deciden con el JWT, enforce con la base.
 */
export async function getAdminSession(tenantSlug?: string | null): Promise<{ user: AdminSessionUser } | null> {
  let slug = tenantSlug ?? null
  if (!slug) {
    try {
      const { headers } = await import('next/headers')
      slug = (await headers()).get('x-tenant-slug')
    } catch {
      slug = null
    }
  }
  if (!slug) return null

  const mode = await getAccessMode()
  const session = await auth()
  const jwt = session?.user as (JwtUser & { image?: string | null }) | undefined
  const oldOk = Boolean(jwt) && (jwt!.role === 'superadmin' || jwt!.tenantSlug === slug)
  const fromJwt = () => (oldOk && jwt
    ? { user: { id: jwt.id ?? null, email: jwt.email ?? null, name: jwt.name ?? null, role: jwt.role ?? '', tenantId: jwt.tenantId ?? null, tenantSlug: jwt.tenantSlug ?? null, assignedLocations: jwt.assignedLocations ?? [], image: jwt.image ?? null } }
    : null)
  if (mode === 'off') return fromJwt()

  const fresh = (await getSessionUser()) as (JwtUser & { image?: string | null }) | null
  let tenantId: string | null = null
  try {
    const { connectDB } = await import('@/lib/mongoose')
    await connectDB()
    const Tenant = (await import('@/models/Tenant')).default
    const t = await Tenant.findOne({ slug }).select('_id').lean<{ _id: unknown }>()
    tenantId = t ? String(t._id) : null
  } catch {
    tenantId = null
  }
  const newOk = Boolean(fresh) && canOperateTenant(fresh, tenantId)
  if (mode === 'log') {
    recordShadow({
      family: 'admin-page', route: null, userId: jwt?.id ?? fresh?.id ?? null, tenantId,
      oldDecision: oldOk, newDecision: newOk, oldRole: jwt?.role ?? null, newRole: fresh?.role ?? null,
      hadJwt: Boolean(jwt), freshFound: Boolean(fresh), oldTenantMatches: oldOk, newTenantMatches: newOk,
    })
    return fromJwt()
  }
  return newOk && fresh
    ? { user: { id: fresh.id ?? null, email: fresh.email ?? null, name: fresh.name ?? null, role: fresh.role ?? '', tenantId: fresh.tenantId ?? null, tenantSlug: slug, assignedLocations: fresh.assignedLocations ?? [], image: fresh.image ?? null, membershipRole: (fresh as { membershipRole?: string | null }).membershipRole ?? null } }
    : null
}

// ── PR 4: páginas por rol (superadmin, vendedor) y API keys ────────────────

export interface RoleSessionUser {
  id: string | null
  email: string | null
  name: string | null
  role: string
  /** Vendedor: comercios asignados (frescos con `enforce`). */
  assignedTenants: string[]
}

/**
 * Sesión de página para un rol de plataforma: misma forma que `auth()`, pero
 * null si el rol no es el pedido. Con `enforce` el rol (y los comercios del
 * vendedor) salen de la base: quitar el rol corta en ≤ 30 s (S5).
 */
export async function getRoleSession(role: 'superadmin' | 'seller' | 'influencer'): Promise<{ user: RoleSessionUser } | null> {
  if (role === 'superadmin') {
    // Recuperación del SuperAdmin (19/11/2026): base + MFA + cierre de sesiones, en cualquier modo.
    const { getStrictSuperAdmin } = await import('@/lib/superadmin-guard')
    const strict = await getStrictSuperAdmin()
    if (!strict) return null
    return { user: { id: strict.id, email: strict.email, name: strict.name, role: 'superadmin', assignedTenants: [] } }
  }
  const mode = await getAccessMode()
  const session = await auth()
  const jwt = session?.user as (JwtUser & { assignedTenants?: string[] | null }) | undefined
  const oldOk = jwt?.role === role
  const fromJwt = () => (oldOk && jwt
    ? { user: { id: jwt.id ?? null, email: jwt.email ?? null, name: jwt.name ?? null, role: jwt.role ?? '', assignedTenants: (jwt.assignedTenants ?? []).map(String) } }
    : null)
  if (mode === 'off') return fromJwt()

  const fresh = (await getSessionUser()) as JwtUser | null
  const newOk = fresh?.role === role
  if (mode === 'log') {
    recordShadow({
      family: `${role}-page`, route: null, userId: jwt?.id ?? fresh?.id ?? null, tenantId: null,
      oldDecision: oldOk, newDecision: newOk, oldRole: jwt?.role ?? null, newRole: fresh?.role ?? null,
      hadJwt: Boolean(jwt), freshFound: Boolean(fresh),
    })
    return fromJwt()
  }
  if (!newOk || !fresh) return null
  let assignedTenants: string[] = []
  if (role === 'seller' && fresh.id) {
    try {
      const { connectDB } = await import('@/lib/mongoose')
      await connectDB()
      const User = (await import('@/models/User')).default
      const doc = await User.findById(fresh.id).select('assignedTenants').lean<{ assignedTenants?: unknown[] }>()
      assignedTenants = (doc?.assignedTenants ?? []).map(String)
    } catch {
      assignedTenants = []
    }
  }
  return { user: { id: fresh.id ?? null, email: fresh.email ?? null, name: fresh.name ?? null, role: fresh.role ?? '', assignedTenants } }
}

/**
 * Decisión por id de comercio para quien llega con sesión de navegador
 * (requireAuthOrApiKey). `none` = no hay sesión (sigue la API key).
 */
export async function sessionTenantDecision(request: NextRequest, tenantId: string, family = 'api-key'): Promise<'none' | 'ok' | 'denied'> {
  const mode = await getAccessMode()
  const session = await auth()
  const jwt = session?.user as JwtUser | undefined
  const oldDecision: 'none' | 'ok' | 'denied' = !jwt ? 'none' : jwt.role === 'superadmin' || belongsToId(jwt, tenantId) ? 'ok' : 'denied'
  if (mode === 'off') return oldDecision

  const fresh = (await getSessionUser(request)) as JwtUser | null
  const newDecision: 'none' | 'ok' | 'denied' = !jwt && !fresh ? 'none' : canOperateTenant(fresh, tenantId) ? 'ok' : 'denied'
  if (mode === 'log') {
    recordShadow({
      family, route: pathOf(request), userId: jwt?.id ?? fresh?.id ?? null, tenantId,
      oldDecision: oldDecision === 'ok', newDecision: newDecision === 'ok', oldRole: jwt?.role ?? null, newRole: fresh?.role ?? null,
      hadJwt: Boolean(jwt), freshFound: Boolean(fresh),
    })
    return oldDecision
  }
  return newDecision
}

function belongsToId(user: JwtUser, tenantId: string): boolean {
  return Boolean(user.tenantId) && String(user.tenantId) === String(tenantId)
}

// ── Mercado Pago: quién puede conectar la cuenta de un comercio ────────────
// Rutas /api/[tenant]/admin/mp-oauth/connect y /api/mp-oauth/callback
// (OK del dueño 07/11). Solo decide QUIÉN inicia o completa la conexión:
// no toca cuentas, tokens ni el candado del split (lib/mp-split-guard).
//   off     → token de sesión, exactamente como antes.
//   log     → decide el token; se registra si la base decidiría distinto.
//   enforce → usuario de la base, con su membresía de organización
//             proyectada sobre el comercio (lib/organizations/projection).
// requireAdmin: «conectar» exige rol admin del comercio (o superadmin);
// el callback, como antes, exige solo que la sesión sea de ese comercio
// (el state ya viene firmado por «conectar»).

export type MpAccessDecision =
  | { ok: true; isSuperAdmin: boolean }
  | { ok: false; status: 401 | 403; reason: 'no_session' | 'not_admin' | 'tenant_mismatch' }

export async function mpAccessDecision(
  request: NextRequest,
  tenantSlug: string,
  opts: { requireAdmin: boolean; family: string },
): Promise<MpAccessDecision> {
  const decide = (u: { role?: string | null; tenantSlug?: string | null } | null, tenantMatches: boolean): MpAccessDecision => {
    if (!u?.role) return { ok: false, status: 401, reason: 'no_session' }
    if (u.role === 'superadmin') return { ok: true, isSuperAdmin: true }
    if (opts.requireAdmin && u.role !== 'admin') return { ok: false, status: 403, reason: 'not_admin' }
    if (!tenantMatches) return { ok: false, status: 403, reason: 'tenant_mismatch' }
    return { ok: true, isSuperAdmin: false }
  }

  const mode = await getAccessMode()
  const session = await auth()
  const jwt = session?.user as JwtUser | undefined
  const oldDecision = decide(jwt ?? null, Boolean(jwt) && jwt!.tenantSlug === tenantSlug)
  if (mode === 'off') return oldDecision

  let newDecision: MpAccessDecision = { ok: false, status: 401, reason: 'no_session' }
  let tenantId: string | null = null
  let freshRole: string | null = null
  try {
    const { connectDB } = await import('@/lib/mongoose')
    await connectDB()
    const Tenant = (await import('@/models/Tenant')).default
    const t = await Tenant.findOne({ slug: tenantSlug }).select('_id').lean<{ _id: unknown }>()
    tenantId = t ? String(t._id) : null
    const fresh = (await getSessionUser(request)) as JwtUser | null
    if (fresh) {
      const { projectSessionUser } = await import('@/lib/organizations/projection')
      const projected = (fresh.role === 'superadmin' ? fresh : await projectSessionUser(fresh, request, tenantSlug)) as JwtUser
      freshRole = projected.role ?? null
      newDecision = decide(projected, Boolean(tenantId) && canOperateTenant(projected, tenantId))
    }
  } catch (err) {
    // Ante un error de base: nunca abre de más.
    console.warn('[mp-access] sin decisión de base:', (err as Error)?.message)
    newDecision = { ok: false, status: 403, reason: 'tenant_mismatch' }
  }

  if (mode === 'log') {
    recordShadow({
      family: opts.family, route: pathOf(request), userId: jwt?.id ?? null, tenantId,
      oldDecision: oldDecision.ok, newDecision: newDecision.ok, oldRole: jwt?.role ?? null, newRole: freshRole,
      hadJwt: Boolean(jwt), freshFound: freshRole !== null,
    })
    return oldDecision
  }
  return newDecision
}
