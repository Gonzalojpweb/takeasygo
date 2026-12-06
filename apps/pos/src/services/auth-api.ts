const SYNC_URL = import.meta.env.VITE_SYNC_URL;

/** Identidad para el Header (ROS W0S §2). La autorización sigue en el JWT. */
export interface SessionProfile {
  userName: string
  /** Rol POS: admin | manager | cashier */
  role: string
  tenantName: string
  locationName: string | null
  /**
   * Módulos del rubro del comercio (Sync, 06/12/2026): sin `dineIn` no hay
   * Salón ni mozo; sin `reservations` no hay Reservaciones. Ausente (Sync
   * anterior o sesión guardada antes) = se muestra todo, como siempre.
   */
  modules?: string[]
}

export interface LoginResponse {
  accessToken: string
  expiresAt: number
  deviceType: "hub"
  /** Ausente si el Sync es anterior al ROS v2 (el Header cae a valores genéricos). */
  profile?: SessionProfile
}

export interface PosLocation {
  id: string
  name: string
  slug: string
  address: string
  acceptsOrders: boolean
}

// ============================================================================
// Errores de login tipados (root del POS, obs. UX 25/10)
// ============================================================================
// La pantalla de acceso nunca muestra el texto crudo del servidor: cada falla
// tiene un tipo, y el root le pone título, explicación y acción propios.
//   network      → sin red / servidor inalcanzable (se reintenta solo)
//   credentials  → 401: PIN / email / contraseña incorrectos
//   locked       → 429 account_locked: bloqueo temporal (retryAfter en s)
//   rate_limited → 429 por IP: demasiados intentos desde este equipo
//   role         → 403 ROLE_NOT_ALLOWED: el usuario no tiene rol de POS
//   location     → 400 INVALID_LOCATION: la sede ya no existe / no es suya
//   server       → 5xx
//   unknown      → cualquier otra cosa
export type LoginErrorKind = "network" | "credentials" | "locked" | "rate_limited" | "role" | "location" | "server" | "unknown"

export class LoginError extends Error {
  readonly kind: LoginErrorKind
  readonly status: number
  /** Segundos hasta poder reintentar (bloqueos). */
  readonly retryAfter: number | null
  constructor(kind: LoginErrorKind, status: number, retryAfter: number | null = null, serverMessage?: string) {
    super(serverMessage || `Login failed: ${kind}`)
    this.name = "LoginError"
    this.kind = kind
    this.status = status
    this.retryAfter = retryAfter
  }
}

/** Traduce la respuesta del Sync a un tipo de error (pura, testeable). */
export function loginErrorFrom(
  status: number,
  body: { code?: string; retryAfter?: number; error?: string } | null,
  retryAfterHeader?: string | null
): LoginError {
  const code = body?.code
  const retry = Number(body?.retryAfter ?? retryAfterHeader)
  const retryAfter = Number.isFinite(retry) && retry > 0 ? Math.ceil(retry) : null
  if (status === 401) return new LoginError("credentials", status, null, body?.error)
  if (status === 429) return new LoginError(code === "account_locked" ? "locked" : "rate_limited", status, retryAfter, body?.error)
  if (status === 403) return new LoginError(code === "ROLE_NOT_ALLOWED" ? "role" : "unknown", status, null, body?.error)
  if (status === 400 && code === "INVALID_LOCATION") return new LoginError("location", status, null, body?.error)
  if (status >= 500) return new LoginError("server", status, null, body?.error)
  return new LoginError("unknown", status, null, body?.error)
}

async function postLogin(payload: Record<string, unknown>): Promise<LoginResponse> {
  let res: Response
  try {
    res = await fetch(`${SYNC_URL}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
  } catch {
    throw new LoginError("network", 0)
  }
  if (!res.ok) {
    const body = await res.json().catch(() => null)
    throw loginErrorFrom(res.status, body, res.headers.get("Retry-After"))
  }
  return res.json()
}

export async function loginWithPin(
  employeePin: string,
  tenantId: string,
  locationId?: string
): Promise<LoginResponse> {
  return postLogin({ mode: "pin", employeePin, tenantId, locationId })
}

export async function loginWithEmail(
  email: string,
  password: string,
  locationId?: string
): Promise<LoginResponse> {
  return postLogin({ mode: "email", email, password, locationId })
}

// Fetches the tenant's active locations for the sede picker (multi-sede POS).
// Requires a valid hub JWT (temporary login).
export async function getLocations(jwt: string): Promise<PosLocation[]> {
  const res = await fetch(`${SYNC_URL}/api/v1/locations`, {
    headers: { Authorization: `Bearer ${jwt}` },
  })
  if (!res.ok) return []
  const data = await res.json()
  return data.locations ?? []
}

// ============================================================================
// Refresh del token (Auditoría POS Online V1 §1.4)
// ============================================================================
// El token del hub vive 30 min. AuthContext llama a refreshSession ~5 min
// antes del vencimiento: el Sync re-valida usuario/rol/sede, rota el jti y
// respeta el tope absoluto de la sesión (16 h desde el login).

export class RefreshError extends Error {
  /** `session_max_age`, `invalid_session`, `location_inactive`, `network`, `http_<n>`… */
  readonly code: string
  readonly status: number

  constructor(code: string, status: number) {
    super(`Refresh failed: ${code}`)
    this.name = "RefreshError"
    this.code = code
    this.status = status
  }

  /** 401/403: el server dijo que no — reintentar no sirve, hay que reingresar. */
  get isFinal(): boolean {
    return this.status === 401 || this.status === 403
  }
}

export async function refreshSession(accessToken: string): Promise<LoginResponse> {
  const syncUrl = import.meta.env.VITE_SYNC_URL
  let res: Response
  try {
    res = await fetch(`${syncUrl}/api/v1/auth/refresh`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
    })
  } catch {
    throw new RefreshError("network", 0)
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { code?: string }
    throw new RefreshError(body.code ?? `http_${res.status}`, res.status)
  }
  return res.json()
}

/**
 * Después de un refresh, el token anterior queda vetado en el Sync (Redis
 * local) pero el SaaS tiene su propia denylist (Upstash): se revoca también
 * allá para que no quede un token vivo de más. Best-effort, sin reintentos:
 * si falla, vence solo en ≤30 min.
 */
export function revokeReplacedTokenAtSaas(oldAccessToken: string): void {
  const saasUrl = import.meta.env.VITE_SAAS_URL
  if (!saasUrl) return
  void postRevoke(`${saasUrl}/api/auth/logout`, oldAccessToken)
}

// ============================================================================
// Revocación en logout (S1-5)
// ============================================================================

const REVOKE_TIMEOUT_MS = 3000

export interface RevokeResult {
  /** El Sync Layer aceptó la revocación (denylist local de EC2). */
  sync: boolean
  /** El SaaS aceptó la revocación (denylist Upstash — la que Vercel lee). */
  saas: boolean
}

async function postRevoke(url: string, accessToken: string): Promise<boolean> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REVOKE_TIMEOUT_MS)
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: controller.signal,
    })
    // 401 = ese lado ya no acepta el token (revocado, expirado o inválido):
    // la revocación de HECHO está lograda, no hay nada que reintentar.
    // Clave para el reintento tras un 503: la memoria local del servidor
    // ya lo tenía denylisteado y el segundo intento contesta 401.
    // Con el logout idempotente (r3) un 401 no es lo esperado (el endpoint
    // responde 200/503): queda logueado para diagnosticar token expirado
    // o clave mal configurada.
    if (res.status === 401) {
      console.warn(`[logout] 401 de ${url}: el servidor no acepta el token (expirado/invalido)`)
    }
    return res.ok || res.status === 401
  } catch {
    // Red caída, timeout o abort: el logout LOCAL igual sigue. Best-effort.
    return false
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Revoca el token en los DOS verificadores (dual store, S1-5): sync
 * (Redis local de EC2, que protege su HTTP y su socket.io) y saas
 * (Upstash, que protege /api/[tenant]/pos/*). Nunca lanza: un fallo
 * parcial deja el otro lado cubierto y el token local se tira igual.
 *
 * Si un lado no confirma (503 o red caída), se reintenta EN MEMORIA:
 * 3 envíos con backoff (~10s, ~30s; ventana <60s), con timer por token.
 * Un 401 en la respuesta ya cuenta como confirmado (ese lado no acepta
 * el token: revocado/expirado/inválido = sin token vivo que temer).
 * El token NO se
 * persiste en ningún lado — guardarlo en localStorage sería una
 * regresión (credencial viva legible por cualquier XSS). Sin red en esa
 * ventana queda el residual de ≤30 min (exp), que F1 cierra con
 * tokensValidAfter.
 *
 * Las URLs se leen acá y no en carga de módulo: los tests las pisan
 * antes de llamar (mismo criterio que pos-api saasUrl()).
 */
export async function revokeSession(accessToken: string): Promise<RevokeResult> {
  // Solo cancela reintentos PREVIOS de ESTE token (re-ingreso del mismo
  // logout). Otros tokens en vuelo conservan sus timers (defecto 2).
  clearPendingRevoke(accessToken)
  const result = await revokeRemaining(accessToken, { sync: false, saas: false })

  const retry = sidesWorthRetrying(result)
  if (retry.sync || retry.saas) {
    console.warn('[logout] revocación server-side parcial:', result, '- reintentos en memoria')
    scheduleRevokeRetry(accessToken, result, 1)
  }
  return result
}

/** Reintenta SOLO los lados que siguen fallando y tienen URL configurada. */
async function revokeRemaining(
  accessToken: string,
  prev: RevokeResult
): Promise<RevokeResult> {
  const syncUrl = import.meta.env.VITE_SYNC_URL
  const saasUrl = import.meta.env.VITE_SAAS_URL

  const syncPromise: Promise<boolean> =
    !prev.sync && syncUrl
      ? postRevoke(`${syncUrl}/api/v1/auth/logout`, accessToken)
      : Promise.resolve(prev.sync)
  const saasPromise: Promise<boolean> =
    !prev.saas && saasUrl
      ? postRevoke(`${saasUrl}/api/auth/logout`, accessToken)
      : Promise.resolve(prev.saas)

  const [sync, saas] = await Promise.all([syncPromise, saasPromise])
  return { sync, saas }
}

function sidesWorthRetrying(prev: RevokeResult): { sync: boolean; saas: boolean } {
  return {
    sync: !prev.sync && Boolean(import.meta.env.VITE_SYNC_URL),
    saas: !prev.saas && Boolean(import.meta.env.VITE_SAAS_URL),
  }
}

// Backoff: intento 1 inmediato + reintentos a los 10s y 30s → 3 envíos
// en total, ventana <60s. Todo en memoria (module scope): si la página
// se recarga, se pierde — aceptado, es exactamente el residual que
// documentamos.
const REVOKE_RETRY_DELAYS_MS = [10_000, 30_000]

// Timer de reintento POR TOKEN (ronda 2, defecto 2): dos logouts seguidos
// (turnover de caja) no se pisan — el segundo solo cancela/reemplaza su
// propio timer, nunca el del token anterior.
const pendingRetryTimers = new Map<string, ReturnType<typeof setTimeout>>()

function clearPendingRevoke(accessToken?: string): void {
  if (accessToken === undefined) {
    for (const timer of pendingRetryTimers.values()) clearTimeout(timer)
    pendingRetryTimers.clear()
    return
  }
  const timer = pendingRetryTimers.get(accessToken)
  if (timer !== undefined) {
    clearTimeout(timer)
    pendingRetryTimers.delete(accessToken)
  }
}

function scheduleRevokeRetry(
  accessToken: string,
  prev: RevokeResult,
  attempt: number
): void {
  clearPendingRevoke(accessToken)

  if (attempt > REVOKE_RETRY_DELAYS_MS.length) {
    console.error(
      `[logout] revocación NO confirmada tras ${REVOKE_RETRY_DELAYS_MS.length + 1} intentos ` +
        '(residual ≤30 min hasta exp):',
      prev
    )
    return
  }

  const timer = setTimeout(async () => {
    pendingRetryTimers.delete(accessToken)
    const next = await revokeRemaining(accessToken, prev)
    if (next.sync && next.saas) {
      console.log(`[logout] revocación confirmada en el intento ${attempt + 1}`)
      return
    }
    console.warn(`[logout] revocación aún parcial (intento ${attempt + 1}):`, next)
    scheduleRevokeRetry(accessToken, next, attempt + 1)
  }, REVOKE_RETRY_DELAYS_MS[attempt - 1])
  pendingRetryTimers.set(accessToken, timer)
}

/** Solo para tests: cancela TODOS los reintentos pendientes. */
export function __resetRevokeRetriesForTests(): void {
  clearPendingRevoke()
}
