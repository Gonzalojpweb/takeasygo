import crypto from 'crypto'

// ============================================================================
// Cookie del link del influencer (04/12/2026)
// ============================================================================
// Guarda QUÉ link se usó y CUÁNDO, firmada (HMAC) para que nadie la invente
// ni le cambie la fecha. Vive 90 días; la ventana real (7/15/30) se evalúa en
// el servidor al registrarse, así una atribución vencida queda registrada como
// «vencida» y el superadmin la puede reactivar.
// ============================================================================

export const REF_COOKIE = 'tgo_ref'
export const REF_COOKIE_MAX_AGE = 90 * 86_400
export const VISITOR_COOKIE = 'tgo_vid'

function secret(): string {
  const s = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET || process.env.ENCRYPTION_KEY
  if (!s) throw new Error('Falta AUTH_SECRET para firmar el link del influencer')
  return s
}

function sign(payload: string): string {
  return crypto.createHmac('sha256', secret()).update(`influencer-ref:${payload}`).digest('base64url').slice(0, 32)
}

export interface RefPayload { code: string; clickedAt: Date }

export function encodeRefCookie(code: string, clickedAt: Date): string {
  const payload = `${code}.${clickedAt.getTime()}`
  return `${payload}.${sign(payload)}`
}

export function decodeRefCookie(value: string | undefined | null): RefPayload | null {
  if (!value || value.length > 200) return null
  const parts = value.split('.')
  if (parts.length !== 3) return null
  const [code, ts, sig] = parts
  if (!/^[a-z0-9-]{3,40}$/.test(code) || !/^\d{10,14}$/.test(ts)) return null
  const expected = sign(`${code}.${ts}`)
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null
  const clickedAt = new Date(Number(ts))
  if (Number.isNaN(clickedAt.getTime()) || clickedAt.getTime() > Date.now() + 60_000) return null
  return { code, clickedAt }
}

/** ¿El link sigue dentro de su ventana (días desde el clic)? */
export function withinWindow(clickedAt: Date, windowDays: number, now = new Date()): boolean {
  return now.getTime() - clickedAt.getTime() <= windowDays * 86_400_000
}

/** Lee una cookie del header `Cookie` (sin depender de next/headers). */
export function readCookie(header: string | null | undefined, name: string): string | null {
  if (!header) return null
  for (const part of header.split(';')) {
    const i = part.indexOf('=')
    if (i > 0 && part.slice(0, i).trim() === name) {
      try { return decodeURIComponent(part.slice(i + 1).trim()) } catch { return null }
    }
  }
  return null
}
