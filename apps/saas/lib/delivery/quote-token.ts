import crypto from 'crypto'

// ─── Cotización de envío firmada (30/11/2026) ───────────────────────────────
//
// Antes, «Calcular costo de envío» cotizaba con Rapiboy y al confirmar el
// pedido se volvía a cotizar: si el precio cambiaba en el medio, se cobraba el
// nuevo sin avisar (el cliente veía un envío y pagaba otro). Ahora la
// cotización que ve el cliente viaja firmada y el pedido cobra exactamente ese
// importe mientras esté vigente. Sin token (o vencido) se re-cotiza y, si el
// precio cambió, el pedido se frena para que el cliente vea el nuevo.
//
// El token no lleva datos personales: sede, una huella de la dirección,
// coordenadas e importes. Solo se usa para envíos de Rapiboy (el rango propio
// es fijo y se recalcula igual).

/** Vigencia del precio acordado con el cliente. Al pasar a «Listo» se vuelve a
 *  cotizar igual (flujo de precio nuevo existente). */
export const DELIVERY_QUOTE_TTL_MS = 15 * 60 * 1000

export interface DeliveryQuotePayload {
  v: 1
  tenantId: string
  locationId: string
  /** Huella de calle + número + barrio (sha256, sin el texto). */
  addr: string
  lat: number
  lng: number
  distance: number
  /** Envío que paga el cliente, con todo incluido (centavos). */
  cost: number
  /** Precio de Rapiboy (centavos). */
  rapiboyCost: number
  /** Colchón incluido en `cost` (centavos). */
  buffer: number
  exp: number
}

function secret(): string {
  const s = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET
  if (!s) throw new Error('AUTH_SECRET no está configurada')
  return `delivery-quote:${s}`
}

export function addressFingerprint(a: { street: string; number: string; city: string }): string {
  const norm = (v: string) => (v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()
  return crypto.createHash('sha256').update(`${norm(a.street)}|${norm(a.number)}|${norm(a.city)}`).digest('base64url')
}

export function signDeliveryQuote(p: Omit<DeliveryQuotePayload, 'v' | 'exp'>, now = Date.now()): string {
  const payload: DeliveryQuotePayload = { v: 1, ...p, exp: now + DELIVERY_QUOTE_TTL_MS }
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url')
  const mac = crypto.createHmac('sha256', secret()).update(body).digest('base64url')
  return `${body}.${mac}`
}

/** Devuelve la cotización si la firma es válida, no venció y corresponde a la misma sede y dirección. */
export function verifyDeliveryQuote(
  token: string | null | undefined,
  expected: { tenantId: string; locationId: string; address: { street: string; number: string; city: string } },
  now = Date.now(),
): DeliveryQuotePayload | null {
  if (!token || typeof token !== 'string' || token.length > 2000) return null
  const [body, mac] = token.split('.')
  if (!body || !mac) return null
  const good = crypto.createHmac('sha256', secret()).update(body).digest('base64url')
  const a = Buffer.from(mac)
  const b = Buffer.from(good)
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null
  let p: DeliveryQuotePayload
  try {
    p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
  } catch {
    return null
  }
  if (p?.v !== 1 || typeof p.exp !== 'number' || p.exp < now) return null
  if (p.tenantId !== expected.tenantId || p.locationId !== expected.locationId) return null
  if (p.addr !== addressFingerprint(expected.address)) return null
  if (![p.lat, p.lng, p.distance, p.cost, p.rapiboyCost, p.buffer].every(n => typeof n === 'number' && Number.isFinite(n))) return null
  if (p.cost <= 0 || p.rapiboyCost <= 0) return null
  return p
}

/** Colchón sobre el precio de Rapiboy (centavos), en TODOS los medios de pago desde el 30/11/2026. */
export function rapiboyTransferBuffer(rapiboyCost: number, bufferPct: number | null | undefined): number {
  const pct = typeof bufferPct === 'number' && Number.isFinite(bufferPct) ? bufferPct : 1.5
  return Math.round(rapiboyCost * (pct / 100))
}

/**
 * Envío que paga el cliente para un precio de Rapiboy (centavos): Rapiboy +
 * margen de la sede + colchón. Es el ÚNICO número de envío que puede ver el
 * cliente (o el comercio); nunca el precio de Rapiboy.
 */
export function rapiboyCustomerPrice(
  rapiboyCost: number,
  cfg: { margen?: number | null; transferBufferPercentage?: number | null } | null | undefined,
): number {
  const margen = typeof cfg?.margen === 'number' && Number.isFinite(cfg.margen) ? cfg.margen : 0
  return Math.round(rapiboyCost * (1 + margen / 100)) + rapiboyTransferBuffer(rapiboyCost, cfg?.transferBufferPercentage)
}
