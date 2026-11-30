// ─── Qué del envío Rapiboy puede salir del servidor (30/11/2026) ─────────────
//
// REGLA del dueño: ni el cliente ni el comercio pueden ver el costo de Rapiboy,
// el margen de TakeasyGO ni el colchón. Ven un solo «Envío» (lo que pagó el
// cliente) y, el comercio, la línea «Envíos» del saldo semanal. Todo lo demás
// queda solo para el superadmin. Usar en cada respuesta que devuelva pedidos
// al panel del comercio o al cliente.

const PRIVATE_RAPIBOY_FIELDS = [
  'quotedCost',
  'checkoutCost',
  'pendingQuoteCost',
  'margin',
  'transferBuffer',
  'platformFeePercent',
] as const

const PRIVATE_PAYMENT_FIELDS = ['rapiboySurplus'] as const

/** Copia del pedido sin los importes internos de Rapiboy (no muta el original). */
export function stripRapiboyPrivate<T>(order: T): T {
  if (!order || typeof order !== 'object') return order
  const o = (typeof (order as any).toObject === 'function' ? (order as any).toObject() : { ...(order as any) }) as any
  const r = o.deliveryProvider?.rapiboy
  if (r && typeof r === 'object') {
    const clean = { ...r }
    for (const f of PRIVATE_RAPIBOY_FIELDS) delete clean[f]
    o.deliveryProvider = { ...o.deliveryProvider, rapiboy: clean }
  }
  if (o.payment && typeof o.payment === 'object') {
    const p = { ...o.payment }
    for (const f of PRIVATE_PAYMENT_FIELDS) delete p[f]
    o.payment = p
  }
  return o as T
}

/**
 * Para el cliente además se ocultan las comisiones de TakeasyGO (cuánto del
 * pedido y del envío es de TakeasyGO).
 */
export function stripForCustomer<T>(order: T): T {
  const o = stripRapiboyPrivate(order) as any
  if (o?.payment && typeof o.payment === 'object') {
    const p = { ...o.payment }
    delete p.deliveryPlatformFeeAmount
    delete p.platformFeeAmount
    delete p.platformFeeCustomerAmount
    delete p.commissionListGapAmount
    delete p.commissionListTotal
    o.payment = p
  }
  return o as T
}
