import mongoose, { Schema, Document } from 'mongoose'

export type OrderStatus = 'open' | 'awaiting_payment' | 'awaiting_confirmation' | 'pending' | 'confirmed' | 'preparing' | 'ready' | 'en_ruta' | 'arrived' | 'delivered' | 'cancelled' | 'requires_manual_attention'
export type OrderMode = 'takeaway' | 'dine-in' | 'business' | 'delivery'
export type PaymentStatus = 'pending' | 'approved' | 'rejected' | 'cancelled'
export type PaymentModeSnapshot = 'cash_mp' | 'deferred' | 'mixed'
export type WhoPays = 'single_payer' | 'split'
export type PaymentTiming = 'now_mp' | 'deferred_invoice'
export type GroupPaymentStatus = 'pending' | 'approved' | 'rejected' | 'cancelled' | 'refunded'

export interface ISelectedCustomizationOption {
  name: string
  /** Precio extra de esta opción en centavos. @storedAs cents */
  extraPrice: number
  subGroups?: ISelectedCustomizationGroup[]
}

export interface ISelectedCustomizationGroup {
  groupName: string
  selectedOptions: ISelectedCustomizationOption[]
}

export interface ISelectedVariant {
  name: string
  /** Precio de esta variante en centavos. @storedAs cents */
  price: number
  /** Precio takeaway de esta variante en centavos. @storedAs cents */
  takeawayPrice?: number
  /** Precio business de esta variante en centavos. @storedAs cents */
  businessPrice?: number
  /** Multi-rubro: identificador estable de la variante del catálogo comercial. */
  variantId?: string | null
}

export interface IOrderItem {
  menuItemId?: mongoose.Types.ObjectId
  /** Multi-rubro: producto del catálogo comercial (null = plato de la carta). */
  catalogProductId?: string | null
  /** Multi-rubro: variante del catálogo vendida (también para productos sin selector). */
  catalogVariantId?: string | null
  /** Multi-rubro: qué se vendió. Ausente = plato (todo lo anterior). */
  itemKind?: 'dish' | 'product' | 'service'
  promotionId?: string
  storeItemId?: mongoose.Types.ObjectId
  /** Canje del Club que originó esta línea «CANJE» (POS, 10/12/2026). */
  redemptionId?: mongoose.Types.ObjectId | null
  comboId?: string
  comboComponent?: boolean
  comboName?: string
  /** Une las líneas de UN combo vendido. */
  comboInstanceId?: string
  itemType: 'menuItem' | 'promotion' | 'reward' | 'combo'
  categoryName: string
  name: string
  description: string
  shortDescription?: string
  /** Precio base del ítem en centavos. @storedAs cents */
  basePrice: number
  /** Precio extra de customizaciones en centavos. @storedAs cents */
  extraPrice: number
  /** Precio final del ítem (base + extra) en centavos. @storedAs cents */
  price: number
  quantity: number
  /** Subtotal (price × quantity) en centavos. @storedAs cents */
  subtotal: number
  customizations: ISelectedCustomizationGroup[]
  selectedVariant?: ISelectedVariant
  printRole?: string
  addedFrom?: string
  addedByEmail?: string
  promotionTitle?: string      // Título de la promo para ticket cocina
  slotName?: string            // Nombre del slot para ticket cocina
  /** Si true, el item tenía descuento de categoría (originalPrice definido en el menú). El QR no aplicó sobre él. */
  hasCategoryDiscount?: boolean
  /**
   * 21/11/2026: descuento % de carta (promo type 'discount'). `basePrice` ya
   * viene rebajado; `listBasePrice` es el precio del plato/variante sin el %.
   */
  menuDiscount?: {
    promotionId: string
    title: string
    percent: number
    stackable: boolean
    listBasePrice: number
  } | null
  /** Curso (POS, Fase C): entrada / principal / postre. null = sin curso. */
  course?: 'entrada' | 'principal' | 'postre' | null
  /**
   * Descuento del POS sobre la línea (Fase D). `subtotal` ya está neto:
   * subtotal = price × quantity − posDiscount.amountCents.
   */
  posDiscount?: {
    kind: 'percent' | 'amount'
    value: number
    amountCents: number
    scope: 'item' | 'order'
    reason: string
    note: string | null
    by: string
    approvedBy: string | null
    at: Date
  } | null
  /**
   * Ajuste de precio HACIA ARRIBA hecho al cobrar en el POS (29/11/2026): el
   * cliente retira un pedido de una app externa (PedidosYa, Rappi…) que tiene
   * otro precio. Suma `amountCents` al importe de la línea sin tocar la carta:
   * subtotal = price × quantity + posPriceAdjust.amountCents − posDiscount.
   * `unitCents` = precio cambiado por unidad (acompaña a la cantidad); null =
   * parte de un importe final de la cuenta (monto fijo).
   */
  posPriceAdjust?: IPosPriceAdjust | null
  /**
   * Nota de cocina por item ("sin cebolla", "bien hecho").
   * El POS la emite en cada OrderItem; sin este campo se perdería al
   * sincronizar y la comanda de cocina saldría incompleta.
   */
  notes?: string | null
}

export interface IPrintLogEntry {
  printerName: string
  role: string
  success: boolean
  error: string
  printedAt: Date
}

// 'unknown' (31/10): falla a mitad de envío, pudo haber impreso. No se
// reintenta solo; una persona reimprime si hace falta.
export type PrintJobStatus = 'pending' | 'success' | 'error' | 'failed' | 'unknown'

export interface IPrintJob {
  printerId: mongoose.Types.ObjectId
  printerName: string
  role: string
  /** Payload ESC/POS pre-renderizado en base64 */
  payload: string
  status: PrintJobStatus
  attempts: number
  lastError: string | null
  printedAt: Date | null
  /**
   * true cuando el job fue generado por una reimpresión explícita del admin.
   * El agente los entrega sin importar el estado del pedido ni el gate T-lead.
   */
  isReprint?: boolean
  /** Reserva del poll que lo entregó (lib/printing/job-lifecycle). */
  claimId?: string | null
  claimedUntil?: Date | null
}

export interface IStatusTimestamps {
  confirmedAt:      Date | null
  preparingAt:      Date | null
  readyAt:          Date | null
  enRutaAt:         Date | null
  arrivedAt:        Date | null
  deliveredAt:      Date | null
  cancelledAt:      Date | null
  cancelledBy:      'client' | 'admin' | 'system' | null
  estimatedReadyAt: Date | null  // confirmedAt + location.estimatedPickupTime (línea base ICO)
  customerEstimatedReadyAt: Date | null  // confirmedAt + estimatedPickupTime + delayExtraMinutes (solo UX)
}

export interface IRewardRedemption {
  storeItemId: mongoose.Types.ObjectId
  storeItemName: string
  /** Puntos canjeados por esta recompensa. @storedAs points (not cents) */
  pointsCost: number
  /** Valor en centavos del descuento aplicado por el canje. @storedAs cents */
  cashValue?: number
  sosApplied: boolean
}

/** Una parte del cobro hecho en el POS (ver Order.posPayments). */
export interface IPosPayment {
  posId: string
  method: 'cash' | 'mercadopago' | 'posnet_debit' | 'posnet_credit' | 'transfer'
  /** @storedAs cents */
  amount: number
  reference: string | null
  userId: string
  paidAt: Date
}

/** Anulación de una venta cobrada en el POS (Fase 1 de caja, 2026-10). */
export interface IOrderItemVoid {
  at: Date
  /** _id de la línea anulada (Order.items._id). */
  lineId: string
  menuItemId: string | null
  name: string
  quantity: number
  /** Precio unitario de la línea (base + extras), en centavos. */
  unitPrice: number
  reason: 'load_error' | 'changed_mind' | 'out_of_stock' | 'delay_complaint' | 'dropped'
  /** true ⇒ el plato se preparó y se perdió: los insumos van a merma. */
  wasted: boolean
  by: string
  byRole: string
  approvedBy: string | null
}

/**
 * Anulación de una MESA entera sin cobrar (19/11/2026): cada ronda abierta
 * queda `cancelled` con este registro. Write-once. Base del reporte de
 * mesas anuladas y de la merma (lib/pos-online/tableVoid).
 */
export interface IOrderTableVoid {
  at: Date
  /** Usuario que la pidió (mozo, cajero, encargado o admin). */
  by: string
  byRole: string
  /** Admin/encargado que la autorizó (el mismo `by` si ya lo era). */
  approvedBy: string
  /** true si la autorizó otra persona con su PIN. */
  viaPin: boolean
  reason: 'load_error' | 'customer_left' | 'complaint' | 'kitchen_issue' | 'training' | 'other'
  note: string | null
  /** true ⇒ lo que se mandó a cocina se preparó y va a merma. */
  wasted: boolean
  /** Importe de la ronda al anularla (centavos). */
  amount: number
  /** Estado de la ronda al anularla (pending = nunca fue a cocina). */
  previousStatus: string
  /** Identifica las rondas de una misma anulación. */
  voidId: string
  tablePosId: string
  tableNumber: number | null
}

export interface IOrderVoid {
  at: Date
  /** Usuario que pidió la anulación. */
  by: string
  /** Encargado que la aprobó (el mismo `by` si ya era encargado). */
  approvedBy: string
  reason: 'load_error' | 'customer_left' | 'complaint' | 'other'
  note: string | null
  /** posId de la caja donde se registró la devolución. */
  registerPosId: string
}

/** Motivos del ajuste de precio hacia arriba (espejo de lib/pos-online/priceAdjust). */
export type PosPriceAdjustReason = 'external_app' | 'price_update' | 'other'

export interface IPosPriceAdjust {
  /** Centavos que se suman a la línea (> 0). */
  amountCents: number
  /** Precio cambiado: centavos de más POR UNIDAD (acompaña a la cantidad). null = monto fijo. */
  unitCents: number | null
  scope: 'item' | 'order'
  reason: PosPriceAdjustReason
  /** App externa de origen (PedidosYa, Rappi…) cuando el motivo es external_app. */
  channel: string | null
  note: string | null
  by: string
  approvedBy: string | null
  at: Date
}

/** Devolución parcial de una venta cobrada (Order.posRefunds). */
export interface IOrderRefund {
  refundId: string
  at: Date
  by: string
  byRole: string
  /** Encargado que la aprobó (el mismo `by` si ya era encargado). */
  approvedBy: string
  viaPin: boolean
  reason: 'load_error' | 'customer_left' | 'complaint' | 'other'
  note: string | null
  /** Centavos devueltos (suma de `lines` = suma de `parts`). */
  amount: number
  lines: { lineId: string; menuItemId: string | null; name: string; quantity: number; amount: number }[]
  /** De qué partes del cobro sale la devolución (posPayments.posId). */
  parts: { partPosId: string; method: string; amount: number }[]
  registerPosId: string
  /** Comprobante que la acompaña: NC electrónica, NC del controlador o ninguno. */
  creditNote: { kind: 'electronic' | 'controller'; id: string } | null
}

export interface IGroupPayment {
  _id: mongoose.Types.ObjectId
  /** Consumer record for the member (stable reference, not email as key) */
  memberConsumerId: mongoose.Types.ObjectId
  /** Display email — NOT the primary key */
  memberEmail: string
  /** Resolved member name from Consumer */
  memberName?: string
  /** ObjectIds of subdocuments in order.items[] that this member ordered */
  itemIds: mongoose.Types.ObjectId[]
  /** Pricing prorrateado — @storedAs cents */
  baseTotal: number
  /** Not a cents value */
  surchargePercent: number
  /** @storedAs cents */
  surchargeAmount: number
  /** @storedAs cents */
  platformFeeAmount: number
  /** baseTotal + surchargeAmount — what this member pays. @storedAs cents */
  total: number
  /** Payment status for this member */
  status: GroupPaymentStatus
  method: 'mercadopago' | 'transfer' | 'kripton'
  mercadopagoId?: string | null
  mercadopagoData?: Record<string, any> | null
  kriptonExternalCode?: string | null
  kriptonToken?: string | null
  kriptonData?: Record<string, any> | null
  transferConfirmed?: boolean
  transferConfirmedAt?: Date | null
  transferConfirmedBy?: string | null
  refund?: {
    amount: number
    reason: string
    mpPaymentId?: string
    processedAt: Date
    processedBy: string
  }
  createdAt: Date
  paidAt?: Date | null
}

export interface IOrder extends Document {
  tenantId: mongoose.Types.ObjectId
  locationId: mongoose.Types.ObjectId
  orderNumber: string
  status: OrderStatus
  orderMode: OrderMode
  corporateAccountId: mongoose.Types.ObjectId | null
  paymentModeSnapshot: PaymentModeSnapshot | null
  /** Who pays: single_payer (admin/empresa) or split (each member pays) */
  whoPays?: WhoPays
  /** When single_payer pays: now_mp (MP at confirm) or deferred_invoice (later) */
  paymentTiming?: PaymentTiming
  /** Individual sub-payments — only when whoPays === 'split' */
  payments?: IGroupPayment[]
  groupSessionToken: string | null
  sessionExpiresAt: Date | null
  items: IOrderItem[]
  rewardItems: IRewardRedemption[]
  /** Suma de subtotales de items en centavos. @storedAs cents */
  subtotal: number
  /** Descuento aplicado en centavos. @storedAs cents */
  discountAmount: number
  qrPromoApplied: boolean
  /** Red de beneficios (etapa 4): QrPromo que se aplicó (atribución del canje en el piloto). */
  qrPromoId?: string | null
  /** Pausa sin conexión (28/11/2026): cuándo se avisó al dueño que el pedido seguía sin atender. */
  unattendedAlertAt?: Date | null
  /** IDs de claims de hidden reward aplicados a esta orden */
  hiddenRewardClaims?: any[]
  /**
   * Red de beneficios (03/12/2026): beneficio canjeado en la tienda online del
   * comercio receptor. Si el pedido se cancela o no se paga, se devuelve.
   */
  networkBenefit?: { benefitId: string; ledgerId: string; title: string; discountCents: number } | null
  promoSlug: string | null
  promoCode: string | null
  promoCreatedBy: 'superadmin' | 'admin' | null
  /** Total de la orden en centavos. @storedAs cents */
  total: number
  customer: {
    name: string
    phone: string
    email: string
    phoneHash?: string
    pickupLocation?: { lat: number; lng: number }
  }
  payment: {
    status: PaymentStatus
    method: string
    mercadopagoId: string | null
    /** ID de la cuenta MP (mpAccounts[n]._id) que creó la preferencia. Fuente de verdad para el webhook. */
    mpAccountId: string | null
    mercadopagoData: Record<string, any> | null
    // ── Kripton ─────────────────────────────────────────────────────────
    kriptonExternalCode: string | null
    kriptonToken: string | null
    kriptonData: Record<string, any> | null
    // ── Pricing dinámico ─────────────────────────────────────────────────
    /** Base total antes de recargo en centavos. @storedAs cents */
    baseTotal: number
    /** Porcentaje de recargo (ej: 10 = 10%). Not a cents value. */
    surchargePercent: number
    /** Monto del recargo en centavos. @storedAs cents */
    surchargeAmount: number
    /** Comisión de la plataforma en centavos. @storedAs cents */
    platformFeeAmount: number
    /** Parte de la comisión que pagó el cliente vía recargo (null = sin desglose). @storedAs cents */
    platformFeeCustomerAmount?: number | null
    /** Recargo propio del comercio (null = sin desglose). @storedAs cents */
    merchantSurchargeAmount?: number | null
    /**
     * Comisión de envío de TakeasyGO (el % sumado al precio de Rapiboy). Ya
     * está incluida en platformFeeAmount y en deliveryCost. @storedAs cents
     */
    deliveryPlatformFeeAmount?: number
    /**
     * Red de beneficios (03/12/2026): comisión de la red del canje de este
     * pedido que viajó en el split de Mercado Pago (la paga el comercio
     * receptor). NO está en platformFeeAmount. @storedAs cents
     */
    networkFeeAmount?: number
    /**
     * 20/11/2026 — base de la comisión a precio de LISTA: suma de los precios
     * de carta de los productos (sin envío). La comisión de TakeasyGO nunca se
     * calcula sobre menos (lib/commission-base). null = pedido anterior. @storedAs cents
     */
    commissionListTotal?: number | null
    /** Parte de la base sumada por descuentos/promos del comercio (la absorbe el comercio). @storedAs cents */
    commissionListGapAmount?: number
    // ── Transferencia ────────────────────────────────────────────────────
    transferConfirmed: boolean
    transferConfirmedAt: Date | null
    transferConfirmedBy: string | null
    /**
     * Snapshot de la cuenta de transferencia al crear la orden (si había una
     * resuelta). Fuente de verdad para tracking y mensajes: reasignar o
     * borrar cuentas después NO cambia lo que ve el cliente de esta orden.
     * Órdenes viejas: null → el consumidor hace fallback al resolver actual.
     */
    transferAccount?: {
      accountId: string | null
      label: string | null
      alias: string | null
      cbu: string | null
      cvu: string | null
      bankName: string | null
      holderName: string | null
    } | null
    // ── Ajuste de efectivo no cobrado ───────────────────────────────────
    cashAdjustmentApplied: boolean
    cashAdjustmentAppliedAt: Date | null
    cashAdjustmentAppliedBy: string | null
    // ── Rapiboy surplus ────────────────────────────────────────────────
    /** Sobrante del envío para el COMERCIO (cobrado − comisión de envío TGO − costo real). Solo auditoría, no es comisión. @storedAs cents */
    rapiboySurplus: number
    // ── Compensación (cobro automático, etapa 5) ───────────────────────
    /**
     * Parte del split de Mercado Pago de este pedido que fue a saldar deudas
     * del comercio con TakeasyGO (comisiones de transferencia / plan impago).
     * NO es comisión del pedido (platformFeeAmount no la incluye). @storedAs cents
     */
    compensationCents?: number
    /** Cuándo se aplicó a las deudas (pago aprobado). */
    compensationAppliedAt?: Date | null
    /** Cuándo se revirtió (pedido devuelto): la deuda vuelve a aparecer. */
    compensationReversedAt?: Date | null
    // ── Idempotencia de comisión ───────────────────────────────────────
    /** true si el platformFeeAmount ya fue sumado a tenant.commissionBalance.transfer. Evita doble incremento. */
    commissionBalanceAdded: boolean
  }
  notes: string
  /** Token bearer del endpoint de tracking. Se envía por header x-tracking-token, nunca por query string. */
  trackingToken: string | null
  /** Primer uso del trackingToken (auditoría de abuso, NO invalida el token). */
  trackingTokenUsedAt: Date | null
  clientToken: string | null
  printed: boolean
  printLog: IPrintLogEntry[]
  printJobs: IPrintJob[]
  /**
   * Efectivo + impresora BARRA: la comanda se imprimió primero en la barra y
   * la impresión en cocina queda diferida hasta que el cajero decida al pasar
   * a preparación (modal Sí/No). false = sin diferimiento (flujo normal).
   */
  kitchenPrintDeferred: boolean
  statusTimestamps: IStatusTimestamps
  // ── Sincronización con POS (FUDO / BISTROSOFT) ─────────────────────────────
  posSync: {
    status: 'not_applicable' | 'pending' | 'synced' | 'failed'
    posOrderId: string | null
    attempts: number
    lastAttemptAt: Date | null
    error: string | null
  }
  // ── Pedidos programados ────────────────────────────────────────────────────
  orderTiming: 'immediate' | 'scheduled'
  scheduledPickupAt: Date | null
  scheduledStatus: 'pending_schedule' | 'active' | 'expired' | null
  loyaltyPointsUsed?: number
  /** Descuento por fidelidad en centavos. @storedAs cents */
  loyaltyDiscountAmount?: number
  rewardAdvanceApplied?: boolean
  /** Anticipo de recompensa en centavos. @storedAs cents */
  rewardAdvanceAmount?: number
  loyaltyPointsCredited: boolean
  rewardDeductionProcessed?: boolean
  source?: string
  // ── POS Online (V1) ───────────────────────────────────────────────────────
  /**
   * id generado por el POS con crypto.randomUUID(). Es el `id` que expone el
   * contrato /api/[tenant/*]/pos/* y actúa como Idempotency-Key: un reintento
   * del POS con el mismo posId NO debe crear otra orden.
   *
   * Solo existe en órdenes con source === 'pos' (el campo se OMITE en el resto,
   * por eso el índice es partialFilterExpression y no sparse).
   */
  posId?: string
  /**
   * posId de la mesa (no _id): las mesas del POS tienen su propio UUID y el
   * contrato POS expone `tableId` como ese UUID. Sin esto el POS no puede
   * rehidratar Dexie y el UI mostraría "Mesa -".
   */
  posTableId?: string | null
  /** Número de la mesa al comandar (piloto 06/11): «MESA 5» en comanda y marcha. */
  posTableNumber?: number
  /** Tiempos en espera de la marcha del mozo (piloto 06/11). */
  heldCourses?: ('entrada' | 'principal' | 'postre')[]
  /** Marchas hechas (auditoría y reportes de tiempos). */
  courseFires?: { course: 'entrada' | 'principal' | 'postre'; firedAt: Date; userId: string }[]
  /**
   * Versión del menú con la que se armó la orden. El POS la guarda en cada
   * orden (hoy siempre 1); se persiste para que el round-trip no la pierda.
   */
  menuVersion?: number
  /**
   * Cobro del POS, una entrada por método (cobro partido = varias). Fuente de
   * verdad del desglose: `payment.method` queda como el método único o
   * 'mixed' cuando hay más de uno. Write-once: se escribe en
   * POST /pos/orders/[id]/payments y la suma SIEMPRE es igual a `total`.
   */
  posPayments?: IPosPayment[]
  /** Anulación de la venta (null/ausente = no anulada). Write-once. */
  voided?: IOrderVoid | null
  /** Anulación de la mesa sin cobrar (19/11/2026). Write-once. */
  tableVoid?: IOrderTableVoid | null
  /**
   * Platos quitados o bajados DESPUÉS de mandarlos a cocina (Fase C,
   * 2026-10). Append-only: base de «anulaciones por operador» y de la merma.
   */
  itemVoids?: IOrderItemVoid[]
  /**
   * Devoluciones PARCIALES de una venta cobrada (29/11/2026). Append-only.
   * Cada una baja las líneas devueltas (y `total`), registra su devolución en
   * la caja y, si la venta estaba facturada, su nota de crédito parcial.
   * `posPayments` NO cambia: lo cobrado neto es posPayments − parts de acá
   * (lib/pos-online/refunds netPosPayments).
   */
  posRefunds?: IOrderRefund[]
  /**
   * Comensales de la venta (Fase G, KPI obligatorio del POS). Se copia de la
   * mesa a su PRIMERA ronda (las siguientes no lo repiten: no cuenta doble).
   */
  guests?: number | null
  /**
   * Canal de origen de un pedido externo: ausente/"takeasygo" = App
   * TakeasyGO; plataforma de delivery (pedidosya, rappi…) = Delivery externo.
   */
  channel?: string | null
  // ── Delivery Confirmation (atestación mutua) ───────────────────────────────
  deliveryConfirmation?: {
    customerCode: {
      code: string | null
      expiresAt: Date | null
    }
    deliveryPersonId: mongoose.Types.ObjectId | null
    deliveryPersonName: string | null
    status: 'pending' | 'assigned' | 'en_ruta' | 'arrived' | 'completed' | 'disputed'
    arrivalLat: number | null
    arrivalLng: number | null
    arrivalAt: Date | null
    completedAt: Date | null
  }
  // ── Delivery ───────────────────────────────────────────────────────────────
  deliveryAddress?: {
    street: string
    number: string
    apt?: string
    city: string
    coordinates: { lat: number; lng: number }
  }
  /** Costo de delivery en centavos. @storedAs cents */
  deliveryCost: number
  deliveryDistance: number
  deliveryRangeApplied?: {
    fromKm: number
    toKm: number
    /** Precio del rango de delivery en centavos. @storedAs cents */
    price: number
  }
  deliveryProvider?: {
    type: 'own' | 'rapiboy'
    rapiboy?: {
      tripId: string
      trackingId: string
      trackingUrl: string
      driverName?: string
      /** Costo real de Rapiboy en centavos al crear viaje. @storedAs cents */
      quotedCost: number
      /** Lo que se le cobró al cliente en centavos. @storedAs cents */
      chargedToCustomer: number
      /** Margen aplicado en centavos. @storedAs cents */
      margin: number
      environment: 'production' | 'uat'
      /** Precio real de Rapiboy en el checkout (centavos). @storedAs cents */
      checkoutCost: number
      /** Fecha/hora de la cotización en checkout */
      checkoutQuoteTimestamp: Date | null
      /** Colchón para transferencia (centavos). Solo aplica si payment.method === 'transfer'. @storedAs cents */
      transferBuffer: number
      /** Estado de la cotización pendiente de aceptación del cliente */
      quoteStatus: 'none' | 'pending_customer_accept' | 'accepted' | 'rejected' | 'expired'
      /** Nuevo precio de Rapiboy en re-cotización (centavos). @storedAs cents */
      pendingQuoteCost: number
      /** Envío nuevo que se le propone al cliente (Rapiboy + margen + colchón). Lo único que ve el cliente. @storedAs cents */
      pendingQuoteCustomerCost?: number
      /** Fecha/hora de la re-cotización */
      pendingQuoteTimestamp: Date | null
      /** Tracking encriptado de Rapiboy (consultas por TrackingEncriptado). */
      trackingEncriptado?: string
      /** Último estado de Rapiboy (catálogo /v1/LastMile/Estados). */
      estado?: number | null
      estadoNombre?: string
      /** Fase del viaje derivada del estado (lib/rapiboy/estados.ts). */
      phase?: 'searching' | 'to_pickup' | 'at_store' | 'picked_up' | 'at_customer' | 'delivered' | 'failed' | 'cancelled' | null
      /** Último aviso o consulta que cambió el estado del viaje. */
      lastEventAt?: Date | null
      /** Última consulta a GetQuery (para no consultar de más). */
      lastSyncAt?: Date | null
      /** Cuándo se avisó al local que el envío falló (una sola vez). */
      failureNotifiedAt?: Date | null
      /** % de comisión de envío de TakeasyGO aplicado en el checkout. @storedAs percent */
      platformFeePercent?: number
      /** Rapiboy no pudo crear el viaje al pasar a «Listo»: se pasó a reparto propio (y se avisó al local). */
      fallbackAt?: Date | null
      fallbackReason?: string
      /** Cuándo se avisó al local que el cliente rechazó el precio nuevo. */
      rejectionNotifiedAt?: Date | null
    }
  }
  createdAt: Date
  updatedAt: Date
  deletedAt?: Date | null
}

const RewardRedemptionSchema = new Schema<IRewardRedemption>({
  storeItemId: { type: Schema.Types.ObjectId, required: true },
  storeItemName: { type: String, required: true },
  pointsCost: { type: Number, required: true, min: 0 },
  cashValue: { type: Number, default: null },
  sosApplied: { type: Boolean, default: false },
}, { _id: false })

const SelectedVariantSchema = new Schema<ISelectedVariant>({
  name: { type: String, required: true },
  /** @storedAs cents */
  price: { type: Number, required: true },
  /** @storedAs cents */
  takeawayPrice: { type: Number },
  /** @storedAs cents */
  businessPrice: { type: Number },
  variantId: { type: String, default: undefined },
}, { _id: false })

// Schemas circulares para subGroups (misma técnica que Menu.ts)
const SelectedCustomizationOptionSchema: Schema = new Schema({}, { _id: false })
const SelectedCustomizationGroupSchema: Schema = new Schema({}, { _id: false })

SelectedCustomizationOptionSchema.add({
  name:       { type: String, required: true },
  extraPrice: { type: Number, default: 0 },
  subGroups:  { type: [SelectedCustomizationGroupSchema], default: [] },
})

SelectedCustomizationGroupSchema.add({
  groupName:       { type: String, required: true },
  selectedOptions: { type: [SelectedCustomizationOptionSchema], default: [] },
})

const OrderItemSchema = new Schema<IOrderItem>({
  menuItemId: {
    type: Schema.Types.ObjectId,
    default: null,
  },
  // Multi-rubro (catálogo comercial). Ausentes en los platos.
  catalogProductId: { type: String, default: undefined },
  catalogVariantId: { type: String, default: undefined },
  itemKind: { type: String, enum: ['dish', 'product', 'service'], default: undefined },
  promotionId: {
    type: String,
    default: null,
  },
  storeItemId: {
    type: Schema.Types.ObjectId,
    default: null,
  },
  redemptionId: {
    type: Schema.Types.ObjectId,
    default: null,
  },
  comboId: {
    type: String,
    default: null,
  },
  comboComponent: {
    type: Boolean,
    default: false,
  },
  comboName: {
    type: String,
    default: null,
  },
  comboInstanceId: {
    type: String,
    default: null,
  },
  itemType: {
    type: String,
    enum: ['menuItem', 'promotion', 'reward', 'combo'],
    default: 'menuItem',
  },
  categoryName: { type: String, default: '' },
  name: { type: String, required: true },
  description: { type: String, default: '' },
  shortDescription: { type: String, default: '' },
  /** @storedAs cents */
  basePrice: { type: Number, required: true },
  /** @storedAs cents */
  extraPrice: { type: Number, default: 0 },
  /** @storedAs cents */
  price: { type: Number, required: true },
  quantity: { type: Number, required: true, min: 1 },
  /** @storedAs cents */
  subtotal: { type: Number, required: true },
  customizations: {
    type: [SelectedCustomizationGroupSchema],
    default: [],
  },
  selectedVariant: { type: SelectedVariantSchema, default: null },
  printRole: { type: String, default: 'kitchen' },
  addedFrom: { type: String, default: null },
  addedByEmail: { type: String, default: null },
  promotionTitle: { type: String, default: null },
  slotName: { type: String, default: null },
    hasCategoryDiscount: { type: Boolean, default: false },
    menuDiscount: {
      type: new Schema(
        {
          promotionId: { type: String, required: true },
          title: { type: String, default: '' },
          percent: { type: Number, required: true },
          stackable: { type: Boolean, default: false },
          listBasePrice: { type: Number, required: true },
        },
        { _id: false }
      ),
      default: null,
    },
    notes: { type: String, default: null },
    course: { type: String, enum: ['entrada', 'principal', 'postre', null], default: null },
    posDiscount: {
      type: new Schema(
        {
          kind: { type: String, enum: ['percent', 'amount'], required: true },
          value: { type: Number, required: true, min: 1 },
          amountCents: { type: Number, required: true, min: 0 },
          scope: { type: String, enum: ['item', 'order'], required: true },
          reason: {
            type: String,
            // Espejo de DISCOUNT_REASON_IDS (@takeasygo/business/discount-policy).
            enum: ['courtesy', 'complaint', 'regular', 'staff', 'promotion', 'agreement', 'incident', 'other'],
            required: true,
          },
          note: { type: String, default: null, maxlength: 140 },
          by: { type: String, required: true },
          approvedBy: { type: String, default: null },
          at: { type: Date, required: true },
        },
        { _id: false }
      ),
      default: null,
    },
    posPriceAdjust: {
      type: new Schema(
        {
          amountCents: { type: Number, required: true, min: 1 },
          unitCents: { type: Number, default: null, min: 1 },
          scope: { type: String, enum: ['item', 'order'], required: true },
          reason: { type: String, enum: ['external_app', 'price_update', 'other'], required: true },
          channel: { type: String, default: null, maxlength: 40 },
          note: { type: String, default: null, maxlength: 140 },
          by: { type: String, required: true },
          approvedBy: { type: String, default: null },
          at: { type: Date, required: true },
        },
        { _id: false }
      ),
      default: null,
    },
  })

const GroupPaymentSchema = new Schema<IGroupPayment>({
  memberConsumerId: { type: Schema.Types.ObjectId, ref: 'Consumer', required: true },
  memberEmail: { type: String, required: true },
  memberName: { type: String, default: null },
  itemIds: [{ type: Schema.Types.ObjectId, required: true }],
  baseTotal: { type: Number, required: true, min: 0 },
  surchargePercent: { type: Number, required: true, min: 0 },
  surchargeAmount: { type: Number, required: true, min: 0 },
  platformFeeAmount: { type: Number, required: true, min: 0 },
  total: { type: Number, required: true, min: 0 },
  status: {
    type: String,
    enum: ['pending', 'approved', 'rejected', 'cancelled', 'refunded'] as const,
    default: 'pending',
  },
  method: { type: String, enum: ['mercadopago', 'transfer', 'kripton'], default: 'mercadopago' },
  mercadopagoId: { type: String, default: null },
  mercadopagoData: { type: Schema.Types.Mixed, default: null },
  kriptonExternalCode: { type: String, default: null },
  kriptonToken: { type: String, default: null },
  kriptonData: { type: Schema.Types.Mixed, default: null },
  transferConfirmed: { type: Boolean, default: false },
  transferConfirmedAt: { type: Date, default: null },
  transferConfirmedBy: { type: String, default: null },
  refund: {
    amount: { type: Number, min: 0 },
    reason: { type: String },
    mpPaymentId: { type: String },
    processedAt: { type: Date },
    processedBy: { type: String },
  },
  paidAt: { type: Date, default: null },
}, { _id: true, timestamps: { createdAt: true, updatedAt: false } })

/** Métodos que el POS puede cobrar (Kripton no está integrado en el POS). */
export const POS_PAYABLE_METHODS = ['cash', 'mercadopago', 'posnet_debit', 'posnet_credit', 'transfer'] as const
export type PosPayableMethod = (typeof POS_PAYABLE_METHODS)[number]

const PosPaymentSchema = new Schema<IPosPayment>({
  posId: { type: String, required: true },
  method: { type: String, enum: POS_PAYABLE_METHODS, required: true },
  /** @storedAs cents */
  amount: { type: Number, required: true, min: 1 },
  /** Comprobante del terminal (nro. de operación / cupón). Opcional. */
  reference: { type: String, default: null, maxlength: 100 },
  /** Usuario del token POS que cobró (nunca del body). */
  userId: { type: String, required: true },
  paidAt: { type: Date, required: true },
}, { _id: false })

// Schema separado para deliveryProvider porque "type" es keyword reservado de Mongoose
const DeliveryProviderSchema = new Schema({
  type: { type: String, enum: ['own', 'rapiboy'], default: 'own' },
  rapiboy: {
    type: {
      tripId:            { type: String, default: '' },
      trackingId:        { type: String, default: '' },
      trackingUrl:       { type: String, default: '' },
      driverName:        { type: String, default: '' },
      /** @storedAs cents */
      quotedCost:        { type: Number, default: 0 },
      /** @storedAs cents */
      chargedToCustomer: { type: Number, default: 0 },
      /** @storedAs cents */
      margin:            { type: Number, default: 0 },
      environment:       { type: String, enum: ['production', 'uat'], default: 'uat' },
      /** @storedAs cents */
      checkoutCost:      { type: Number, default: 0 },
      checkoutQuoteTimestamp: { type: Date, default: null },
      /** @storedAs cents */
      transferBuffer:    { type: Number, default: 0 },
      quoteStatus:       { type: String, enum: ['none', 'pending_customer_accept', 'accepted', 'rejected', 'expired'], default: 'none' },
      /** @storedAs cents */
      pendingQuoteCost:  { type: Number, default: 0 },
      pendingQuoteCustomerCost: { type: Number, default: 0 },
      pendingQuoteTimestamp: { type: Date, default: null },
      trackingEncriptado: { type: String, default: '' },
      estado:            { type: Number, default: null },
      estadoNombre:      { type: String, default: '' },
      phase:             { type: String, enum: ['searching', 'to_pickup', 'at_store', 'picked_up', 'at_customer', 'delivered', 'failed', 'cancelled', null], default: null },
      lastEventAt:       { type: Date, default: null },
      lastSyncAt:        { type: Date, default: null },
      failureNotifiedAt: { type: Date, default: null },
      platformFeePercent: { type: Number, default: 0 },
      fallbackAt: { type: Date, default: null },
      fallbackReason: { type: String, default: '' },
      rejectionNotifiedAt: { type: Date, default: null },
    },
    default: null,
  },
}, { _id: false })

const OrderSchema = new Schema(
  {
    tenantId: {
      type: Schema.Types.ObjectId,
      ref: 'Tenant',
      required: true,
      index: true,
    },
    locationId: {
      type: Schema.Types.ObjectId,
      ref: 'Location',
      required: true,
      index: true,
    },
    orderNumber: {
      type: String,
      required: true,
    },
    status: {
      type: String,
      enum: ['open', 'awaiting_payment', 'awaiting_confirmation', 'pending', 'confirmed', 'preparing', 'ready', 'en_ruta', 'arrived', 'delivered', 'cancelled', 'requires_manual_attention'] as const,
      default: 'awaiting_payment',
    },
    orderMode: {
      type: String,
      enum: ['takeaway', 'dine-in', 'business', 'delivery'] as const,
      required: true,
    },
    corporateAccountId: {
      type: Schema.Types.ObjectId,
      ref: 'CorporateAccount',
      default: null,
    },
    paymentModeSnapshot: {
      type: String,
      enum: ['cash_mp', 'deferred', 'mixed', null],
      default: null,
    },
    whoPays: {
      type: String,
      enum: ['single_payer', 'split'] as const,
      default: null,
    },
    paymentTiming: {
      type: String,
      enum: ['now_mp', 'deferred_invoice'] as const,
      default: null,
    },
    payments: {
      type: [GroupPaymentSchema],
      default: [],
    },
    groupSessionToken: {
      type: String,
      default: null,
    },
    sessionExpiresAt: {
      type: Date,
      default: null,
    },
    items: [OrderItemSchema],
    rewardItems: {
      type: [RewardRedemptionSchema],
      default: [],
    },
    /** @storedAs cents */
    subtotal: {
      type: Number,
      required: true,
      min: 0,
    },
    /** @storedAs cents */
    discountAmount: {
      type: Number,
      default: 0,
      min: 0,
    },
    qrPromoApplied: {
      type: Boolean,
      default: false,
    },
    // Red de beneficios: cuál QrPromo se aplicó (antes solo quedaba el sí/no).
    qrPromoId: { type: String, default: undefined },
    unattendedAlertAt: { type: Date, default: null },
    hiddenRewardClaims: {
      type: [{ type: Schema.Types.ObjectId, ref: 'HiddenRewardClaim' }],
      default: [],
    },
    networkBenefit: {
      type: {
        _id: false,
        benefitId: { type: String, required: true },
        ledgerId: { type: String, required: true },
        title: { type: String, default: '' },
        /** @storedAs cents */
        discountCents: { type: Number, default: 0, min: 0 },
      },
      default: undefined,
    },
    promoSlug: {
      type: String,
      default: null,
    },
    promoCode: {
      type: String,
      default: null,
    },
    promoCreatedBy: {
      type: String,
      enum: ['superadmin', 'admin', null],
      default: null,
    },
    /** @storedAs cents */
    total: {
      type: Number,
      required: true,
      min: 0,
    },
    customer: {
      name: { type: String, required: true, trim: true },
      phone: { type: String, default: '', trim: true },
      email: { type: String, default: '', trim: true },
      phoneHash: { type: String, default: null, index: true },
      pickupLocation: {
        lat: { type: Number, default: null },
        lng: { type: Number, default: null },
      },
    },
    payment: {
      status: {
        type: String,
        enum: ['pending', 'approved', 'rejected', 'cancelled'] as const,
        default: 'pending',
      },
      method: { type: String, default: 'mercadopago' },
      mercadopagoId: { type: String, default: null },
      /** ID de la cuenta MP que creó la preferencia — fuente de verdad para el webhook */
      mpAccountId: { type: String, default: null },
      mercadopagoData: { type: Schema.Types.Mixed, default: null },
      // ── Kripton ─────────────────────────────────────────────────────
      kriptonExternalCode: { type: String, default: null },
      kriptonToken: { type: String, default: null },
      kriptonData: { type: Schema.Types.Mixed, default: null },
      // ── Pricing dinámico ────────────────────────────────────────────
      /** @storedAs cents */
      baseTotal: { type: Number, default: 0, min: 0 },
      surchargePercent: { type: Number, default: 0, min: 0 },
      /** @storedAs cents */
      surchargeAmount: { type: Number, default: 0, min: 0 },
      /** @storedAs cents */
      platformFeeAmount: { type: Number, default: 0, min: 0 },
      /**
       * Parte de la comisión de plataforma que pagó el CLIENTE vía recargo
       * (transferencia delivery). null = pedido anterior al registro del
       * desglose (no se puede afirmar quién la pagó). @storedAs cents
       */
      platformFeeCustomerAmount: { type: Number, default: null, min: 0 },
      /** Recargo propio del comercio (queda en el negocio). null = sin desglose. @storedAs cents */
      merchantSurchargeAmount: { type: Number, default: null, min: 0 },
      /** Comisión de envío de TakeasyGO (incluida en platformFeeAmount). @storedAs cents */
      deliveryPlatformFeeAmount: { type: Number, default: 0, min: 0 },
      /** Comisión de la red cobrada en el split (no incluida en platformFeeAmount). @storedAs cents */
      networkFeeAmount: { type: Number, default: 0, min: 0 },
      /** Productos a precio de lista: piso de la base de la comisión. @storedAs cents */
      commissionListTotal: { type: Number, default: null, min: 0 },
      /** Base sumada por descuentos del comercio (comisión que absorbe el comercio). @storedAs cents */
      commissionListGapAmount: { type: Number, default: 0, min: 0 },
      // ── Transferencia ───────────────────────────────────────────────
      transferConfirmed: { type: Boolean, default: false },
      transferConfirmedAt: { type: Date, default: null },
      transferConfirmedBy: { type: String, default: null },
      // Snapshot de la cuenta de transferencia al crear la orden (write-once).
      transferAccount: { type: Schema.Types.Mixed, default: null },
      // ── Ajuste de efectivo no cobrado ─────────────────────────────
      cashAdjustmentApplied: { type: Boolean, default: false },
      cashAdjustmentAppliedAt: { type: Date, default: null },
      cashAdjustmentAppliedBy: { type: String, default: null },
      // ── Rapiboy surplus ──────────────────────────────────────────
      /** Sobrante del envío para el COMERCIO (cobrado − comisión de envío TGO − costo real). Solo auditoría, no es comisión. @storedAs cents */
      rapiboySurplus: { type: Number, default: 0, min: 0 },
      // ── Compensación (cobro automático, etapa 5) ─────────────────
      compensationCents: { type: Number, default: 0, min: 0 },
      compensationAppliedAt: { type: Date, default: null },
      compensationReversedAt: { type: Date, default: null },
      // ── Idempotencia de comisión ─────────────────────────────────
      /** true si platformFeeAmount ya fue sumado a tenant.commissionBalance.transfer. Evita doble incremento. */
      commissionBalanceAdded: { type: Boolean, default: false },
    },
    notes: { type: String, default: '', trim: true },
    trackingToken: { type: String, default: null, index: true },
    trackingTokenUsedAt: { type: Date, default: null },
    // Token del dispositivo consumer para enviar push cuando el pedido esté listo
    clientToken: { type: String, default: null, index: true },
    printed: { type: Boolean, default: false },
    // Efectivo con impresora BARRA: cocina diferida hasta confirmación del cajero
    kitchenPrintDeferred: { type: Boolean, default: false },
    statusTimestamps: {
      confirmedAt:      { type: Date, default: null },
      preparingAt:      { type: Date, default: null },
      readyAt:          { type: Date, default: null },
      enRutaAt:         { type: Date, default: null },
      arrivedAt:        { type: Date, default: null },
      deliveredAt:      { type: Date, default: null },
      cancelledAt:      { type: Date, default: null },
      cancelledBy:      { type: String, enum: ['client', 'admin', 'system', null], default: null },
      estimatedReadyAt: { type: Date, default: null },
      customerEstimatedReadyAt: { type: Date, default: null },
    },
    printLog: {
      type: [{
        printerName: { type: String, required: true },
        role: { type: String, required: true },
        success: { type: Boolean, required: true },
        error: { type: String, default: '' },
        printedAt: { type: Date, default: Date.now },
      }],
      default: [],
    },
    // ── Print jobs pre-renderizados (server-side) ────────────────────────────
    printJobs: {
      type: [{
        printerId: { type: Schema.Types.ObjectId, required: true },
        printerName: { type: String, required: true },
        role: { type: String, required: true },
        payload: { type: String, required: true }, // base64 ESC/POS
        status: { type: String, enum: ['pending', 'success', 'error', 'failed', 'unknown'], default: 'pending' },
        attempts: { type: Number, default: 0 },
        lastError: { type: String, default: null },
        printedAt: { type: Date, default: null },
        isReprint: { type: Boolean, default: false },
        claimId: { type: String, default: null },
        claimedUntil: { type: Date, default: null },
      }],
      default: [],
    },
    // ── Sincronización con POS ───────────────────────────────────────────────
    posSync: {
      status: {
        type: String,
        enum: ['not_applicable', 'pending', 'synced', 'failed'],
        default: 'not_applicable',
      },
      posOrderId:    { type: String, default: null },
      attempts:      { type: Number, default: 0 },
      lastAttemptAt: { type: Date,   default: null },
      error:         { type: String, default: null },
    },
    // ── Pedidos programados ──────────────────────────────────────────────────
    orderTiming: {
      type: String,
      enum: ['immediate', 'scheduled'],
      default: 'immediate',
    },
    scheduledPickupAt: { type: Date, default: null },
    scheduledStatus: {
      type: String,
      enum: ['pending_schedule', 'active', 'expired'],
      default: null,
    },
    loyaltyPointsUsed: {
      type: Number,
      default: 0,
    },
    /** @storedAs cents */
    loyaltyDiscountAmount: {
      type: Number,
      default: 0,
    },
    rewardAdvanceApplied: {
      type: Boolean,
      default: false,
    },
    /** @storedAs cents */
    rewardAdvanceAmount: {
      type: Number,
      default: 0,
    },
    loyaltyPointsCredited: {
      type: Boolean,
      default: false,
    },
    rewardDeductionProcessed: {
      type: Boolean,
      default: false,
    },
    source: {
      type: String,
      default: null,
      index: true,
    },
    // ── POS Online (V1) ─────────────────────────────────────────────────────
    // Sin `default`: en las órdenes no-POS el campo NO debe existir en el
    // documento, o el índice unique de abajo colisionaría entre nulls.
    posId: { type: String },
    posTableId: { type: String, default: null },
    // Piloto 06/11 — tiempos de cocina. Sin default: los pedidos que no los
    // usan no cargan los campos (aditivo, sin migración).
    posTableNumber: { type: Number, default: undefined, min: 0 },
    heldCourses: { type: [{ type: String, enum: ['entrada', 'principal', 'postre'] }], default: undefined },
    courseFires: {
      type: [{
        _id: false,
        course: { type: String, enum: ['entrada', 'principal', 'postre'], required: true },
        firedAt: { type: Date, required: true },
        userId: { type: String, required: true },
      }],
      default: undefined,
    },
    menuVersion: { type: Number, default: 1, min: 1 },
    // Array acotado (≤ 10 partes, lo valida la ruta): embebido y no colección
    // aparte porque se lee y escribe siempre junto con la orden.
    posPayments: { type: [PosPaymentSchema], default: undefined },
    guests: { type: Number, default: undefined, min: 1, max: 99 },
    channel: { type: String, default: undefined, maxlength: 40 },
    // Acotado por los ítems de la orden; se lee siempre con ella.
    itemVoids: {
      type: [
        new Schema<IOrderItemVoid>(
          {
            at: { type: Date, required: true },
            lineId: { type: String, required: true },
            menuItemId: { type: String, default: null },
            name: { type: String, required: true },
            quantity: { type: Number, required: true, min: 1 },
            unitPrice: { type: Number, required: true, min: 0 },
            reason: {
              type: String,
              enum: ['load_error', 'changed_mind', 'out_of_stock', 'delay_complaint', 'dropped'],
              required: true,
            },
            wasted: { type: Boolean, required: true },
            by: { type: String, required: true },
            byRole: { type: String, required: true },
            approvedBy: { type: String, default: null },
          },
          { _id: false }
        ),
      ],
      default: undefined,
    },
    // Acotado (pocas devoluciones por venta); se lee siempre con la orden.
    posRefunds: {
      type: [
        new Schema<IOrderRefund>(
          {
            refundId: { type: String, required: true },
            at: { type: Date, required: true },
            by: { type: String, required: true },
            byRole: { type: String, required: true },
            approvedBy: { type: String, required: true },
            viaPin: { type: Boolean, required: true },
            reason: { type: String, enum: ['load_error', 'customer_left', 'complaint', 'other'], required: true },
            note: { type: String, default: null, maxlength: 200 },
            amount: { type: Number, required: true, min: 1 },
            lines: {
              type: [
                new Schema(
                  {
                    lineId: { type: String, required: true },
                    menuItemId: { type: String, default: null },
                    name: { type: String, required: true },
                    quantity: { type: Number, required: true, min: 1 },
                    amount: { type: Number, required: true, min: 0 },
                  },
                  { _id: false }
                ),
              ],
              required: true,
            },
            parts: {
              type: [
                new Schema(
                  {
                    partPosId: { type: String, required: true },
                    method: { type: String, required: true },
                    amount: { type: Number, required: true, min: 1 },
                  },
                  { _id: false }
                ),
              ],
              required: true,
            },
            registerPosId: { type: String, required: true },
            creditNote: {
              type: new Schema(
                { kind: { type: String, enum: ['electronic', 'controller'], required: true }, id: { type: String, required: true } },
                { _id: false }
              ),
              default: null,
            },
          },
          { _id: false }
        ),
      ],
      default: undefined,
    },
    voided: {
      type: new Schema<IOrderVoid>(
        {
          at: { type: Date, required: true },
          by: { type: String, required: true },
          approvedBy: { type: String, required: true },
          reason: { type: String, enum: ['load_error', 'customer_left', 'complaint', 'other'], required: true },
          note: { type: String, default: null, maxlength: 200 },
          registerPosId: { type: String, required: true },
        },
        { _id: false }
      ),
      default: undefined,
    },
    tableVoid: {
      type: new Schema<IOrderTableVoid>(
        {
          at: { type: Date, required: true },
          by: { type: String, required: true },
          byRole: { type: String, required: true },
          approvedBy: { type: String, required: true },
          viaPin: { type: Boolean, required: true },
          reason: {
            type: String,
            enum: ['load_error', 'customer_left', 'complaint', 'kitchen_issue', 'training', 'other'],
            required: true,
          },
          note: { type: String, default: null, maxlength: 200 },
          wasted: { type: Boolean, required: true },
          amount: { type: Number, required: true, min: 0 },
          previousStatus: { type: String, required: true },
          voidId: { type: String, required: true },
          tablePosId: { type: String, required: true },
          tableNumber: { type: Number, default: null },
        },
        { _id: false }
      ),
      default: undefined,
    },
    // ── Delivery Confirmation (atestación mutua) ──────────────────────────────
    deliveryConfirmation: {
      type: {
        customerCode: {
          type: {
            code: { type: String, default: null },
            expiresAt: { type: Date, default: null },
          },
          default: null,
        },
        deliveryPersonId: {
          type: Schema.Types.ObjectId,
          ref: 'DeliveryPerson',
          default: null,
        },
        deliveryPersonName: { type: String, default: null },
        status: {
          type: String,
          enum: ['pending', 'assigned', 'en_ruta', 'arrived', 'completed', 'disputed'],
          default: 'pending',
        },
        arrivalLat: { type: Number, default: null },
        arrivalLng: { type: Number, default: null },
        arrivalAt: { type: Date, default: null },
        completedAt: { type: Date, default: null },
      },
      default: null,
    },
    // ── Delivery ─────────────────────────────────────────────────────────────
    deliveryAddress: {
      type: {
        street: { type: String, required: true },
        number: { type: String, required: true },
        apt:    { type: String, default: '' },
        city:   { type: String, required: true },
        coordinates: {
          type: { lat: { type: Number, required: true }, lng: { type: Number, required: true } },
          required: true,
        },
      },
      default: null,
    },
    /** @storedAs cents */
    deliveryCost: {
      type: Number,
      default: 0,
      min: 0,
    },
    deliveryDistance: {
      type: Number,
      default: 0,
      min: 0,
    },
    deliveryRangeApplied: {
      type: {
        fromKm: { type: Number, required: true },
        toKm:   { type: Number, required: true },
        /** @storedAs cents */
        price:  { type: Number, required: true },
      },
      default: null,
    },
    deliveryProvider: {
      type: DeliveryProviderSchema,
      default: null,
    },
    deletedAt: { type: Date, default: null, index: true },
  },
  {
    timestamps: true,
  }
)

OrderSchema.index({ tenantId: 1, createdAt: -1 })
OrderSchema.index({ tenantId: 1, locationId: 1, createdAt: -1 })
OrderSchema.index(
  { tenantId: 1, orderNumber: 1 },
  { unique: true, name: 'uniq_tenant_ordernumber' }
)
OrderSchema.index({ tenantId: 1, 'customer.phoneHash': 1 })  // tasa de recompra
OrderSchema.index({ tenantId: 1, scheduledPickupAt: 1, scheduledStatus: 1 })
OrderSchema.index({ groupSessionToken: 1 }, { sparse: true })
OrderSchema.index({ tenantId: 1, promoSlug: 1, 'customer.phoneHash': 1, createdAt: 1 }) // club audit
// Idempotencia POS Online: el posId del POS es la Idempotency-Key.
// partialFilterExpression (no sparse) para que solo las órdenes con posId
// entren en el índice — un sparse compuesto no garantiza eso.
OrderSchema.index(
  { tenantId: 1, posId: 1 },
  { unique: true, partialFilterExpression: { posId: { $type: 'string' } } }
)

const Order = mongoose.models.Order || mongoose.model<IOrder>('Order', OrderSchema)
export default Order