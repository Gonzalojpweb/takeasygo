// ============================================================================
// QR dinámico del canje del Club (10/12/2026) — funciones puras
// ============================================================================
// Mismo mecanismo que el beneficio de la red (lib/network/benefit-code):
//   · QR «TGOC:<id del canje>:<código>», el código cambia cada 30 s (HOTP con
//     un secreto propio del canje). Una captura reenviada deja de servir en
//     ~1 minuto.
//   · Código manual «ABCD1234-123456» (el código fijo del canje sin «TGO-» y
//     el código vigente) para tipear si el escaneo falla.
//   · Tolerancia ±1 paso. El uso único lo garantiza la entrega atómica
//     (pending → claimed) más qrLastStep.
// El código fijo «TGO-XXXX-XXXX» sirve solo para canjes viejos que todavía no
// tienen QR dinámico; la entrega queda registrada como validada «con código».
// ============================================================================

import crypto from 'crypto'
import { base32Decode, base32Encode, currentStep, hotp } from '@/lib/totp'

export const REDEMPTION_QR_PREFIX = 'TGOC'
export const REDEMPTION_STEP_SECONDS = 30

export function newRedemptionSecret(): string {
  return base32Encode(crypto.randomBytes(20))
}

/** «TGO-AB12-CD34» → «AB12CD34» (referencia del código manual). */
export function redemptionRef(redemptionCode: string): string {
  return redemptionCode.toUpperCase().replace(/^TGO-/, '').replace(/[^A-Z0-9]/g, '')
}

export function redemptionDynamicCode(secretB32: string, nowMs = Date.now()): { code: string; step: number; secondsLeft: number } {
  const step = currentStep(nowMs)
  const secondsLeft = REDEMPTION_STEP_SECONDS - Math.floor((nowMs / 1000) % REDEMPTION_STEP_SECONDS)
  return { code: hotp(base32Decode(secretB32), step), step, secondsLeft }
}

export function redemptionPayload(redemptionId: string, redemptionCode: string, code: string): { qr: string; manual: string } {
  // En mayúsculas: el QR usa el modo alfanumérico (0-9, A-Z, «:») y queda con
  // menos módulos, más fácil de leer desde una pantalla.
  return { qr: `${REDEMPTION_QR_PREFIX}:${redemptionId.toUpperCase()}:${code}`, manual: `${redemptionRef(redemptionCode)}-${code}` }
}

export type RedemptionCredential =
  | { kind: 'qr'; redemptionId: string; code: string }
  | { kind: 'manual'; ref: string; code: string }
  | { kind: 'fixed'; redemptionCode: string }

/**
 * Lee lo que escaneó o tipeó la caja: QR «TGOC:<id>:123456», manual
 * «AB12CD34-123456» o el código fijo «TGO-AB12-CD34». null = forma inválida.
 */
export function parseRedemptionCredential(raw: unknown): RedemptionCredential | null {
  if (typeof raw !== 'string') return null
  const s = raw.trim().toUpperCase()
  // El separador «:» se acepta cambiado o ausente: una lectora USB configurada
  // con otra distribución de teclado lo tipea como «Ñ», «;» u otro carácter.
  let m = /^TGOC[^0-9A-F]?([0-9A-F]{24})[^0-9]?(\d{6})$/.exec(s)
  if (m) return { kind: 'qr', redemptionId: m[1].toLowerCase(), code: m[2] }
  m = /^TGO-([A-Z0-9]{4})-([A-Z0-9]{4})$/.exec(s)
  if (m) return { kind: 'fixed', redemptionCode: `TGO-${m[1]}-${m[2]}` }
  m = /^([A-Z0-9]{8})[\s-]*(\d{6})$/.exec(s)
  if (m) return { kind: 'manual', ref: m[1], code: m[2] }
  return null
}

/** Verifica el código dinámico con ±1 paso. Devuelve el paso aceptado o null. */
export function verifyRedemptionDynamicCode(secretB32: string, code: string, lastStep: number | null, nowMs = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null
  let secret: Buffer
  try { secret = base32Decode(secretB32) } catch { return null }
  const now = currentStep(nowMs)
  for (const step of [now, now - 1, now + 1]) {
    if (lastStep != null && step <= lastStep) continue
    if (crypto.timingSafeEqual(Buffer.from(hotp(secret, step)), Buffer.from(code))) return step
  }
  return null
}

/** Vencimiento al marcar «Ya estoy en el local»: el mayor entre el actual y llegada + 2 h. */
export const ARRIVAL_GRACE_MS = 2 * 60 * 60 * 1000
export function expiryAfterArrival(current: Date | null | undefined, arrivedAt: Date): Date {
  const floor = new Date(arrivedAt.getTime() + ARRIVAL_GRACE_MS)
  return current && current.getTime() > floor.getTime() ? current : floor
}

/** Últimos 4 dígitos del celular (para que la caja compare con la persona). */
export function phoneLast4(phone: string | null | undefined): string | null {
  const digits = (phone ?? '').replace(/\D/g, '')
  return digits.length >= 4 ? digits.slice(-4) : null
}
