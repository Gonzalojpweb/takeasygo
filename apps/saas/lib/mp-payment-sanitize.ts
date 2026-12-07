// ============================================================================
// Pago de MercadoPago sin datos personales (07/12/2026)
// ============================================================================
// MercadoPago devuelve el pago completo: email, nombre, DNI y teléfono del
// comprador, IP, datos de la tarjeta y dirección. Nada de eso se guarda
// (regla: «nada de IP, user agent ni teléfono en claro»). Se conservan solo
// los datos para conciliar: estado, montos, medio, cuotas, comisiones,
// reembolsos y la cuenta que cobró. Lista blanca: un campo nuevo de MP no
// entra hasta que se lo agregue acá a propósito.
// ============================================================================

type Json = Record<string, unknown>

const TOP_LEVEL = [
  'id', 'status', 'status_detail', 'operation_type', 'payment_method_id', 'payment_type_id',
  'currency_id', 'transaction_amount', 'transaction_amount_refunded', 'installments',
  'date_created', 'date_approved', 'date_last_updated', 'money_release_date', 'money_release_status',
  'external_reference', 'collector_id', 'marketplace_owner', 'sponsor_id', 'live_mode', 'captured',
  'binary_mode', 'statement_descriptor', 'issuer_id', 'processing_mode', 'merchant_account_id',
] as const

const TRANSACTION_DETAILS = [
  'net_received_amount', 'total_paid_amount', 'installment_amount', 'overpaid_amount', 'financial_institution',
] as const

function pick(src: unknown, keys: readonly string[]): Json | undefined {
  if (!src || typeof src !== 'object') return undefined
  const out: Json = {}
  for (const k of keys) {
    const v = (src as Json)[k]
    if (v !== undefined) out[k] = v
  }
  return Object.keys(out).length ? out : undefined
}

/** Copia del pago apta para guardar: sin comprador, tarjeta, IP ni dirección. */
export function sanitizeMpPayment(payment: unknown): Json | null {
  if (!payment || typeof payment !== 'object') return null
  const p = payment as Json
  const out: Json = pick(p, TOP_LEVEL) ?? {}

  const td = pick(p.transaction_details, TRANSACTION_DETAILS)
  if (td) out.transaction_details = td

  if (Array.isArray(p.fee_details)) {
    out.fee_details = p.fee_details.map((f) => pick(f, ['type', 'amount', 'fee_payer'])).filter(Boolean)
  }
  if (Array.isArray(p.refunds)) {
    out.refunds = p.refunds.map((r) => pick(r, ['id', 'amount', 'status', 'date_created', 'source'])).filter(Boolean)
  }
  // Comisión del marketplace (split de TakeasyGO): solo el monto.
  const app = pick(p, ['application_fee', 'marketplace_fee'])
  if (app) Object.assign(out, app)

  return out
}
