// ============================================================================
// Cobro automático — llamadas a Mercado Pago con la cuenta de TakeasyGO
// ============================================================================
// Rama automatico (PLAN-COBRO-AUTOMATICO.md, etapa 2). Fetch directo a la API
// (el SDK no cubre /authorized_payments). Errores: MpBillingError con el
// mensaje de Mercado Pago. Nunca se loguea el token ni el cuerpo completo.
// ============================================================================

import { getPlatformAccessToken } from '@/lib/mp-platform'

const API = 'https://api.mercadopago.com'
const TIMEOUT_MS = 10_000

export class MpBillingError extends Error {
  constructor(message: string, public status: number) {
    super(message)
    this.name = 'MpBillingError'
  }
}

export async function mpBillingFetch<T>(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown): Promise<T> {
  const token = await getPlatformAccessToken()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  let res: Response
  try {
    res = await fetch(`${API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    })
  } catch (e) {
    throw new MpBillingError((e as Error)?.name === 'AbortError' ? 'Mercado Pago no respondió' : 'Error de red con Mercado Pago', 0)
  } finally {
    clearTimeout(timer)
  }
  const text = await res.text()
  let json: any = null
  try { json = text ? JSON.parse(text) : null } catch { json = null }
  if (!res.ok) {
    throw new MpBillingError(typeof json?.message === 'string' ? json.message : `Mercado Pago respondió ${res.status}`, res.status)
  }
  return json as T
}

export interface MpPreapproval {
  id: string
  status: 'pending' | 'authorized' | 'paused' | 'cancelled'
  init_point?: string
  external_reference?: string
  payer_email?: string
  next_payment_date?: string
  auto_recurring?: { transaction_amount?: number; start_date?: string }
}

/** Un cobro de la suscripción (GET /authorized_payments/{id}). */
export interface MpAuthorizedPayment {
  id: number | string
  preapproval_id: string
  external_reference?: string
  status: 'scheduled' | 'processed' | 'recycling' | 'cancelled' | string
  transaction_amount?: number
  debit_date?: string
  retry_attempt?: number
  payment?: { id?: number | string; status?: string; status_detail?: string } | null
}
