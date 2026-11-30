// ─── Medios de pago con envío Rapiboy (30/11/2026) ──────────────────────────
//
// Decisiones del dueño:
//  · Efectivo NUNCA: el repartidor no puede volver al local con la plata.
//  · Mercado Pago siempre (el envío entra en el split: TakeasyGO cobra al instante).
//  · Transferencia SOLO si el superadmin la habilita para esa sede
//    (rapiboyConfig.allowTransfer), cuando el comercio tiene buena referencia
//    de pagos del saldo semanal. Por defecto, apagada.
//  · Kripton no (no está contemplado en el reparto del envío).
// Se aplica en: cotización (checkout), POST /orders, change-payment-method y
// payment-options. Al cliente nunca se le nombra al proveedor.

export type RapiboyPaymentMethod = 'mercadopago' | 'transfer'

export function rapiboyAllowedMethods(cfg: { allowTransfer?: boolean | null } | null | undefined): RapiboyPaymentMethod[] {
  return cfg?.allowTransfer === true ? ['mercadopago', 'transfer'] : ['mercadopago']
}

export function isMethodAllowedForRapiboy(
  method: string | null | undefined,
  cfg: { allowTransfer?: boolean | null } | null | undefined,
): boolean {
  return (rapiboyAllowedMethods(cfg) as string[]).includes(method ?? 'mercadopago')
}

/** Mensaje para el cliente (sin nombrar al proveedor). */
export function rapiboyMethodsMessage(cfg: { allowTransfer?: boolean | null } | null | undefined): string {
  return cfg?.allowTransfer === true
    ? 'Para esta dirección el envío solo se puede pagar con Mercado Pago o transferencia.'
    : 'Para esta dirección el envío solo se puede pagar con Mercado Pago.'
}
