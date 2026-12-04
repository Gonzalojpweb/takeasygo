import { posApi } from "./pos-api"

// ============================================================================
// QR presencial de MercadoPago desde la caja (03/12/2026)
// ============================================================================
// Si la sede tiene el QR activado (y no tiene posnet Point), cobrar con
// MercadoPago muestra un QR en la pantalla: el cliente lo escanea con su app y
// la caja espera la aprobación (consulta cada 2 s, hasta 10 minutos, lo que
// dura el QR). El cajero puede cancelar. El server verifica el pago en
// MercadoPago por el monto exacto: el POS no decide si se aprobó.
// ============================================================================

const POLL_MS = 2000
const MAX_WAIT_MS = 10 * 60 * 1000

export interface QrWaitState {
  amountCents: number
  qrData: string
  detail: string
  cancel: () => void
}

type Listener = (state: QrWaitState | null) => void
let current: QrWaitState | null = null
const listeners = new Set<Listener>()

function emit(state: QrWaitState | null) {
  current = state
  listeners.forEach((l) => l(state))
}

export function subscribeQrWait(listener: Listener): () => void {
  listeners.add(listener)
  listener(current)
  return () => listeners.delete(listener)
}

export async function isQrEnabled(tenantId: string): Promise<boolean> {
  try {
    const { enabled } = await posApi<{ enabled: boolean }>(tenantId, "/qr")
    return enabled
  } catch {
    return false
  }
}

export class QrChargeError extends Error {
  constructor(message: string, readonly canceled = false) {
    super(message)
    this.name = "QrChargeError"
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Cobra `amountCents` con el QR. Devuelve el id de pago de MercadoPago. */
export async function chargeWithQr(tenantId: string, orderId: string, amountCents: number): Promise<string> {
  const { chargeId, qrData } = await posApi<{ chargeId: string; qrData: string }>(tenantId, "/qr", {
    method: "POST",
    body: { orderId, amount: amountCents },
  })

  let canceled = false
  const cancel = () => {
    canceled = true
  }
  emit({ amountCents, qrData, detail: "Que el cliente escanee el QR con la app de MercadoPago", cancel })

  try {
    const started = Date.now()
    for (;;) {
      if (canceled) {
        await posApi(tenantId, `/qr/${encodeURIComponent(chargeId)}`, { method: "DELETE" }).catch(() => undefined)
        throw new QrChargeError("Cobro con QR cancelado", true)
      }
      if (Date.now() - started > MAX_WAIT_MS) {
        await posApi(tenantId, `/qr/${encodeURIComponent(chargeId)}`, { method: "DELETE" }).catch(() => undefined)
        throw new QrChargeError("El QR venció sin pago. Probá de nuevo.")
      }
      await sleep(POLL_MS)
      const status = await posApi<{ state: string; paymentId: string | null; detail: string }>(
        tenantId,
        `/qr/${encodeURIComponent(chargeId)}`
      ).catch(() => ({ state: "waiting", paymentId: null, detail: "Sin conexión, reintentando…" }))
      if (status.state === "approved" && status.paymentId) return status.paymentId
      if (status.state !== "waiting") throw new QrChargeError(status.detail || "El pago no se aprobó", status.state === "canceled")
      emit({ amountCents, qrData, detail: status.detail || "Esperando el pago", cancel })
    }
  } finally {
    emit(null)
  }
}
