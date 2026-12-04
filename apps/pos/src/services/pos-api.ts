import { db } from "../db/dexie"
import { MAX_APPROVAL_ATTEMPTS, requestManagerPin } from "./manager-approval"
import { getCachedDeviceId, markOffline, markOnline } from "./offline/status"

// ============================================================================
// pos-api — el ÚNICO cliente HTTP de la superficie /api/[tenant]/pos/*
// ============================================================================
// Antes de M5 cada servicio armaba su propio fetch contra Sync Layer
// (`VITE_SYNC_URL`) con el `Authorization` escrito a mano: 12 constantes de
// módulo y ~25 fetches sin un solo punto donde inyectar la sede. Acá vive todo
// una vez:
//
//   · la sede viaja en `X-Location-Id` (leída de Dexie, que es donde la dejó
//     el login); si no la hay, el server resuelve solo (tenant single-sede)
//     o usa el claim `locationId` del token.
//   · el JWT vive en sessionStorage — es la única copia en claro que escribe
//     AuthContext (la de Dexie está cifrada y no se puede leer sin el PIN).
//   · cualquier error del server sale como `PosApiError` con `code`+`status`,
//     igual que el contrato `PosError` del SaaS: el POS decide por código,
//     nunca parseando mensajes.
//
// El segmento [tenant] es el `tenantId` (ObjectId) que el POS ya tiene; el
// server acepta ObjectId o slug (ver resolvePosContext).
// ============================================================================

/** Clave de sessionStorage donde AuthContext guarda la sesión en claro. */
export const SESSION_CACHE_KEY = "takeasygo_session"

/** Leída en cada llamada (no en carga de módulo): los tests la pisan antes de llamar. */
function saasUrl(): string | undefined {
  return import.meta.env.VITE_SAAS_URL
}

export type PosApiErrorCode =
  | "validation"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "transition_invalid"
  | "conflict"
  | "idempotency_mismatch"
  | "approval_required"
  | "approval_invalid"
  | "rate_limited"
  /** 423: comercio pausado por falta de pago (cobro automático). */
  | "billing_hold"
  | "internal"
  // Códigos del lado cliente (no vienen del server)
  | "no_session"
  | "network"
  /** El cajero cerró el pedido de PIN del encargado. */
  | "approval_cancelled"

export class PosApiError extends Error {
  readonly code: PosApiErrorCode
  readonly status: number
  readonly detail?: string

  constructor(
    message: string,
    code: PosApiErrorCode,
    status: number,
    detail?: string
  ) {
    super(message)
    this.name = "PosApiError"
    this.code = code
    this.status = status
    this.detail = detail
  }
}

export function isPosApiError(e: unknown): e is PosApiError {
  return e instanceof PosApiError
}

interface CachedSession {
  accessToken: string
  expiresAt?: number
  tenantId?: string
}

/**
 * Sesión en claro desde sessionStorage.
 * No existe ningún otro camino: AuthContext solo autentica vía `login()`, y
 * `login()` siempre escribe este registro (la restauración desde Dexie exige
 * PIN, que vuelve a pasar por `login()`).
 */
function readAccessToken(): string {
  try {
    const raw = sessionStorage.getItem(SESSION_CACHE_KEY)
    if (raw) {
      const session = JSON.parse(raw) as CachedSession
      if (typeof session.accessToken === "string" && session.accessToken) {
        return session.accessToken
      }
    }
  } catch {
    // sessionStorage inaccesible o JSON roto: cae al error de abajo.
  }
  throw new PosApiError(
    "Sesión no disponible: volvé a iniciar sesión",
    "no_session",
    401
  )
}

export interface PosApiRequest {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE"
  body?: unknown
  /** Equivale a `Idempotency-Key`; en V1 el POS manda `posId` acá. */
  idempotencyKey?: string
  query?: Record<string, string | number | boolean | undefined>
  /** Token explícito (si el caller ya lo tiene); si no, se lee de la sesión. */
  accessToken?: string
  /** Headers extra (POS offline: X-Pos-Op-Id, X-Pos-Occurred-At). */
  headers?: Record<string, string>
  /**
   * No pedir el PIN del encargado: el reenvío de la cola offline corre en
   * segundo plano y no puede abrir un diálogo; la operación queda para revisar.
   */
  skipApproval?: boolean
}

/**
 * Llamada autenticada a `${VITE_SAAS_URL}/api/{tenantId}/pos/{path}`.
 * Rechaza con `PosApiError`; un 401 además dispara `auth:expired` (mismo
 * comportamiento que `checkAuth` de sync-api).
 *
 * Aprobación de encargado (Fase 1 de caja): si el server responde
 * `approval_required`, se pide el PIN (services/manager-approval) y se
 * reintenta la MISMA petición con `X-Manager-Pin`. Un PIN incorrecto vuelve a
 * pedirlo, hasta MAX_APPROVAL_ATTEMPTS. Cancelar ⇒ `approval_cancelled`.
 */
export async function posApi<T>(
  tenantId: string,
  path: string,
  request: PosApiRequest = {}
): Promise<T> {
  let managerPin: string | undefined
  for (let attempt = 0; ; attempt++) {
    try {
      return await posApiOnce<T>(tenantId, path, request, managerPin)
    } catch (err) {
      if (
        !isPosApiError(err) ||
        (err.code !== "approval_required" && err.code !== "approval_invalid") ||
        attempt >= MAX_APPROVAL_ATTEMPTS ||
        request.skipApproval
      ) {
        throw err
      }
      const pin = await requestManagerPin({
        message: err.code === "approval_required" ? err.message : lastApprovalMessage ?? err.message,
        error: err.code === "approval_invalid" ? err.message : null,
      })
      if (err.code === "approval_required") lastApprovalMessage = err.message
      if (!pin) {
        throw new PosApiError("Operación cancelada: falta la aprobación del encargado", "approval_cancelled", 403)
      }
      managerPin = pin
    }
  }
}

/** Texto del último pedido de aprobación (para re-pedir tras un PIN incorrecto). */
let lastApprovalMessage: string | null = null

async function posApiOnce<T>(
  tenantId: string,
  path: string,
  request: PosApiRequest,
  managerPin: string | undefined
): Promise<T> {
  const base = saasUrl()
  if (!base) {
    throw new PosApiError(
      "Falta VITE_SAAS_URL: el POS necesita la URL del SaaS para hablar con /api/[tenant]/pos/*",
      "internal",
      500
    )
  }

  const url = new URL(`${base}/api/${encodeURIComponent(tenantId)}/pos${path}`)
  for (const [key, value] of Object.entries(request.query ?? {})) {
    if (value !== undefined) url.searchParams.set(key, String(value))
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${request.accessToken ?? readAccessToken()}`,
  }
  if (request.body !== undefined) headers["Content-Type"] = "application/json"
  if (request.idempotencyKey) headers["Idempotency-Key"] = request.idempotencyKey
  if (managerPin) headers["X-Manager-Pin"] = managerPin
  // POS offline: el server reconoce el equipo (habilitación y auditoría).
  const deviceId = getCachedDeviceId()
  if (deviceId) headers["X-Pos-Device-Id"] = deviceId
  Object.assign(headers, request.headers ?? {})

  // La sede la declara el POS; el server la valida contra el tenant y NUNCA
  // elige una por su cuenta (ver resolvePosContext).
  try {
    const config = await db.tenantConfig.get(tenantId)
    if (config?.locationId) headers["X-Location-Id"] = config.locationId
  } catch {
    // Sin Dexie no hay sede declarada: el server aplica la regla de single-sede.
  }

  let res: Response
  try {
    res = await fetch(url.toString(), {
      method: request.method ?? "GET",
      headers,
      body: request.body !== undefined ? JSON.stringify(request.body) : undefined,
    })
  } catch (e) {
    // Sin respuesta del server: el POS pasa a «sin conexión» (POS offline).
    markOffline()
    throw new PosApiError(
      e instanceof Error ? e.message : "Error de red",
      "network",
      0
    )
  }

  // Cualquier respuesta (aun un error) prueba que el server está.
  markOnline()

  if (res.ok) {
    if (res.status === 204) return undefined as T
    return (await res.json()) as T
  }

  let code: PosApiErrorCode = "internal"
  let message = `Error del servidor (${res.status})`
  let detail: string | undefined
  try {
    const payload = (await res.json()) as {
      error?: { code?: string; message?: string; detail?: string }
    }
    if (payload.error?.code) code = payload.error.code as PosApiErrorCode
    if (payload.error?.message) message = payload.error.message
    detail = payload.error?.detail
  } catch {
    // Respuesta sin cuerpo JSON: conserva el mensaje genérico.
  }

  if (res.status === 401) {
    window.dispatchEvent(new CustomEvent("auth:expired"))
  }
  // Cobro automático: el POS quedó bloqueado después del cierre de caja.
  if (res.status === 423 && code === "billing_hold") {
    window.dispatchEvent(new CustomEvent("pos:billing-hold", { detail: message }))
  }

  throw new PosApiError(message, code, res.status, detail)
}

/**
 * Descarga autenticada de un archivo de `/api/{tenantId}/pos{path}` (Fase I:
 * reportes PDF / Excel). Mismas cabeceras que posApi (token y sede); dispara
 * la descarga en el navegador con el nombre que manda el server.
 */
export async function posApiDownload(
  tenantId: string,
  path: string,
  query: Record<string, string | undefined> = {}
): Promise<void> {
  const base = saasUrl()
  if (!base) throw new PosApiError("Falta VITE_SAAS_URL", "internal", 500)
  const url = new URL(`${base}/api/${encodeURIComponent(tenantId)}/pos${path}`)
  for (const [key, value] of Object.entries(query)) if (value !== undefined) url.searchParams.set(key, value)
  const headers: Record<string, string> = { Authorization: `Bearer ${readAccessToken()}` }
  try {
    const config = await db.tenantConfig.get(tenantId)
    if (config?.locationId) headers["X-Location-Id"] = config.locationId
  } catch {
    // Sin Dexie: el server aplica la regla de single-sede.
  }
  const res = await fetch(url.toString(), { headers })
  if (!res.ok) {
    let message = `No se pudo descargar (${res.status})`
    try {
      const payload = (await res.json()) as { error?: { message?: string; code?: string } }
      if (payload.error?.message) message = payload.error.message
    } catch { /* sin cuerpo JSON */ }
    if (res.status === 401) window.dispatchEvent(new CustomEvent("auth:expired"))
    throw new PosApiError(message, "internal", res.status)
  }
  const blob = await res.blob()
  const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "reporte"
  const link = document.createElement("a")
  link.href = URL.createObjectURL(blob)
  link.download = name
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000)
}

/**
 * POS offline V2 — etapa 7: ¿el server responde? Sin token (ingreso sin
 * internet) las llamadas de siempre no salen del equipo, así que esta prueba
 * va sin credenciales y en modo «no-cors»: cualquier respuesta alcanza para
 * saber que volvió la conexión (y marca online/offline como posApi).
 */
export async function probeServer(tenantId: string): Promise<boolean> {
  const base = saasUrl()
  if (!base) return false
  try {
    await fetch(`${base.replace(/\/$/, "")}/api/${encodeURIComponent(tenantId)}/pos/offline/devices`, { method: "GET", mode: "no-cors", cache: "no-store", credentials: "omit" })
    markOnline()
    return true
  } catch {
    markOffline()
    return false
  }
}
