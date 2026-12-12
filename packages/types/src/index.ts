// ============================================================================
// @takeasygo/types — Modelo de datos completo del ecosistema TakeasyGO POS
// Fuente: TakeasyGO_Arquitectura_v03.md + SECURITYPOS.md + ros.md
// ============================================================================

// ============================================================================
// 1. CORE — Roles, Dispositivos, JWT
// ============================================================================

export type Role = "admin" | "manager" | "cashier" | "waiter" | "kitchen"

/** hub = terminal de caja · spoke = cliente pareado al hub (LAN) · handheld = celular del mozo (online). */
export type DeviceType = "hub" | "spoke" | "handheld"

export interface JwtPayload {
  sub: string
  tenantId: string
  role: Role
  deviceType: DeviceType
  /** Sede del POS (multi-sede). Ausente en POS single-sede (legacy). */
  locationId?: string
  /**
   * Identificador único del token (S1-5: revocación en logout).
   * signJwt SIEMPRE lo genera; opcional en el tipo porque tokens viejos
   * (emitidos antes de S1-5) no lo traen y deben ser rechazados.
   */
  jti?: string
  /**
   * Momento del login original (epoch s). Se arrastra en cada refresh y fija
   * el tope absoluto de la sesión (HUB_SESSION_MAX_AGE_MS): un token robado
   * no se puede refrescar para siempre. Ausente en tokens previos al refresh.
   */
  authTime?: number
  iat: number
  exp: number
}

export interface JwtPair {
  accessToken: string
  refreshToken?: string
  expiresAt: number
  deviceType: DeviceType
}

// ============================================================================
// 2. TENANT — Multi-tenancy
// ============================================================================

export interface Tenant {
  id: string
  name: string
  slug: string
  config: TenantConfig
  isActive: boolean
  createdAt: Date
  updatedAt: Date
}

export interface TenantConfig {
  fiscalConfig: FiscalConfig
  paymentMethods: PaymentMethod[]
  offlineTimeout: number
  timezone: string
  currency: string
  lan: LANConfig
}

export interface LANConfig {
  port: number
  heartbeatInterval: number
  heartbeatTimeout: number
  maxConnectionsPerHub: number
  tlsEnabled: boolean
}

// ============================================================================
// 3. USER — Usuarios del sistema
// ============================================================================

export interface User {
  id: string
  tenantId: string
  name: string
  email: string
  role: Role
  pin?: string
  isActive: boolean
  createdAt?: Date
  updatedAt?: Date
}

// ============================================================================
// 4. DEVICE — Dispositivos Hub y Spokes
// ============================================================================

export interface DeviceInfo {
  id: string
  tenantId: string
  name: string
  type: DeviceType
  fingerprint: string
  isPaired: boolean
  pairedAt?: Date
  lastSeenAt?: Date
  isBlacklisted: boolean
  blacklistedAt?: Date
  blacklistedBy?: string
}

export interface HubConfig {
  deviceId: string
  tenantId: string
  lanPort: number
  tlsCert?: string
  tlsKey?: string
  jwtPrivateKey?: string
  jwtPublicKey?: string
}

export interface SpokeConfig {
  deviceId: string
  name: string
  hubId: string
  tenantId: string
}

// ============================================================================
// 5. PAIRING — Pairing Hub↔Spoke (LAN)
// ============================================================================

export interface PairingCode {
  code: string
  nonce: string
  expiresAt: Date
  jwtToken: string
  hubIp: string
  hubPort: number
  pubKey: string
}

export interface PairingRequest {
  code: string
  nonce: string
  deviceId: string
  deviceName: string
  fingerprint: string
}

export interface PairingResponse {
  success: boolean
  jwt?: string
  error?: "expired" | "invalid_code" | "rate_limited" | "device_blacklisted" | "already_paired"
  retryAfter?: number
}

// ============================================================================
// 6. PRODUCT — Menú y productos
// ============================================================================

export type ComboPriceMode = "fixed" | "sumItems"
export type ComboVisibility = "dine-in" | "takeaway" | "both"
export type ComboCarouselPosition =
  | "afterBestsellers"
  | "afterFeatured"
  | "beforeCategories"
  | "afterCategories"

export interface ComboStyle {
  bgColor?: string
  textColor?: string
  badgeLabel?: string
  urgencyLabel?: string
  imageUrl?: string
}

export interface Combo {
  id: string
  tenantId: string
  locationId?: string | null
  name: string
  description?: string
  priceMode: ComboPriceMode
  fixedPrice?: number
  itemPool: string[]
  minItems: number
  maxItems: number
  allowRepeat: boolean
  chargeCustomizationExtras: boolean
  style?: ComboStyle
  isActive: boolean
  /** Días (0 = domingo) y franja horaria. null = siempre. */
  availabilitySchedule?: { days?: number[]; from?: string; to?: string } | null
  sortOrder: number
  visibility: ComboVisibility
  /** 20/11/2026: canales donde vale (delivery/takeaway/dine-in). Vacío = según visibility. */
  channels?: Array<"delivery" | "takeaway" | "dine-in">
  createdAt?: Date | string
  updatedAt?: Date | string
}

export interface CombosCarouselConfig {
  showSection?: boolean
  sectionTitle?: string
  position?: ComboCarouselPosition
  style?: {
    backgroundColor?: string
    textColor?: string
    badgeColor?: string
    accentColor?: string
  }
}

export interface Product {
  id: string
  tenantId: string
  name: string
  description: string
  price: number
  halfPrice?: number
  /**
   * Mitad y mitad: precio de la Grande (salón) y precio de media cargado por el
   * comercio. Lo arma menu-flatten para los sabores elegibles.
   */
  halfFlavor?: { grande: number; halfPrice: number | null }
  /** Regla de cobro de la mitad y mitad del comercio (max | average | half_sum). */
  halfPricing?: 'max' | 'average' | 'half_sum'
  /** Nombre de la categoría de PRIMER nivel (también para ítems de subcategoría). */
  category: string
  /** id de la categoría de PRIMER nivel (21/11/2026: promos de descuento por categoría). */
  categoryId?: string
  /** id de la subcategoría (MenuCategory con parentId), si el ítem vive en una. */
  subcategoryId?: string
  /**
   * Estación de la comanda (la de la subcategoría o, si no, la de la
   * categoría; cocina por defecto). POS offline V2 etapa 4: el equipo sin
   * internet arma la comanda de cocina y la de barra como el server.
   */
  printRole?: "kitchen" | "bar" | "both"
  isAvailable: boolean
  /**
   * Fase J (2026-10): por qué no está disponible. «manual» = lo pausó un rol
   * (o la categoría está pausada); «stock» = el inventario no alcanza para
   * una porción. El POS lo muestra como «Faltante» / «Sin inventario».
   */
  unavailableReason?: "manual" | "stock"
  /** Porciones que alcanzan con el stock actual (inventario). Ausente = sin dato. */
  stockPortions?: number
  modifiers?: ProductModifier[]
  disabledVariantNames?: string[]
  disabledGroupIds?: string[]
  disabledOptionIds?: string[]
  imageUrl?: string
  sortOrder?: number
  isCombo?: boolean
  comboId?: string
  comboData?: Combo
  /**
   * Multi-rubro: producto del catálogo comercial. El POS identifica la variante
   * vendida (por la opción elegida en «Variante» o la única) y la busca por
   * código o código de barras. Ausente en los platos.
   */
  catalog?: ProductCatalogInfo
}

export interface ProductCatalogInfo {
  productId: string
  kind: "product" | "service"
  /** Variante única (producto sin selector de variante). */
  defaultVariantId: string | null
  variants: Array<{ variantId: string; name: string; code: string; barcode: string | null }>
}

export type ModifierGroupType = "single" | "multiple" | "fixed"

export interface ProductModifier {
  name: string
  type?: ModifierGroupType
  options: ModifierOption[]
  required?: boolean
  maxSelections?: number
  fixedCount?: number
  priceRule?: 'sum' | 'max' | 'average'
}

export interface ModifierOption {
  name: string
  price: number
  subGroups?: ProductModifier[]
  /** _id de la opción en el catálogo (para marcarla agotada desde el POS). */
  id?: string
  /** Familia de la opción (p. ej. «Chocolates»): ordena grupos grandes. */
  section?: string
  /** Agotada hoy: no se puede elegir hasta que alguien la reponga. */
  soldOut?: boolean
  /** Foto de la opción (la propia o la del registro por nombre de la carta). */
  imageUrl?: string
}

// ============================================================================
// 6b. PRODUCT CONFIGURATION — PCP resolved state
// ============================================================================

export interface ProductConfiguration {
  /** Group name → selected option name(s) */
  selections: Record<string, string | string[]>
  /** Free text observations */
  notes: string
  /** Quantity to add */
  quantity: number
}

export interface ConfiguredOrderItem {
  productId: string
  name: string
  quantity: number
  unitPrice: number
  total: number
  modifiers?: OrderItemModifier[]
  notes?: string
}

// ============================================================================
// 7. MENU SNAPSHOT — Versión del menú offline
// ============================================================================

export interface MenuSnapshot {
  version: number
  tenantId: string
  products: Product[]
  categories: MenuCategory[]
  createdAt: Date
  signature: string
  /**
   * 21/11/2026: promos «Descuento %» vigentes AHORA en la sede (fechas, días
   * y horario ya filtrados por el server). El POS las aplica como descuento
   * de la línea con @takeasygo/business/menu-discount.
   */
  menuDiscounts?: PosMenuDiscount[]
}

export interface PosMenuDiscount {
  _id: string
  type: "discount"
  title: string
  /** [] = todos los canales ('delivery' | 'takeaway' | 'dine-in'). */
  channels: string[]
  stackable: boolean
  discountTargets: Array<{
    kind: "category" | "subcategory" | "item" | "variant"
    categoryId?: string | null
    subcategoryId?: string | null
    itemId?: string | null
    variantName?: string | null
    percent: number
  }>
}

export interface MenuCategory {
  id: string
  name: string
  sortOrder: number
  isVisible: boolean
  /**
   * Presente solo en subcategorías (D13): id de la categoría padre. Las
   * categorías de primer nivel no lo tienen.
   */
  parentId?: string
}

// ============================================================================
// 8. TABLE — Mesas
// ============================================================================

export interface Table {
  id: string
  tenantId: string
  number: number
  capacity: number
  status: TableStatus
  currentOrderId?: string
  serverId?: string
  /** Nombre de quien atiende la mesa (lo fija el servidor). */
  serverName?: string
  section?: string
  needsBill?: boolean
  /** Comensales sentados (se informa al abrir la mesa; se borra al liberarla). */
  guests?: number
  /** Sector = espacio de la sede definido en el SaaS (id). */
  spaceId?: string
  /** Reserva asignada mientras la mesa está reservada. */
  reservationId?: string
  /**
   * Plano del salón (30/10): posición en su sector, forma y giro. Sin layout,
   * el POS la acomoda solo (autoLayout de @takeasygo/business).
   */
  layout?: {
    x: number
    y: number
    shape: "round" | "square" | "rect" | "clover"
    rotation: 0 | 90
  }
}

export type TableStatus = "free" | "occupied" | "reserved" | "closed" | "needs_attention"

// ============================================================================
// 9. ORDER — Órdenes
// ============================================================================

export type OrderSource = "takeasygo" | "pos" | "external" | "delivery" | "takeaway"

export type OrderStatus =
  | "pending"
  | "confirmed"
  | "preparing"
  | "ready"
  | "en_ruta"
  | "arrived"
  | "delivered"
  | "cancelled"
  | "requires_manual_attention"

/** Lo que el POS muestra de un pedido de la App (viene del SaaS vía Sync). */
export interface OrderDisplay {
  orderNumber?: string
  customerName?: string
  customerPhone?: string
  deliveryAddress?: string
  deliveryReference?: string
}

export interface Order {
  id: string
  tenantId: string
  source: OrderSource
  status: OrderStatus
  tableId?: string
  customerId?: string
  items: OrderItem[]
  total: number
  menuVersion: number
  notes?: string
  /** Número de la mesa (lo informa el server; para comanda y marcha). */
  tableNumber?: number
  /** Tiempos en espera de la marcha del mozo (piloto 06/11). */
  heldCourses?: ItemCourse[]
  /** Marchas hechas: qué tiempo y cuándo. */
  courseFires?: { course: ItemCourse; firedAt: Date | string }[]
  /** Cuándo se comandó (mandó a cocina). Lo informa el servidor (30/10). */
  sentToKitchenAt?: Date | string
  createdAt: Date
  updatedAt: Date
  syncedAt?: Date
  /** ID del pedido en el SaaS (external reference) */
  externalOrderId?: string
  /** Estado del pedido en el SyncLayer/SaaS */
  externalStatus?: 'awaiting_payment' | 'confirmed' | 'preparing' | 'ready' | 'en_ruta' | 'arrived' | 'delivered' | 'cancelled'
  /** Método de pago del pedido externo */
  paymentMethod?: PaymentMethod
  /** Modo del pedido externo (dine-in | takeaway | delivery | business) — filtros de Entrantes. */
  orderMode?: string
  /** Pedidos App (30/10/2026): número del pedido, cliente y entrega para atenderlo. */
  display?: OrderDisplay
  /**
   * Canal del pedido externo (obs. 24/10): ausente o "takeasygo" = App
   * TakeasyGO; una plataforma de delivery integrada (pedidosya, rappi…) =
   * Delivery externo. Ver apps/pos/src/services/channels.ts.
   */
  channel?: string
  /** Origen del pago: pos_charged = cobrado en POS, external_prepaid = pagado online */
  paymentSource?: 'pos_charged' | 'external_prepaid'
  /** Venta anulada con devolución (Fase 1 de caja). Ausente si no se anuló. */
  voided?: { at: Date; reason: string }
  /**
   * Devoluciones parciales de la venta cobrada (29/11/2026). `total` ya está
   * neto de ellas; los `payments` siguen siendo lo cobrado originalmente.
   */
  refunds?: OrderRefund[]
  /** Timestamp de integración al POS */
  integratedAt?: Date
  /** Quién integró el pedido al POS */
  integratedBy?: string
  /** Precio de carta sin recargo (solo pedidos externos con ajuste) */
  baseTotal?: number
  /** Monto del recargo MP/platform (solo pedidos externos con ajuste) */
  surchargeAmount?: number
  /**
   * Cobro registrado en el server (POST /pos/orders/[id]/payments), una
   * entrada por método. Ausente = la orden todavía no se cobró desde el POS.
   */
  payments?: OrderPayment[]
  /**
   * POS offline V2: hecha (o cambiada) sin internet y todavía sin confirmar
   * por el server. La respuesta del server la reemplaza y el campo desaparece.
   */
  pendingSync?: boolean
}

/** Una parte del cobro de una orden POS (centavos). */
export interface OrderPayment {
  method: PaymentMethod
  amount: number
  reference?: string
}

/** Curso del plato (Fase C, 2026-10): ordena la salida en cocina. */
export type ItemCourse = "entrada" | "principal" | "postre"

export interface OrderItem {
  /** id de la línea en el server (Order.items._id). Ausente en el carrito local. */
  lineId?: string
  productId: string
  name: string
  quantity: number
  unitPrice: number
  /** unitPrice * quantity — does NOT include modifiers. Total real = total + (modifiersPrice * quantity) */
  total: number
  modifiers?: OrderItemModifier[]
  notes?: string
  course?: ItemCourse
  /**
   * Descuento aplicado a la línea (Fase D). `total` ya viene neto de este
   * descuento; `amount` es lo descontado en centavos.
   */
  discount?: OrderItemDiscount
  /**
   * Precio cambiado al cobrar (29/11/2026, pedido de app externa). `total`
   * ya lo incluye; `amount` es lo sumado al precio de carta en centavos.
   */
  priceAdjust?: OrderItemPriceAdjust
  comboId?: string
  comboComponent?: boolean
  comboName?: string
  /** Une las líneas de UN combo vendido: dos combos iguales son dos instancias. */
  comboInstanceId?: string
  itemType?: "menuItem" | "promotion" | "reward" | "combo"
  /**
   * Canje del Club (10/12/2026): línea «CANJE» a $0. Al cargarla el POS manda
   * { storeItemId } (canje nuevo con puntos) o { redemptionId, code } (canje
   * hecho en la app); el server devuelve { redemptionId }.
   */
  reward?: OrderItemReward
}

export interface OrderItemReward {
  storeItemId?: string
  redemptionId?: string
  code?: string
}

export interface OrderItemDiscount {
  kind: "percent" | "amount"
  /** Porcentaje (1–100) o monto pedido en centavos. */
  value: number
  /** Centavos descontados de esta línea. */
  amount: number
  scope: "item" | "order"
  reason: string
  /** Nota del descuento (21/11/2026: nombre de la promo «Descuento %»). */
  note?: string
}

export interface OrderItemPriceAdjust {
  /** Centavos sumados a la línea sobre el precio de carta. */
  amount: number
  /** Centavos de más por unidad (precio cambiado por plato). Ausente = parte de un importe final. */
  unit?: number
  scope: "item" | "order"
  reason: "external_app" | "price_update" | "other"
  /** App del pedido (PedidosYa, Rappi…). */
  channel?: string
  note?: string
}

/** Devolución parcial de una venta cobrada (Order.refunds). */
export interface OrderRefund {
  id: string
  at: Date
  reason: string
  note?: string
  amount: number
  lines: { lineId: string; name: string; quantity: number; amount: number }[]
  parts: { method: PaymentMethod; amount: number }[]
  /** Hay comprobante: nota de crédito electrónica o de la impresora fiscal. */
  creditNote?: "electronic" | "controller"
}

export interface OrderItemModifier {
  /** Combos: precio de carta del agregado (la línea va en cero; lo paga el padre). */
  listPrice?: number
  name: string
  price: number
}

// ============================================================================
// 9a. SYNC ORDER — Pedido sincronizado desde el SaaS
// ============================================================================

export interface SyncOrder {
  tenantId: string
  externalOrderId: string
  source: 'takeasygo' | 'pos'
  status: 'pending' | 'confirmed' | 'preparing' | 'cancelled'
  paymentMethod?: string
  items: OrderItem[]
  total: number
  createdAt: Date
}

// ============================================================================
// 9b. KITCHEN COMMAND — Comandas de cocina
// ============================================================================

export interface KitchenCommand {
  id: string
  tenantId: string
  orderId: string
  tableNumber: number
  items: KitchenCommandItem[]
  status: "pending" | "preparing" | "ready"
  startedAt?: Date
  completedAt?: Date
  notes?: string
  delayed?: boolean
  time?: number
  createdAt: Date
  updatedAt: Date
}

export interface KitchenCommandItem {
  productId: string
  name: string
  quantity: number
  modifiers?: string[]
  notes?: string
  category: string
  station?: string
}

// ============================================================================
// 10. PAYMENT — Pagos
// ============================================================================

/**
 * Métodos de pago soportados por el POS.
 *
 * Decisión: Consenso v1 §1 — Unificación del enum.
 * - "posnet_debit" / "posnet_credit": POSNET con débito/crédito separados.
 * - "kripton": criptomoneda (integración en curso).
 * - "transfer": transferencia bancaria.
 * - Se eliminan valores ambiguos del enum anterior: "posnet", "debit", "credit", "pix", "usdt", "mixed".
 *
 * Referencia: CheckoutLayout.tsx usa 'mercadopago' | 'kripton' | 'transfer'.
 * El POS agrega efectivo y POSNET que son medios de pago presenciales.
 */
export type PaymentMethod = "cash" | "mercadopago" | "posnet_debit" | "posnet_credit" | "kripton" | "transfer"

/**
 * Canal por el cual llegó la venta.
 * Decisión: Consenso v1 §1 — Separar canal de método de pago.
 *
 * - "counter": venta presencial en mostrador/salón.
 * - "takeasygo": venta externa vía TakeasyGO (delivery, takeaway, dine-in app).
 *
 * Mapeo: orderMode del SaaS → CashChannel.
 *   'dine-in' | 'business' → 'counter'
 *   'takeaway' | 'delivery' → 'takeasygo'
 */
export type CashChannel = "counter" | "takeasygo"

export type PaymentStatus = "pending" | "completed" | "failed" | "refunded"

export interface Payment {
  id: string
  orderId: string
  tenantId: string
  method: PaymentMethod
  amount: number
  status: PaymentStatus
  createdAt: Date
}

export interface CashPayment {
  amount: number
  changeDue: number
}

export interface PosnetPayment {
  lastFourDigits: string
  cardType: "debit" | "credit"
  authorizationCode?: string
  receiptNumber?: string
}

export interface MercadoPagoPayment {
  terminalId: string
  transactionId: string
  status: "approved" | "rejected" | "pending"
  qrCode?: string
}

// ============================================================================
// 11. CASH REGISTER — Caja
// ============================================================================

export type CashRegisterStatus = "open" | "closed"

export interface CashRegister {
  id: string
  tenantId: string
  openedBy: string
  closedBy?: string
  openedAt: Date
  closedAt?: Date
  initialAmount: number
  finalAmount?: number
  expectedAmount?: number
  difference?: number
  movements: CashMovement[]
  status: CashRegisterStatus
  /** Conteo por billete declarado al cerrar (cierre ciego). */
  closingCount?: CashClosingCount | null
  /** Turno de la caja (Fase 2, 29/10): nombre y jornada YYYY-MM-DD. */
  shiftId?: string | null
  shiftName?: string | null
  shiftDate?: string | null
  /**
   * Canal default para routing de pedidos TakeasyGO.
   * Decisión: Consenso v1 §2.3 — Multi-caja routing.
   *
   * - null: esta caja acepta todos los canales (restaurante con una sola caja).
   * - 'counter': solo recibe ventas presenciales.
   * - 'takeasygo': solo recibe ventas de TakeasyGO.
   *
   * Si hay dos cajas abiertas, cada una tiene un defaultForChannel distinto.
   * Si un pedido no tiene caja target, va a pendingMovements.
   */
  defaultForChannel: CashChannel | null
  /**
   * Snapshot inmutable del cierre.
   * Decisión: Consenso v1 §3 — Z como snapshot inmutable.
   *
   * Se genera UNA VEZ al cerrar la caja. Nunca se recalcula.
   * PDF, impresión y vista web leen de este objeto.
   */
  zReport?: ZReport
  /**
   * Token de alta entropía para compartir el Z Report por link.
   * Decisión: Consenso v1 §4 — Vista web compartible.
   *
   * UUID v4 (128 bits de entropía). Válido por 30 días.
   * La URL es: {SYNC_URL}/api/v1/z-report/{shareToken}
   */
  shareToken?: string
}

export interface CashMovement {
  id: string
  type: CashMovementType
  amount: number
  reason: string
  userId: string
  timestamp: Date
  relatedOrderId?: string
  /**
   * Canal de la venta.
   * Decisión: Consenso v1 §1 — Separar canal de método de pago.
   */
  channel: CashChannel
  /**
   * Método de pago utilizado.
   * Decisión: Consenso v1 §1 — Dos campos independientes.
   *
   * Regla de negocio: expectedAmount (arqueo de efectivo) suma
   * SOLO movimientos con paymentMethod === 'cash', sin importar channel.
   */
  paymentMethod: PaymentMethod
  /** Categoría del egreso (gastos y retiros). Fase 1 de caja (2026-10). */
  category?: CashExpenseCategory | null
  /** Quién aprobó el movimiento con su PIN (retiros, anulaciones). */
  approvedBy?: string | null
  /**
   * Origen del movimiento:
   *  - pos: lo cargó el POS (manual o cobro registrado por el POS)
   *  - payment: lo registró el server al cobrar la orden
   *  - void: devolución automática de una venta anulada
   */
  source?: CashMovementSource
}

export type CashMovementSource = "pos" | "payment" | "void"

/** Categorías de egreso (ver @takeasygo/business cash-control). */
export type CashExpenseCategory =
  | "suppliers"
  | "supplies"
  | "services"
  | "salaries"
  | "owner_withdrawal"
  | "other"

/** Resumen de comprobantes electrónicos de un turno (centavos). */
export interface ZFiscalSummary {
  invoices: number
  invoicedCents: number
  creditNotes: number
  creditedCents: number
  /** Comprobantes sin CAE todavía (ARCA caída): se reintentan solos. */
  pending: number
  /**
   * IVA del turno por alícuota (facturas − notas de crédito autorizadas).
   * `netCents` = base imponible, `ivaCents` = impuesto. Ausente en Z viejos.
   */
  iva?: { rate: number; netCents: number; ivaCents: number }[]
}

/** Conteo de un billete en el cierre ciego. `value` en centavos. */
export interface CashDenominationCount {
  value: number
  count: number
}

/** Conteo físico declarado al cerrar (cierre ciego). Montos en centavos. */
export interface CashClosingCount {
  bills: CashDenominationCount[]
  coins: number
  total: number
}

export type CashMovementType =
  | "income"
  | "expense"
  | "withdrawal"
  | "deposit"
  | "sale"
  | "refund"
  | "cash_order_not_collected"

// ============================================================================
// 11b. Z REPORT — Snapshot inmutable de cierre
// ============================================================================
// Decisión: Consenso v1 §3 — El Z se genera UNA VEZ al cerrar y nunca se recalcula.
// Fuente: generateZReport() en apps/pos/src/services/z-report.ts

/**
 * Resumen de movimientos por canal.
 * Usado dentro de ZReport para el desglose counter vs takeasygo.
 */
export interface ZChannelSummary {
  sales: number
  income: number
  expenses: number
  refunds: number
  movementCount: number
}

/**
 * Reporte de cierre Z — snapshot inmutable.
 *
 * Se persiste en CashRegister.zReport al momento del cierre.
 * PDF, impresión térmica y vista web leen EXCLUSIVAMENTE de este objeto.
 * Nunca se recalcula después de generado.
 *
 * Estructura:
 * - Totales generales (inicial, esperado, final, diferencia)
 * - Desglose por canal (counter vs takeasygo)
 * - Desglose por método de pago (cash, mercadopago, posnet_debit, etc.)
 * - Resumen de movimientos (ingresos, egresos, ventas, reembolsos)
 * - Metadata (quién cerró, cuándo se generó)
 */
export interface ZReport {
  registerId: string
  tenantId: string
  closedAt: Date
  closedBy: string
  /** Turno de la caja (Fase 2). Ausente en Z viejos o sin turnos. */
  shiftName?: string | null
  shiftDate?: string | null

  // ── Totales generales ────────────────────────────────────────────
  initialAmount: number
  finalAmount: number
  expectedAmount: number
  difference: number

  // ── Desglose por canal ───────────────────────────────────────────
  byChannel: {
    counter: ZChannelSummary
    takeasygo: ZChannelSummary
  }

  // ── Desglose por método de pago ──────────────────────────────────
  // Key: PaymentMethod, Value: total de montos de ese método
  byPaymentMethod: Record<PaymentMethod, number>

  // ── Movimientos ──────────────────────────────────────────────────
  totalMovements: number
  incomeTotal: number
  expenseTotal: number
  salesTotal: number
  refundTotal: number

  // ── Control (Fase 1, 2026-10) — opcionales: los Z viejos no los tienen ──
  /** Retiros de efectivo (vales). */
  withdrawalTotal?: number
  /** Propinas del turno (piloto 06/11): ya incluidas en incomeTotal. */
  tipTotal?: number
  /** Egresos (gastos + retiros) por categoría. */
  byCategory?: Partial<Record<CashExpenseCategory, number>>
  /** Ventas anuladas en el turno (devoluciones automáticas). */
  voidCount?: number
  /** Conteo físico por billete declarado al cerrar. */
  closingCount?: CashClosingCount | null
  /** Comprobantes electrónicos del turno (Fase 5). Ausente si no factura. */
  fiscal?: ZFiscalSummary | null
  /**
   * Descuentos y ajustes de las ventas cobradas en el turno (14/11/2026).
   * INFORMATIVO: las ventas ya están netas de descuento; no entra en el
   * arqueo ni en ningún total de caja. Ausente en Z anteriores.
   */
  discounts?: ZDiscountSummary | null

  // ── Metadata ─────────────────────────────────────────────────────
  generatedAt: Date
}

/** Descuentos del turno por motivo (centavos). */
export interface ZDiscountSummary {
  /** Total descontado en las ventas del turno. */
  totalCents: number
  /** Ventas (órdenes) con algún descuento. */
  orderCount: number
  /** Importe de esas ventas sin descuento (para el % del turno). */
  grossCents: number
  byReason: { reason: string; label: string; cents: number; count: number }[]
}

// ============================================================================
// 12. FISCAL — AFIP / Facturación
// ============================================================================

export type FiscalDriver = "printer" | "wsfe"

export type ComprobanteType = "A" | "B" | "C" | "ticket"

export interface FiscalPrinterConfig {
  driver: "printer"
  connectionType: "serial" | "usb" | "tcp"
  port?: string
  ipAddress?: string
  model: string
  homologationNumber: string
}

export interface FiscalWSFEConfig {
  driver: "wsfe"
  certificate: string
  privateKey: string
  endpoint: string
  cuit: string
  puntoVenta: number
}

export type FiscalConfig = FiscalPrinterConfig | FiscalWSFEConfig

export interface FiscalDocument {
  id: string
  tenantId: string
  type: ComprobanteType
  puntoVenta: number
  numeroComprobante: number
  cae?: string
  fechaVencimientoCae?: Date
  total: number
  items: FiscalDocumentItem[]
  customerDocument?: string
  customerName?: string
  createdAt: Date
  qrData?: string
}

export interface FiscalDocumentItem {
  description: string
  quantity: number
  unitPrice: number
  total: number
  ivaRate?: number
}

// ============================================================================
// 13. SYNC EVENT — Event sourcing offline
// ============================================================================

export type SyncEventType =
  | "order.created"
  | "order.updated"
  | "order.cancelled"
  | "order.delivered"
  | "order.confirmed"
  | "order.preparing"
  | "order.ready"
  | "order.en_ruta"
  | "order.arrived"
  | "table.status_changed"
  | "payment.completed"
  | "payment.refunded"
  | "cash_register.opened"
  | "cash_register.closed"
  | "cash_register.movement"
  | "menu.snapshot_updated"
  | "device.paired"
  | "device.blacklisted"

export type EventStatus = "pending" | "synced" | "conflict" | "failed" | "expired" | "requires_manual_attention"

export interface SyncEvent {
  id: string
  tenantId: string
  type: SyncEventType
  payload: unknown
  timestamp: Date
  nonce: string
  signature: string
}

export interface OfflineEvent {
  id: string
  tenantId: string
  type: SyncEventType
  payload: unknown
  timestamp: Date
  nonce: string
  signature: string
  status: EventStatus
  retryCount: number
  lastRetryAt?: Date
  conflictData?: unknown
}

// ============================================================================
// 14. AUDIT — Auditoría
// ============================================================================

export type AuditCategory =
  | "authentication"
  | "authorization"
  | "fiscal"
  | "payment"
  | "security"
  | "system"
  | "pairing"

export interface AuditEvent {
  id: string
  tenantId: string
  category: AuditCategory
  action: string
  userId: string
  deviceId?: string
  details?: Record<string, unknown>
  ip?: string
  timestamp: Date
}

// ============================================================================
// 15. COUNTER — Módulo Counter (ros.md)
// ============================================================================

export interface CounterState {
  customer?: CustomerProfile
  order: Order
  upsellSuggestions: Product[]
  crossSellSuggestions: Product[]
  appliedPromotions: AppliedPromotion[]
  paymentMethod?: PaymentMethod
}

export interface CustomerProfile {
  id: string
  name: string
  phone?: string
  email?: string
  totalOrders: number
  totalSpent: number
  averageTicket: number
  lastVisit?: Date
  loyaltyPoints?: number
  segment?: CustomerSegment
}

export type CustomerSegment = "new" | "returning" | "vip" | "at_risk" | "churned"

export interface AppliedPromotion {
  id: string
  code: string
  discountType: "percentage" | "fixed"
  discountValue: number
  appliedAmount: number
}

// ============================================================================
// 16. CAPACITOR / PWA — Tipos nativos
// ============================================================================

export interface PWAManifest {
  name: string
  short_name: string
  description: string
  start_url: string
  display: "standalone" | "fullscreen"
  background_color: string
  theme_color: string
  icons: PWAIcon[]
}

export interface PWAIcon {
  src: string
  sizes: string
  type: string
  purpose?: string
}

// ============================================================================
// 17. CONFIG — Configuración del POS
// ============================================================================

export interface POSConfig {
  tenantId: string
  hubDeviceId: string
  syncLayerUrl: string
  socketUrl: string
  lanPort: number
  offlineTimeout: number
  fiscalConfig: FiscalConfig
  paymentMethods: PaymentMethod[]
  menuVersion: number
  lastSyncAt?: Date
}

// ============================================================================
// 19. INVENTORY — Event Ledger + Estado derivado (FASE04)
// ============================================================================

export * from "./inventory"

// ============================================================================
// 18. WEBSOCKET — Eventos Socket.io
// ============================================================================

export type SocketEvent =
  | "order:created"
  | "order:updated"
  | "order:confirmed"
  | "order:status_updated"
  | "order:cancelled"
  | "order:preparing"
  | "order:ready"
  | "order:delivered"
  | "table:updated"
  | "payment:completed"
  | "sync:pending_events"
  | "sync:conflict"
  | "spoke:connected"
  | "spoke:disconnected"
  | "pairing:request"
  | "pairing:approved"
  | "pairing:rejected"
  | "heartbeat"

export interface SocketMessage {
  event: SocketEvent
  tenantId: string
  payload: unknown
  timestamp: Date
}
