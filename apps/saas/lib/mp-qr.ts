import mongoose from 'mongoose'
import { randomUUID } from 'crypto'
import Tenant from '@/models/Tenant'
import Location from '@/models/Location'
import { decrypt } from '@/lib/crypto'
import { getMpAccountForLocation, isOAuthValid } from '@/lib/mercadopago'

// ============================================================================
// MercadoPago QR presencial desde el POS (03/12/2026)
// ============================================================================
// API de Orders (QR dinámico). Docs:
//   developers/es/docs/qr-code/create-store-and-pos   (sucursal + caja)
//   developers/es/reference/in-person-payments/qr-code/orders/create-order/post
//   · POST /users/{id}/stores        sucursal (external_id)
//   · POST /v2/pos                   caja (external_id, modo pdv)
//   · POST /v1/orders                type "qr", config.qr.mode "dynamic"
//   · GET  /v1/orders/{id}           estado (created/processed/expired/…)
//   · POST /v1/orders/{id}/cancel    cancelar (solo si sigue created)
// La plata va a la cuenta del comercio. Con el token OAuth (comercio conectado
// a la aplicación de TakeasyGO) se puede sumar marketplace_fee: se usa SOLO
// para la comisión de la red de un canje (la venta POS no paga comisión).
// El cobro se da por bueno SOLO si la order está procesada por el MISMO monto.
// ============================================================================

const MP_API = 'https://api.mercadopago.com'
const TIMEOUT_MS = 15_000

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>

export class MpQrError extends Error {
  constructor(message: string, readonly status = 409) {
    super(message)
    this.name = 'MpQrError'
  }
}

export type QrChargeState = 'waiting' | 'approved' | 'rejected' | 'canceled' | 'expired' | 'error'

export interface QrToken {
  token: string
  /** Token OAuth de la aplicación de TakeasyGO: permite marketplace_fee. */
  oauth: boolean
}

/** Token del comercio para la sede: OAuth si está vigente (permite split), si no la cuenta propia. */
export async function qrTokenFor(tenantId: string, locationId: string): Promise<QrToken> {
  const [tenant, location] = await Promise.all([
    Tenant.findById(tenantId).select('mpAccounts mercadopago mpOAuth mpMode featureFlags flags').lean(),
    Location.findOne({ _id: locationId, tenantId }).select('settings.mpAccountId').lean<{ settings?: { mpAccountId?: string | null } }>(),
  ])
  if (!tenant) throw new MpQrError('Comercio no encontrado', 404)
  const account = getMpAccountForLocation(tenant, location?.settings?.mpAccountId ?? null)
  if (!account) throw new MpQrError('El comercio no tiene MercadoPago conectado')
  const oauth = isOAuthValid(account) && Boolean(account.oauthAccessToken)
  const encrypted = oauth ? account.oauthAccessToken : account.accessToken
  if (!encrypted) throw new MpQrError('El comercio no tiene MercadoPago conectado')
  try {
    return { token: decrypt(encrypted), oauth }
  } catch {
    throw new MpQrError('No se pudo leer la credencial de MercadoPago')
  }
}

async function mp<T>(token: string, path: string, init: RequestInit = {}, fetchImpl: FetchLike = fetch): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  let res: Response
  try {
    res = await fetchImpl(`${MP_API}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
      signal: controller.signal,
    })
  } catch {
    throw new MpQrError('MercadoPago no respondió', 502)
  } finally {
    clearTimeout(timer)
  }
  const body = (await res.json().catch(() => ({}))) as T & { message?: string; errors?: Array<{ message?: string }> }
  if (!res.ok) {
    const msg = (body as { message?: string }).message ?? (body as { errors?: Array<{ message?: string }> }).errors?.[0]?.message ?? res.status
    throw new MpQrError(`MercadoPago: ${msg}`, res.status === 404 ? 404 : 502)
  }
  return body
}

const pesos = (cents: number) => (cents / 100).toFixed(2)

/** IDs externos estables por sede (MP: sucursal ≤ 60, caja ≤ 40, alfanuméricos). */
export function qrExternalIds(locationId: string): { storeExternalId: string; posExternalId: string } {
  return { storeExternalId: `TGOS${locationId}`, posExternalId: `TGOP${locationId}`.slice(0, 40) }
}

interface LocationForQr {
  _id: mongoose.Types.ObjectId | string
  name: string
  address?: string
  geo?: { coordinates?: [number, number] } | null
}

/**
 * Sucursal + caja de MercadoPago para la sede (idempotente: si ya existen con
 * nuestro external_id, se reusan). Devuelve los datos a guardar en la sede.
 */
export async function ensureQrPos(token: string, location: LocationForQr, fetchImpl?: FetchLike): Promise<{ mpUserId: string; storeId: string; posExternalId: string }> {
  const me = await mp<{ id?: number | string }>(token, '/users/me', {}, fetchImpl)
  if (!me.id) throw new MpQrError('No se pudo identificar la cuenta de MercadoPago', 502)
  const mpUserId = String(me.id)
  const { storeExternalId, posExternalId } = qrExternalIds(String(location._id))

  // Sucursal
  const found = await mp<{ results?: Array<{ id: number | string }> }>(token, `/users/${mpUserId}/stores/search?external_id=${encodeURIComponent(storeExternalId)}`, {}, fetchImpl)
    .catch(() => ({ results: [] as Array<{ id: number | string }> }))
  let storeId = found.results?.[0]?.id !== undefined ? String(found.results[0].id) : ''
  if (!storeId) {
    const [lng, lat] = location.geo?.coordinates ?? [-58.3816, -34.6037]
    const street = (location.address || location.name).slice(0, 80)
    const created = await mp<{ id?: number | string }>(token, `/users/${mpUserId}/stores`, {
      method: 'POST',
      body: JSON.stringify({
        name: location.name.slice(0, 60),
        external_id: storeExternalId,
        location: { street_name: street, street_number: '0', city_name: 'Buenos Aires', state_name: 'Capital Federal', latitude: lat, longitude: lng, reference: 'TakeasyGO' },
      }),
    }, fetchImpl)
    if (!created.id) throw new MpQrError('MercadoPago no creó la sucursal', 502)
    storeId = String(created.id)
  }

  // Caja (modo pdv: cobra el monto que manda el POS)
  const pos = await mp<{ results?: Array<{ id: number | string }> }>(token, `/pos?external_id=${encodeURIComponent(posExternalId)}`, {}, fetchImpl)
    .catch(() => ({ results: [] as Array<{ id: number | string }> }))
  if (!pos.results?.length) {
    await mp(token, '/v2/pos', {
      method: 'POST',
      headers: { 'X-Idempotency-Key': `pos-${posExternalId}` },
      body: JSON.stringify({ name: `Caja ${location.name}`.slice(0, 60), external_store_id: storeExternalId, external_id: posExternalId, config: { qr: { operating_mode: 'pdv' } } }),
    }, fetchImpl)
  }
  return { mpUserId, storeId, posExternalId }
}

/** Crea el cobro QR dinámico. `feeCents` > 0 solo con token OAuth. */
export async function createQrOrder(
  token: string,
  input: { posExternalId: string; amountCents: number; externalReference: string; description: string; feeCents?: number; idempotencyKey?: string },
  fetchImpl?: FetchLike
): Promise<{ id: string; qrData: string }> {
  if (!Number.isSafeInteger(input.amountCents) || input.amountCents < 1) throw new MpQrError('Monto inválido', 400)
  const fee = input.feeCents && input.feeCents > 0 ? Math.min(input.feeCents, input.amountCents - 1) : 0
  const body = await mp<{ id?: string; type_response?: { qr_data?: string } }>(token, '/v1/orders', {
    method: 'POST',
    headers: { 'X-Idempotency-Key': input.idempotencyKey ?? randomUUID() },
    body: JSON.stringify({
      type: 'qr',
      total_amount: pesos(input.amountCents),
      external_reference: input.externalReference.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64),
      description: input.description.slice(0, 150),
      expiration_time: 'PT10M',
      config: { qr: { external_pos_id: input.posExternalId, mode: 'dynamic' } },
      transactions: { payments: [{ amount: pesos(input.amountCents) }] },
      ...(fee > 0 ? { marketplace_fee: pesos(fee) } : {}),
    }),
  }, fetchImpl)
  if (!body.id || !body.type_response?.qr_data) throw new MpQrError('MercadoPago no devolvió el QR', 502)
  return { id: body.id, qrData: body.type_response.qr_data }
}

/** Estado del cobro: `approved` solo si la order está procesada por el monto esperado. */
export async function qrOrderStatus(token: string, orderId: string, expectedCents: number, fetchImpl?: FetchLike): Promise<{ state: QrChargeState; paymentId: string | null; detail: string }> {
  const o = await mp<{ status?: string; status_detail?: string; total_amount?: string; transactions?: { payments?: Array<{ id?: string; status?: string; status_detail?: string; amount?: string; paid_amount?: string }> } }>(
    token, `/v1/orders/${encodeURIComponent(orderId)}`, {}, fetchImpl,
  )
  const status = (o.status ?? '').toLowerCase()
  const payment = o.transactions?.payments?.[0]
  if (status === 'processed') {
    const paid = Math.round(Number(payment?.paid_amount ?? payment?.amount ?? o.total_amount ?? 0) * 100)
    if (paid === expectedCents) return { state: 'approved', paymentId: payment?.id ?? orderId, detail: 'Pago aprobado' }
    return { state: 'error', paymentId: payment?.id ?? null, detail: 'El monto cobrado no coincide' }
  }
  if (status === 'expired') return { state: 'expired', paymentId: null, detail: 'El QR venció sin pago' }
  if (status === 'canceled' || status === 'cancelled') return { state: 'canceled', paymentId: null, detail: 'Cobro cancelado' }
  if (status === 'refunded') return { state: 'error', paymentId: payment?.id ?? null, detail: 'El pago fue devuelto' }
  if (payment?.status === 'failed' || payment?.status === 'rejected') return { state: 'rejected', paymentId: null, detail: `Pago rechazado${payment.status_detail ? ` (${payment.status_detail})` : ''}` }
  return { state: 'waiting', paymentId: null, detail: 'Esperando que el cliente escanee y pague' }
}

export async function cancelQrOrder(token: string, orderId: string, fetchImpl?: FetchLike): Promise<void> {
  await mp(token, `/v1/orders/${encodeURIComponent(orderId)}/cancel`, { method: 'POST', headers: { 'X-Idempotency-Key': `cancel-${orderId}` } }, fetchImpl).catch(() => undefined)
}

/** Caja QR configurada en la sede, o null. */
export async function qrPosFor(tenantId: string, locationId: string): Promise<{ posExternalId: string } | null> {
  const loc = await Location.findOne({ _id: new mongoose.Types.ObjectId(locationId), tenantId })
    .select('settings.mpQr')
    .lean<{ settings?: { mpQr?: { enabled?: boolean; posExternalId?: string | null } | null } }>()
  const q = loc?.settings?.mpQr
  return q?.enabled && q.posExternalId ? { posExternalId: q.posExternalId } : null
}
