import { useState, useMemo, useCallback, useEffect, useRef } from "react"
import { useOfflineStatus } from "../../hooks/useOfflineStatus"
import { cartPromoDiscounts, productPromoPercent } from "../../utils/menu-promos"
import type { ComponentType } from "react"
import type { ItemCourse, Product, OrderItem, CustomerProfile, Order } from "@takeasygo/types"
import { calculateItemTotal, allocatePayments, tipRelatedOrderId, COURSE_SEQUENCE, type CheckoutPart, type AllocatedPayment } from "@takeasygo/business/browser"
import { useLiveQuery } from "dexie-react-hooks"
import { useTables } from "../../hooks/useTables"
import { useMenu } from "../../hooks/useMenu"
import { useEscapeBack } from "../../hooks/useEscapeBack"
import { setItemAvailability, setOptionSoldOut } from "../../services/menu"
import { usePayments } from "../../hooks/usePayments"
import { useOrders } from "../../hooks/useOrders"
import { useLayout } from "../layout/LayoutContext"
import { useAuth } from "../../hooks/useAuth"
import { ProductSelector } from "../shared/ProductSelector"
import { PaymentProcessingOverlay, type ChargingSnapshot } from "../shared/PaymentProcessingOverlay"
import { getOfflineStatus } from "../../services/offline/status"
import { ProductConfigSheet, type ProductConfigDraft } from "../shared/ProductConfigSheet"
import { ComboBuilderSheet, type ComboUnit } from "../shared/ComboBuilderSheet"
import { buildComboLines, comboWireFields, removeCartLine } from "../../utils/combo"
import { scaleLineTotal, selectionsFromItem } from "../../utils/product-config"
import { OrderPanel } from "../shared/OrderPanel"
import { OrderReview } from "../shared/OrderReview"
import { CustomerSearch } from "../shared/CustomerSearch"
import { SaleDoneModal } from "../shared/SaleDoneModal"
import { CheckoutPanel, type CheckoutMeta, type CheckoutTip } from "../shared/CheckoutPanel"
import { useCourseHolds } from "../shared/Courses"
import { registerCounterSale } from "../../services/counter-sale"
import { SalonMap, SalonHeaderBar, useSalonView } from "../shared/SalonMap"
import { TableDetail } from "./TableDetail"
import { ContextActionPanel, type ContextActionGroup } from "../shared/ContextActionPanel"
import { useTableActivity } from "../../hooks/useTableActivity"
import { useNow } from "../../hooks/useNow"
import { usePopularProducts } from "../../hooks/usePopularProducts"
import { useCounterConfig } from "../../hooks/useCounterConfig"
import { WorkspaceViewBar } from "../shared/WorkspaceViewBar"
import { posFeatures, type PosFeatures } from "../layout/contexts"
import { homeCounterView, visibleCounterViewIds, type CounterView } from "./counter-views"
import { OPEN_APP_ORDERS_EVENT } from "../layout/AppOrderBanner"
import { SalonSetup } from "./SalonSetup"
import { ReservationsView } from "./ReservationsView"
import { useReservations } from "../../hooks/useReservations"
import { actOnReservation, markReservationsSeen, type PosReservation, type ReservationAction } from "../../services/reservations"
import { isAppOrder, isExternalDeliveryOrder, DELIVERY_PLATFORMS } from "../../services/channels"
import { GuestsDialog } from "../shared/GuestsDialog"
import { VoidItemDialog } from "../shared/VoidItemDialog"
import { VoidTableDialog } from "../shared/VoidTableDialog"
import { ReprintComandaDialog, type ComandaStation } from "../shared/ReprintComandaDialog"
import { ConfirmDialog } from "../shared/ConfirmDialog"
import { DiscountDialog } from "../shared/DiscountDialog"
import { PriceAdjustDialog } from "../shared/PriceAdjustDialog"
import { NetworkBenefitDialog } from "../shared/NetworkBenefitDialog"
import { ClubRewardDialog, type ClubRewardPick } from "../shared/ClubRewardDialog"
import { ClubRequestsPanel } from "../shared/ClubRequestsPanel"
import { fetchClubRequests } from "../../services/club"
import { useDiscountPolicy, evaluateForCurrentUser } from "../../services/discount-policy"
import { formatCurrency, timeAgo } from "../../utils/format"
import { fireCourse, recordPayments, takeOfflineInvoiceReason, settleToDelivered, setOrderCustomerPhone, voidSentItem, type ItemVoidReason, discountOrderLine, removeOrderLineDiscount, discountTable, removeTableDiscounts, type DiscountRequest, discountOrder, discountOrderLines, expectedDiscountCents, DISCOUNT_REASONS, reprintComanda, applyNetworkBenefit, cancelOrder, adjustOrderPrice, adjustOrderLinesPrice, removeOrderPriceAdjust, adjustTablePrice, removeTablePriceAdjust, PRICE_ADJUST_REASONS, type PriceAdjustRequest } from "../../services/order"
import { printPrecuenta, voidTable } from "../../services/table"
import type { TableVoidReason } from "@takeasygo/business/browser"
import { sendWaiterOrderToKitchen } from "../../services/waiter-order"
import { useKitchenCommands } from "../../hooks/useKitchenCommands"
import { PosApiError } from "../../services/pos-api"
import { playOrderNotification } from "../../services/notification-sound"
import { db } from "../../db/dexie"
import { connectSocket } from "../../services/socket-client"
import {
  UtensilsCrossed, Store, Calendar, Smartphone, Bike, PackageCheck,
  Plus, Users, Receipt, Unlock, Printer, Split, Percent, Gift, Flame, ArrowLeftRight, CalendarClock, DoorOpen, UserCheck, UserX, Unlink, Ban, Tags,
} from "lucide-react"
import { confirmTransferPayment, notifyStatusToSyncLayer } from "../../services/sync-api"
import { transformExternalOrder, cancelExternalOrder, updateExternalOrderStatus, advanceExternalOrder } from "../../services/external-orders"
import {
  AppOrderDetail,
  AppOrdersHead,
  ReceiveGrid,
  RunBoard,
  customerLabel,
  matchesFilter,
  nextStep,
  orderNumberLabel,
  payStateOf,
  type AppOrderFilter,
} from "../IncomingOrders/AppOrders"
import {
  OFF_CONFIG,
  defaultInvoiceChoice,
  getFiscalConfig,
  invoiceOrder,
  invoiceIntentFor,
  type FiscalConfig,
  type FiscalDocumentSummary,
  type InvoiceChoice,
  getControllerDocument,
  controllerOutcomeText,
  CONTROLLER_ACTIVE,
  type ControllerDocument,
} from "../../services/fiscal"
import { chargeOnPoint, isPointEnabled, PointChargeError } from "../../services/mp-point"
import { chargeWithQr, isQrEnabled, QrChargeError } from "../../services/mp-qr"
import { BackButton } from "../shared/BackButton"

type Scene = "salon" | "mesa" | "mover" | "productos" | "revision" | "cobro" | "cierre" | "setup" | "mostrador_rapido" | "mostrador_entregas" | "entrantes" | "delivery" | "reservaciones"
type EntrantesSubView = "gateway" | "kanban"

interface ViewDef {
  id: CounterView
  label: string
  icon: ComponentType<{ size?: number; className?: string }>
}

// Vistas del Counter (obs. 24/10):
//   · Pedidos App       = pedidos de la App TakeasyGO (SaaS online): aceptar y seguir.
//   · Delivery externo  = apps de delivery integradas (PedidosYa, Rappi…): canal propio.
//   · «Mis Pedidos» se eliminó: las rondas de mesa viven en el contexto Mesa y los
//     pedidos de Mostrador para entregar, en Mostrador → «Para entregar».
const COUNTER_VIEWS: ViewDef[] = [
  { id: "salon", label: "Salón", icon: UtensilsCrossed },
  { id: "mostrador", label: "Mostrador", icon: Store },
  { id: "entrantes", label: "Internos", icon: Smartphone },
  { id: "delivery", label: "Externos", icon: Bike },
  { id: "reservaciones", label: "Reservaciones", icon: Calendar },
]

interface CartItem extends OrderItem {
  product: Product
  /** Canje del Club (10/12/2026): puntos que descuenta esta línea «CANJE». */
  clubPoints?: number
}


/**
 * Mensaje para el cajero. Los errores de negocio del server (400/409) traen
 * un mensaje en castellano que explica qué pasó (p. ej. "precio de carta
 * cambió"); antes se mostraba siempre el genérico (Auditoría §11.5-2).
 * Un 500 es opaco por diseño: se muestra el fallback.
 */
function describePosError(err: unknown, fallback: string): string {
  if (err instanceof PosApiError && err.status >= 400 && err.status < 500 && err.status !== 401) {
    return err.message || fallback
  }
  return fallback
}

const ALL_FEATURES = posFeatures(undefined)

export function CounterDashboard({ role, features = ALL_FEATURES }: { role?: string; features?: PosFeatures } = {}) {
  const { state } = useAuth()
  const tenantId = state.status === "authenticated" ? state.tenantId : undefined
  const jwt = state.status === "authenticated" ? state.jwt?.accessToken : undefined

  // Multi-rubro (06/12/2026): un comercio que no es gastronómico no ve Salón
  // ni Reservaciones (ruido visual) y el Counter arranca en Mostrador.
  const visibleViews = useMemo(() => visibleCounterViewIds(features), [features])
  const homeView = homeCounterView(features)
  const showReservations = visibleViews.includes("reservaciones")

  const [scene, setScene] = useState<Scene>(() => (homeView === "salon" ? "salon" : "mostrador_rapido"))
  const [view, setView] = useState<CounterView>(homeView)
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null)
  const [cart, setCart] = useState<CartItem[]>([])
  const [customer, setCustomer] = useState<CustomerProfile | null>(null)
  const [showCustomerSearch, setShowCustomerSearch] = useState(false)
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null)
  // Obs. UX 30/10: la hoja de personalización flota sobre la grilla (no es
  // una escena): el carrito sigue a la vista. index ≠ null ⇒ edita esa línea.
  const [configuring, setConfiguring] = useState<{ product: Product; index: number | null; initial?: ProductConfigDraft; scene: Scene } | null>(null)
  // Cobro: `paying` bloquea el doble click; `pendingOrderIdRef` fija el posId
  // de la orden ANTES del primer intento para que un reintento no la duplique.
  const [paying, setPaying] = useState(false)
  // Cobro en curso: lo que ve el cajero en la capa de «Procesando cobro»
  // (la mesa se vacía por detrás mientras tanto).
  const [charging, setCharging] = useState<ChargingSnapshot | null>(null)
  // Piloto 06/11: tiempo de lo que se carga (entrada/principal/postre).
  const [activeCourse, setActiveCourse] = useState<ItemCourse | undefined>(undefined)
  const courseHolds = useCourseHolds(cart)
  const [firingCourse, setFiringCourse] = useState<ItemCourse | null>(null)
  // «Dividir cuenta» abre el cobro directo en «Por platos»; se apaga al salir.
  const [checkoutStartSplit, setCheckoutStartSplit] = useState(false)
  useEffect(() => {
    if (scene !== "cobro") setCheckoutStartSplit(false)
  }, [scene])
  const [sendToKitchen, setSendToKitchen] = useState(true)
  /** Celular del cliente para el club (opcional, se pide al cobrar). */
  const [clubPhone, setClubPhone] = useState("")
  // Canje del Club (10/12/2026): diálogo para cargar una línea «CANJE» a $0.
  const [clubRewardOpen, setClubRewardOpen] = useState(false)
  // Canje sin compra (10/12/2026): bandeja «Canjes» y cuántos esperan en el local.
  const [clubRequestsOpen, setClubRequestsOpen] = useState(false)
  const [clubArrived, setClubArrived] = useState(0)
  useEffect(() => {
    if (!tenantId) return
    let alive = true
    const tick = () => {
      if (document.visibilityState !== "visible" || !navigator.onLine) return
      fetchClubRequests(tenantId).then((d) => alive && setClubArrived(d.arrived.length)).catch(() => {})
    }
    tick()
    const t = setInterval(tick, 20_000)
    return () => { alive = false; clearInterval(t) }
  }, [tenantId])
  const [lastSale, setLastSale] = useState<{ total: number; sentToKitchen: boolean; invoices?: FiscalDocumentSummary[]; parts?: CheckoutPart[]; cashReceivedCents?: number | null; tip?: CheckoutTip | null } | null>(null)
  // Factura electrónica (Fase 5): config del comercio y elección del cobro actual.
  const [fiscalConfig, setFiscalConfig] = useState<FiscalConfig>(OFF_CONFIG)
  const [invoiceChoice, setInvoiceChoice] = useState<InvoiceChoice>(() => defaultInvoiceChoice(OFF_CONFIG))

  // MercadoPago Point (Fase 6): posnet integrado de la sede. Los pagos ya
  // aprobados se recuerdan por parte: si el registro del cobro falla y el
  // cajero reintenta, NO se vuelve a cobrar en el posnet.
  const [pointEnabled, setPointEnabled] = useState(false)
  // QR presencial (03/12/2026): sin posnet, «MercadoPago» cobra con un QR en pantalla.
  const [qrEnabled, setQrEnabled] = useState(false)
  const pointPaidRef = useRef(new Map<string, string>())
  useEffect(() => {
    if (!tenantId) return
    let alive = true
    isPointEnabled(tenantId).then((enabled) => alive && setPointEnabled(enabled))
    isQrEnabled(tenantId).then((enabled) => alive && setQrEnabled(enabled))
    return () => {
      alive = false
    }
  }, [tenantId])

  useEffect(() => {
    if (!tenantId) return
    let alive = true
    getFiscalConfig(tenantId).then((config) => {
      if (!alive) return
      setFiscalConfig(config)
      setInvoiceChoice(defaultInvoiceChoice(config))
    })
    return () => {
      alive = false
    }
  }, [tenantId])
  const pendingOrderIdRef = useRef<string | null>(null)
  const [toast, setToast] = useState<{ message: string; type: string } | null>(null)

  // ── Pedidos App (maqueta aprobada 30/10): Recibir / En curso ────────
  // gateway = Recibir · kanban = En curso. El detalle va al panel derecho.
  const [entrantesSubView, setEntrantesSubView] = useState<EntrantesSubView>("gateway")
  const [gatewayFilter, setGatewayFilter] = useState<AppOrderFilter>("all")
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null)
  const [connected, setConnected] = useState(false)
  const [selectedKanbanOrderId, setSelectedKanbanOrderId] = useState<string | null>(null)
  // Piloto 06/11: el pedido recién aceptado se resalta unos segundos en
  // «En curso» (antes «desaparecía» de Recibir sin que se viera adónde).
  const [arrivedOrderId, setArrivedOrderId] = useState<string | null>(null)
  useEffect(() => {
    if (!arrivedOrderId) return
    const t = window.setTimeout(() => setArrivedOrderId(null), 4000)
    return () => window.clearTimeout(t)
  }, [arrivedOrderId])
  const [rejectingId, setRejectingId] = useState<string | null>(null)
  const [appOrderBusyId, setAppOrderBusyId] = useState<string | null>(null)

  const showToast = useCallback((message: string, type: string) => {
    setToast({ message, type })
    setTimeout(() => setToast(null), 5000)
  }, [])

  const { setContextPanel, setActionBar, setHeaderCenter, setPanelHidden } = useLayout()
  const popularIds = usePopularProducts(tenantId)
  // Configuración › Mostrador: con o sin las fotos del menú (la elige el admin).
  const { showProductImages } = useCounterConfig(tenantId)
  // Obs. 24/10: reservas del día (badge en «Reservaciones», mesa reservada en el salón).
  const { reservations, unseen: unseenReservations, byTable: reservationsByTable, refresh: refreshReservations, clearUnseen } = useReservations(tenantId, showReservations)
  const [reservationBusyId, setReservationBusyId] = useState<string | null>(null)
  const { tables, occupyTable, freeTable, reserveTable, occupyTableForLoading, occupyTableWithGuests, setTableGuests, bindTableOrder, markNeedsBill, moveTable, updateTableSetup } = useTables()
  // Fase C: quitar plato enviado (con motivo), cambiar / unir mesas.
  const [voidTarget, setVoidTarget] = useState<{ order: Order; item: OrderItem } | null>(null)
  const [voidBusy, setVoidBusy] = useState(false)
  // 19/11: anular la mesa entera y reimprimir comandas desde el POS.
  const [voidTableOpen, setVoidTableOpen] = useState(false)
  const [voidTableBusy, setVoidTableBusy] = useState(false)
  const [reprintTarget, setReprintTarget] = useState<{ title: string; rounds: Order[] } | null>(null)
  const [reprintBusy, setReprintBusy] = useState(false)
  /** Admin/encargado: autoriza solo; el resto, con el PIN de uno (sin cerrar sesión). */
  const canAuthorize = role === "admin" || role === "manager"
  const [joinTargetId, setJoinTargetId] = useState<string | null>(null)
  const [moveBusy, setMoveBusy] = useState(false)
  // Fase D: descuento a la cuenta de la mesa o a un plato.
  const [discountTarget, setDiscountTarget] = useState<{ scope: "table" } | { scope: "line"; order: Order; item: OrderItem } | null>(null)
  const [benefitOpen, setBenefitOpen] = useState(false)
  // Mostrador (03/12/2026): beneficio de la red. El QR del cliente dura 30 s,
  // así que la venta se crea en el server al escanear y el cobro sigue sobre
  // esa misma orden (mismo id: el alta del cobro es idempotente).
  const [mostradorBenefit, setMostradorBenefit] = useState<{ orderId: string; discountCents: number; kitchen: boolean; title: string; signature: string } | null>(null)
  const mostradorBenefitRef = useRef<typeof mostradorBenefit>(null)
  const [mostradorBenefitScan, setMostradorBenefitScan] = useState<{ orderId: string; kitchen: boolean } | null>(null)
  const [discountBusy, setDiscountBusy] = useState(false)
  // Fase E: descuento del Mostrador. Se elige ANTES de cobrar (la orden nace
  // al cobrar) y se aplica en el server justo después de crearla.
  const [mostradorDiscount, setMostradorDiscount] = useState<DiscountRequest | null>(null)
  const [mostradorDiscountOpen, setMostradorDiscountOpen] = useState(false)
  // Importe final (14/11/2026): sobre qué total se eligió. Si la venta cambia,
  // el importe final deja de tener sentido y se descarta (no se cobra de menos).
  const [mostradorDiscountBase, setMostradorDiscountBase] = useState<number | null>(null)
  // 20/11/2026: descuentos POR PLATO del Mostrador (índice del carrito →
  // descuento). Se aplican al cobrar, apenas se crea la orden, en un solo
  // envío (un solo PIN). Plato o general, no los dos (igual que en Salón).
  const [mostradorLineDiscounts, setMostradorLineDiscounts] = useState<Record<number, DiscountRequest>>({})
  const [mostradorLineSig, setMostradorLineSig] = useState<string | null>(null)
  const [lineDiscountIdx, setLineDiscountIdx] = useState<number | null>(null)
  // 29/11/2026: cobrar otro precio (pedido de app externa). Mostrador: importe
  // final de toda la venta o precio por unidad de un plato del carrito; se
  // aplican al cobrar, apenas se crea la orden. Mesa: sobre las rondas.
  const [mostradorPriceAdjust, setMostradorPriceAdjust] = useState<PriceAdjustRequest | null>(null)
  const [mostradorLineAdjusts, setMostradorLineAdjusts] = useState<Record<number, PriceAdjustRequest>>({})
  const [mostradorAdjustSig, setMostradorAdjustSig] = useState<string | null>(null)
  const [priceAdjustTarget, setPriceAdjustTarget] = useState<
    { scope: "mostrador" } | { scope: "cart-line"; idx: number } | { scope: "table" } | { scope: "line"; order: Order; item: OrderItem } | null
  >(null)
  // Política de descuentos del comercio (copia del equipo + server).
  const { policy: discountPolicy } = useDiscountPolicy(tenantId)
  // Fase B: abrir la mesa pide comensales; también se corrigen desde la mesa.
  const [guestsPrompt, setGuestsPrompt] = useState<{ tableId: string; mode: "open" | "edit" } | null>(null)
  const [guestsBusy, setGuestsBusy] = useState(false)
  const tableActivity = useTableActivity(tenantId)
  const now = useNow()
  const { products, combos, categories, menuDiscounts: snapshotDiscounts } = useMenu()
  // 21/11/2026: sin internet la ronda se guarda como la cobra el equipo (sin
  // promo): el carrito tampoco la muestra, así el total siempre cierra.
  const { online: promosOnline } = useOfflineStatus()
  const menuDiscounts = useMemo(() => (promosOnline ? snapshotDiscounts : []), [promosOnline, snapshotDiscounts])
  const [buildingCombo, setBuildingCombo] = useState<{ combo: Product; scene: string } | null>(null)
  const { processPayment } = usePayments()
  const { createOrder, confirmOrder } = useOrders()
  const { confirmAndSendToKitchen } = useKitchenCommands()

  // ── Socket connection status ──────────────────────────────────────
  useEffect(() => {
    if (!jwt) return
    const socket = connectSocket(jwt)
    setConnected(socket.connected)
    const onConnect = () => setConnected(true)
    const onDisconnect = () => setConnected(false)
    socket.on("connect", onConnect)
    socket.on("disconnect", onDisconnect)
    return () => {
      socket.off("connect", onConnect)
      socket.off("disconnect", onDisconnect)
    }
  }, [jwt])

  // ============================================================================
  // QUERIES
  // ============================================================================

  // ── Gateway: pedidos NO integrados (cola de entrada) ──────────────
  const gatewayOrdersLive = useLiveQuery(
    () => (tenantId
      ? db.orders
          .where("tenantId")
          .equals(tenantId)
          .and((o) => o.source === "external" && isAppOrder(o) && !o.integratedAt && o.status !== "cancelled" && o.status !== "delivered")
          .toArray()
      : []),
    [tenantId]
  )
  const gatewayOrders = useMemo(() => gatewayOrdersLive ?? [], [gatewayOrdersLive])

  // ── Kanban: pedidos integrados en operación ──────────────────────
  const kanbanOrders = useLiveQuery(
    () => (tenantId
      ? db.orders
          .where("tenantId")
          .equals(tenantId)
          .and((o) =>
            o.source === "external" &&
            isAppOrder(o) &&
            !!o.integratedAt &&
            o.status !== "delivered" &&
            o.status !== "cancelled" &&
            (o.status === "confirmed" || o.status === "preparing" || o.status === "ready" || o.status === "en_ruta" || o.status === "arrived")
          )
          .toArray()
      : []),
    [tenantId]
  ) ?? []

  // ── Pedidos del POS abiertos (source: "pos"). Los de Mostrador (sin
  //    mesa) que se mandaron a cocina se entregan desde «Para entregar». ──
  const posOrdersLive = useLiveQuery(
    () => (tenantId
      ? db.orders
          .where("tenantId")
          .equals(tenantId)
          .and((o) =>
            o.source === "pos" &&
            o.status !== "delivered" &&
            o.status !== "cancelled"
          )
          .toArray()
      : []),
    [tenantId]
  )
  const posOrders = useMemo(() => posOrdersLive ?? [], [posOrdersLive])
  const pickupOrders = useMemo(
    () => posOrders.filter((o) => !o.tableId && o.status !== "pending").sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt)),
    [posOrders]
  )

  // ── Delivery externo: pedidos de apps de delivery integradas ──────────
  const deliveryOrdersLive = useLiveQuery(
    () => (tenantId
      ? db.orders.where("tenantId").equals(tenantId)
          .and((o) => isExternalDeliveryOrder(o) && o.status !== "delivered" && o.status !== "cancelled")
          .toArray()
      : []),
    [tenantId]
  )
  const deliveryOrders = useMemo(() => deliveryOrdersLive ?? [], [deliveryOrdersLive])

  // ── Aviso de pedidos nuevos (sonido único: services/notification-sound) ──
  // Con refs y no con estado: el aviso es un efecto externo, no algo que se
  // renderice. Entrantes suena también con la cola inicial (son pedidos
  // esperando respuesta). Mis Pedidos NO suena por el lote inicial ni por
  // las órdenes que creó esta misma terminal (antes: toast + sonido por cada
  // venta propia y por todas las órdenes al abrir la vista).
  // Pedidos App: el aviso (sonido que insiste, aviso arriba) es global, en
  // App.tsx (hooks/useAppOrderAlert), para que suene en cualquier pantalla.

  const ownOrderIdsRef = useRef<Set<string>>(new Set())
  const seenPosRef = useRef<Set<string> | null>(null)
  useEffect(() => {
    if (posOrdersLive === undefined) return
    if (seenPosRef.current === null) {
      seenPosRef.current = new Set(posOrdersLive.map((o) => o.id))
      return
    }
    const seen = seenPosRef.current
    const fresh = posOrdersLive.filter((o) => !seen.has(o.id))
    if (fresh.length === 0) return
    fresh.forEach((o) => seen.add(o.id))
    const foreign = fresh.filter((o) => !ownOrderIdsRef.current.has(o.id))
    if (foreign.length === 0) return
    playOrderNotification()
    showToast(`Nuevo pedido POS: #${foreign[0].id.slice(0, 8)}`, "info")
  }, [posOrdersLive, showToast])

  // ============================================================================
  // GATEWAY HANDLERS
  // ============================================================================

  const handleConfirmTransfer = useCallback(async (orderId: string) => {
    if (!tenantId || !jwt) return
    setAppOrderBusyId(orderId)
    const ok = await confirmTransferPayment(orderId, tenantId, jwt)
    setAppOrderBusyId(null)
    if (ok) {
      updateExternalOrderStatus(orderId, tenantId, "confirmed").catch(() => {})
      setSelectedOrderId(orderId)
      showToast("Pago confirmado: ya podés aceptar el pedido", "success")
    } else {
      showToast("No se pudo confirmar el pago", "error")
    }
  }, [tenantId, jwt, showToast])

  // Rechazar: hoy solo en el POS (como antes del rediseño), con el motivo.
  const handleRejectOrder = useCallback(async (orderId: string, reason: string) => {
    const order = gatewayOrders.find((o) => o.id === orderId)
    if (tenantId) {
      await cancelExternalOrder(orderId, tenantId, `Rechazado: ${reason}`).catch(() => {})
    }
    setRejectingId(null)
    setSelectedOrderId(null)
    showToast(`Pedido ${order ? orderNumberLabel(order) : ""} rechazado · ${reason}`, "info")
  }, [tenantId, gatewayOrders, showToast])

  // Aceptar = tomar el pedido y pasarlo a En curso. NO manda nada a cocina:
  // la comanda la imprime el SaaS cuando el pedido queda confirmado.
  const handleAcceptOrder = useCallback(async (orderId: string) => {
    const order = gatewayOrders.find((o) => o.id === orderId)
    if (!order || !tenantId) return
    setAppOrderBusyId(orderId)
    try {
      await transformExternalOrder({
        orderId: order.id,
        tenantId,
        items: order.items,
        total: order.total,
        notes: order.notes ?? `Pedido online ${orderNumberLabel(order)}`,
      })
      if (jwt) notifyStatusToSyncLayer(order.id, "confirmed", jwt).catch(() => {})
      setSelectedOrderId(null)
      setRejectingId(null)
      // Se muestra adónde fue y qué sigue: pestaña En curso, pedido elegido
      // y resaltado, y el próximo paso en el aviso.
      setEntrantesSubView("kanban")
      setSelectedKanbanOrderId(order.id)
      setArrivedOrderId(order.id)
      showToast(`Pedido ${orderNumberLabel(order)} aceptado. Ahora está en «En curso»: tocá «Empezar» cuando cocina lo tome.`, "success")
    } catch (err) {
      showToast(err instanceof Error ? err.message : "No se pudo aceptar el pedido", "error")
    } finally {
      setAppOrderBusyId(null)
    }
  }, [gatewayOrders, tenantId, jwt, showToast])

  // ============================================================================
  // KANBAN HANDLERS (existing)
  // ============================================================================

  // Ciclo de vida de pedidos EXTERNOS: el id del POS es el `_id` del SyncLayer,
  // por eso van por advanceExternalOrder() (Sync → SaaS con externalOrderId)
  // y nunca por PATCH /api/[tenant]/pos/orders/:id, que responde 404.
  const handlePrepareExternal = useCallback(async (orderId: string) => {
    if (!tenantId) return
    try {
      await advanceExternalOrder(orderId, tenantId, "preparing", state.jwt?.accessToken)
      showToast("Pedido en preparación. Cuando esté, tocá «Marcar listo».", "success")
    } catch {
      showToast("Error al iniciar preparación", "error")
    }
  }, [tenantId, state.jwt?.accessToken])

  const handleMarkReadyExternal = useCallback(async (orderId: string) => {
    if (!tenantId) return
    try {
      await advanceExternalOrder(orderId, tenantId, "ready", state.jwt?.accessToken)
      showToast("Pedido listo. Entregalo o despachalo y marcá el paso siguiente.", "success")
    } catch {
      showToast("Error al marcar listo", "error")
    }
  }, [tenantId, state.jwt?.accessToken])

  const handleDeliverExternal = useCallback(async (orderId: string) => {
    if (!tenantId) return
    try {
      await advanceExternalOrder(orderId, tenantId, "delivered", state.jwt?.accessToken)
      showToast("Pedido entregado: sale de «En curso».", "success")
    } catch {
      showToast("Error al entregar", "error")
    }
  }, [tenantId, state.jwt?.accessToken])

  const handleSetEnRutaExternal = useCallback(async (orderId: string) => {
    if (!tenantId) return
    try {
      await advanceExternalOrder(orderId, tenantId, "en_ruta", state.jwt?.accessToken)
      showToast("El delivery salió. Tocá «Llegó» cuando lo entregue.", "success")
    } catch {
      showToast("Error al marcar en ruta", "error")
    }
  }, [tenantId, state.jwt?.accessToken])

  const handleSetArrivedExternal = useCallback(async (orderId: string) => {
    if (!tenantId) return
    try {
      await advanceExternalOrder(orderId, tenantId, "arrived", state.jwt?.accessToken)
      showToast("El delivery llegó. Tocá «Entregado» para cerrarlo.", "success")
    } catch {
      showToast("Error al marcar llegó", "error")
    }
  }, [tenantId, state.jwt?.accessToken])

  // Pedidos App › En curso: el paso que corresponde (ver nextStep).
  const handleAdvanceAppOrder = useCallback(async (order: Order) => {
    const step = nextStep(order)
    if (!step) return
    setAppOrderBusyId(order.id)
    try {
      if (step.status === "preparing") await handlePrepareExternal(order.id)
      else if (step.status === "ready") await handleMarkReadyExternal(order.id)
      else if (step.status === "en_ruta") await handleSetEnRutaExternal(order.id)
      else if (step.status === "arrived") await handleSetArrivedExternal(order.id)
      else await handleDeliverExternal(order.id)
      // La tarjeta cambia de columna: se resalta para que se vea adónde fue.
      setArrivedOrderId(order.id)
    } finally {
      setAppOrderBusyId(null)
    }
  }, [handlePrepareExternal, handleMarkReadyExternal, handleSetEnRutaExternal, handleSetArrivedExternal, handleDeliverExternal])

  // ============================================================================
  // Mostrador → «Para entregar»: un solo paso. La caja entrega lo que se
  // cobró y salió de cocina; no marca estados de cocina (obs. 24/10).
  // ============================================================================

  const handleHandOver = useCallback(async (orderId: string) => {
    if (!tenantId) return
    try {
      await settleToDelivered(tenantId, orderId, state.jwt?.accessToken)
      showToast("Pedido entregado", "success")
    } catch (err) {
      showToast(describePosError(err, "No se pudo marcar como entregado"), "error")
    }
  }, [tenantId, state.jwt?.accessToken, showToast])

  // ============================================================================
  // CART + TABLE HANDLERS (existing)
  // ============================================================================

  const selectedTable = useMemo(
    () => tables.find((t) => t.id === selectedTableId),
    [tables, selectedTableId]
  )

  const cartTotal = useMemo(
    () => cart.reduce((sum, item) => sum + item.total, 0),
    [cart]
  )

  // 21/11/2026: promos «Descuento %» de la carta. El plato va a precio de
  // lista y el server le pone a la línea el descuento «Promoción del local»
  // al crear la ronda; acá se calcula lo mismo para cobrar el total correcto.
  // Un descuento manual en el Mostrador reemplaza la promo de esa línea (o de
  // toda la venta), como en el server: una línea tiene un solo descuento.
  const cartPromos = useMemo(
    () => cartPromoDiscounts(cart, products, menuDiscounts, selectedTableId ? "dine-in" : "takeaway",
      (idx) => view === "mostrador" && (Boolean(mostradorDiscount) || Boolean(mostradorLineDiscounts[idx]) || Boolean(mostradorPriceAdjust) || Boolean(mostradorLineAdjusts[idx]))),
    [cart, products, menuDiscounts, selectedTableId, view, mostradorDiscount, mostradorLineDiscounts, mostradorPriceAdjust, mostradorLineAdjusts]
  )
  const cartPromoCents = useMemo(() => cartPromos.reduce((s, p) => s + (p?.cents ?? 0), 0), [cartPromos])
  /** Lo que suma el carrito con las promos de la carta. */
  const cartNetTotal = cartTotal - cartPromoCents
  const promoOf = useCallback((idx: number) => cartPromos[idx] ?? null, [cartPromos])

  // Órdenes POS abiertas de la mesa elegida (rondas que ya se mandaron a
  // cocina — desde el Salón del cajero o desde la terminal del mozo). Antes
  // el Counter abría la mesa con el carrito vacío y no había forma de
  // cobrarlas.
  const tableOrdersLive = useLiveQuery(
    () => (tenantId && selectedTableId
      ? db.orders
          .where("tenantId")
          .equals(tenantId)
          .and((o) =>
            o.source === "pos" &&
            o.tableId === selectedTableId &&
            o.status !== "delivered" &&
            o.status !== "cancelled"
          )
          .toArray()
      : []),
    [tenantId, selectedTableId]
  )
  const tableOrders = useMemo(() => tableOrdersLive ?? [], [tableOrdersLive])

  const unpaidTableOrders = useMemo(
    () => tableOrders.filter((o) => !o.payments?.length),
    [tableOrders]
  )

  /** Lo que se cobra: rondas sin cobrar de la mesa + el carrito actual. */
  /** Rondas ya enviadas a cocina y sin cobrar. */
  const sentTotal = useMemo(() => unpaidTableOrders.reduce((sum, o) => sum + o.total, 0), [unpaidTableOrders])
  /**
   * Beneficio de la red (etapa 6): se aplica sobre UNA ronda sin cobrar ni
   * descontar (la de mayor importe). Sin ronda elegible no se ofrece.
   */
  const benefitOrder = useMemo(() => {
    const eligible = unpaidTableOrders.filter((o) => o.total > 0 && !o.items.some((i) => i.discount))
    if (eligible.length === 0 || unpaidTableOrders.some((o) => o.items.some((i) => i.discount))) return null
    return eligible.reduce((best, o) => (o.total > best.total ? o : best), eligible[0])
  }, [unpaidTableOrders])
  const chargeTotal = useMemo(
    () => cartNetTotal + sentTotal,
    [cartNetTotal, sentTotal]
  )
  // Canje del Club (10/12/2026): una venta o mesa solo con canjes va a $0 y
  // igual se cierra (sale la comanda y queda en la caja).
  const hasRewardToSettle = useMemo(
    () => cart.some((i) => i.reward) || unpaidTableOrders.some((o) => o.items.some((i) => i.itemType === "reward")),
    [cart, unpaidTableOrders]
  )

  // Fuera de los bloques por vista (ahí TS ya acotó `view`).
  const isMostradorView = view === "mostrador"

  const lineDiscountCentsOf = useCallback(
    (idx: number) => {
      const d = mostradorLineDiscounts[idx]
      const line = cart[idx]
      return d && line ? expectedDiscountCents([line.total], d) : 0
    },
    [mostradorLineDiscounts, cart]
  )
  const mostradorLineDiscountCents = useMemo(
    () => (view === "mostrador" ? Object.keys(mostradorLineDiscounts).reduce((sum, k) => sum + lineDiscountCentsOf(Number(k)), 0) : 0),
    [view, mostradorLineDiscounts, lineDiscountCentsOf]
  )
  const mostradorDiscountCents = useMemo(
    () =>
      view === "mostrador" && cart.length > 0
        ? mostradorDiscount
          ? expectedDiscountCents(cart.map((i) => i.total), mostradorDiscount)
          : mostradorLineDiscountCents
        : 0,
    [view, mostradorDiscount, cart, mostradorLineDiscountCents]
  )
  const cartSignature = useMemo(() => cart.map((i) => `${i.productId}:${i.quantity}:${i.total}`).join("|"), [cart])

  /** Lo que suma el precio cambiado de un plato del carrito (sobre su total de carta). */
  const lineAdjustCentsOf = useCallback(
    (idx: number) => {
      const a = mostradorLineAdjusts[idx]
      const line = cart[idx]
      return a && line ? Math.max(0, a.valueCents * line.quantity - line.total) : 0
    },
    [mostradorLineAdjusts, cart]
  )
  /** Mostrador: lo que el precio cambiado suma al total a cobrar (como el server). */
  const mostradorAdjustCents = useMemo(() => {
    if (view !== "mostrador" || cart.length === 0) return 0
    if (mostradorPriceAdjust) return Math.max(0, mostradorPriceAdjust.valueCents - cartTotal)
    return Object.keys(mostradorLineAdjusts).reduce((sum, k) => sum + lineAdjustCentsOf(Number(k)), 0)
  }, [view, cart.length, mostradorPriceAdjust, mostradorLineAdjusts, lineAdjustCentsOf, cartTotal])

  // Si la venta cambia, el precio cambiado se descarta (los índices o el total ya no son los mismos).
  useEffect(() => {
    if (mostradorAdjustSig === null || mostradorAdjustSig === cartSignature) return
    setMostradorLineAdjusts({})
    setMostradorPriceAdjust(null)
    setMostradorAdjustSig(null)
    showToast("Cambió la venta: volvé a cargar el precio de la app", "info")
  }, [cartSignature, mostradorAdjustSig, showToast])

  // Si el carrito cambia (se agrega, quita o edita un plato), los descuentos
  // por plato se descartan: el índice ya no apunta al mismo plato.
  useEffect(() => {
    if (mostradorLineSig === null || mostradorLineSig === cartSignature) return
    setMostradorLineDiscounts({})
    setMostradorLineSig(null)
    showToast("Cambió la venta: volvé a cargar los descuentos por plato", "info")
  }, [cartSignature, mostradorLineSig, showToast])

  // Importe final del Mostrador elegido sobre otro total: se descarta y se avisa.
  useEffect(() => {
    if (mostradorDiscount?.finalCents === undefined || mostradorDiscountBase === null) return
    if (cartTotal === mostradorDiscountBase) return
    setMostradorDiscount(null)
    setMostradorDiscountBase(null)
    showToast("Cambió la venta: volvé a cargar el importe final", "info")
  }, [cartTotal, mostradorDiscount, mostradorDiscountBase, showToast])

  // Fase D: platos de lo que se cobra (rondas sin cobrar + carrito), netos
  // de descuento, para «Dividir por platos». Si por algún motivo no suman el
  // total exacto, no se ofrece (nunca dividir sobre una cuenta que no cierra).
  const splitLines = useMemo(() => {
    const lines = [
      ...unpaidTableOrders.flatMap((o) =>
        o.items.map((i, idx) => ({ key: i.lineId ?? `${o.id}-${idx}`, name: i.name, quantity: i.quantity, total: i.total }))
      ),
      ...cart.map((i, idx) => ({ key: `cart-${idx}`, name: i.name, quantity: i.quantity, total: i.total - (cartPromos[idx]?.cents ?? 0) })),
    ]
    return lines.reduce((s, l) => s + l.total, 0) === chargeTotal ? lines : undefined
  }, [unpaidTableOrders, cart, chargeTotal, cartPromos])

  // Si el carrito cambia, la orden del próximo intento es otra.
  useEffect(() => {
    pendingOrderIdRef.current = null
  }, [cart])

  // Beneficio de la red ya aplicado y la venta cambió (otro plato, otra
  // cantidad): se cancela esa orden (el server le devuelve el beneficio al
  // cliente) y se pide escanear de nuevo.
  useEffect(() => {
    const applied = mostradorBenefitRef.current
    if (!applied || !tenantId || applied.signature === cartSignature) return
    mostradorBenefitRef.current = null
    setMostradorBenefit(null)
    void cancelOrder(tenantId, applied.orderId).catch(() => {})
    showToast("Cambió la venta: el beneficio volvió al cliente, escanealo de nuevo al cobrar", "info")
  }, [cartSignature, tenantId, showToast])

  // ── Mesa ocupada al cargar (sin cobro) ─────────────────────────────────
  // El Salón muestra la mesa ocupada en cuanto el cajero empieza a cargar,
  // aunque nunca cobre: ocupación "draft" = server-first, occupied SIN orden
  // (services/table.ts). Las mutaciones de mesa se encolan en serie porque
  // occupy y free pueden cruzarse (se carga y se vacía el carrito en el
  // mismo tick) y en paralelo el 409 de concurrencia optimista del server
  // haría fallar la que llegara segundo.
  const tableOpChainRef = useRef<Promise<void>>(Promise.resolve())

  const queueTableOp = useCallback((op: () => Promise<void>) => {
    tableOpChainRef.current = tableOpChainRef.current
      .catch(() => {})
      .then(op)
      .catch((err) => console.warn("[Counter] table operation failed:", err))
  }, [])

  /** Draft = occupied sin currentOrderId (nadie cobró todavía). */
  const isDraftOccupied = useCallback(
    (tableId: string | null): boolean => {
      if (!tableId) return false
      const t = tables.find((x) => x.id === tableId)
      // Con comensales la mesa se ABRIÓ a propósito (la gente está sentada
      // mirando la carta): no es un draft y no se suelta sola.
      return Boolean(t && t.status === "occupied" && !t.currentOrderId && !t.guests)
    },
    [tables]
  )

  const maybeOccupyForLoading = useCallback(
    (tableId: string | null) => {
      if (!tenantId || !tableId) return
      const t = tables.find((x) => x.id === tableId)
      if (!t || t.status !== "free") return
      queueTableOp(() => occupyTableForLoading(tableId, "counter"))
    },
    [tenantId, tables, queueTableOp, occupyTableForLoading]
  )

  const maybeFreeDraft = useCallback(
    (tableId: string | null) => {
      if (!tenantId || !tableId || !isDraftOccupied(tableId)) return
      queueTableOp(() => freeTable(tableId))
    },
    [tenantId, isDraftOccupied, queueTableOp, freeTable]
  )

  const handleViewChange = useCallback((viewId: string) => {
    // El carrito muere acá: si la mesa quedó ocupada en draft, suéltala.
    maybeFreeDraft(selectedTableId)
    setView(viewId as CounterView)
    setCart([])
    setCustomer(null)
    setSelectedTableId(null)
    setSelectedCategory(null)
    setEntrantesSubView("gateway")
    setSelectedOrderId(null)
    setRejectingId(null)
    setSelectedKanbanOrderId(null)
    const defaults: Record<string, Scene> = {
      salon: "salon",
      mostrador: "mostrador_rapido",
      entrantes: "entrantes",
      delivery: "delivery",
      reservaciones: "reservaciones",
    }
    setScene(defaults[viewId] ?? "salon")
  }, [selectedTableId, maybeFreeDraft])

  // Fase A (2026-10): las vistas del Counter viven en el header (una sola
  // franja arriba), no en un renglón propio que le roba alto al workspace.
  const counterViews = useMemo(
    () => COUNTER_VIEWS.filter((v) => visibleViews.includes(v.id)).map((v) =>
      v.id === "reservaciones" ? { ...v, badge: unseenReservations }
      : v.id === "mostrador" ? { ...v, badge: pickupOrders.length }
      : v.id === "delivery" ? { ...v, badge: deliveryOrders.length }
      // Obs. UX 30/10: Pedidos App también cuenta (y parpadea) lo que espera.
      : v.id === "entrantes" ? { ...v, badge: gatewayOrders.length, alert: gatewayOrders.length > 0 }
      : v
    ),
    [visibleViews, unseenReservations, pickupOrders.length, deliveryOrders.length, gatewayOrders.length]
  )

  // El aviso global «Ver pedido» trae a Pedidos App desde cualquier pantalla.
  useEffect(() => {
    const open = () => handleViewChange("entrantes")
    window.addEventListener(OPEN_APP_ORDERS_EVENT, open)
    return () => window.removeEventListener(OPEN_APP_ORDERS_EVENT, open)
  }, [handleViewChange])
  // ── Esc = volver (obs. UX 25/10): lo mismo que el «Volver» visible ────────
  const escapeBack = (() => {
    switch (scene) {
      case "mesa":
        return selectedTable ? () => { setSelectedTableId(null); setScene("salon") } : null
      case "mover":
        return moveBusy ? null : () => setScene("mesa")
      case "productos":
        return view === "salon" ? () => setScene(cart.length > 0 ? "salon" : "mesa") : null
      case "revision":
        return () => setScene(view === "mostrador" ? "mostrador_rapido" : "productos")
      case "cobro":
        return paying ? null : () => setScene(cart.length > 0 ? "revision" : view === "mostrador" ? "mostrador_rapido" : "productos")
      case "mostrador_entregas":
        return () => setScene("mostrador_rapido")
      case "setup":
        return () => setScene("salon")
      case "entrantes":
        if (entrantesSubView === "kanban") return selectedKanbanOrderId ? () => setSelectedKanbanOrderId(null) : null
        if (rejectingId) return () => setRejectingId(null)
        return selectedOrderId ? () => setSelectedOrderId(null) : null
      default:
        return null
    }
  })()
  useEscapeBack(escapeBack)

  // 29/11/2026: en Cobro y Revisión todo vive en el workspace (total, platos,
  // acciones). El Context Panel solo repetía el total y le quitaba 280–360 px
  // al cobro: en una tablet de 1024 los medios de pago quedaban cortados.
  const panelHiddenScene = scene === "cobro" || scene === "revision"
  useEffect(() => {
    setPanelHidden(panelHiddenScene)
  }, [panelHiddenScene, setPanelHidden])
  useEffect(() => () => setPanelHidden(false), [setPanelHidden])
  const cobroBack = useMemo(
    () => ({
      label: cart.length > 0 ? "Volver al pedido" : view === "mostrador" ? "Volver a la venta" : "Volver a la mesa",
      onClick: () => setScene(cart.length > 0 ? "revision" : view === "mostrador" ? "mostrador_rapido" : "mesa"),
    }),
    [cart.length, view]
  )

  // Obs. UX 25/10: el header superior lleva solo las vistas (opciones del
  // sistema); sectores, estados y configurar van en el encabezado del
  // workspace del salón (SalonHeaderBar, arriba del mapa).
  const salonView = useSalonView(tables)
  useEffect(() => {
    setHeaderCenter(<WorkspaceViewBar views={counterViews} activeView={view} onChange={handleViewChange} />)
  }, [setHeaderCenter, view, handleViewChange, counterViews])

  // Abrir Reservaciones marca vistas las nuevas (también para el panel del SaaS).
  useEffect(() => {
    if (view !== "reservaciones" || !tenantId) return
    markReservationsSeen(tenantId).then(clearUnseen).catch(() => {})
    void refreshReservations()
  }, [view, tenantId, clearUnseen, refreshReservations])
  useEffect(() => () => setHeaderCenter(null), [setHeaderCenter])

  const handleSelectTable = useCallback((tableId: string) => {
    if (selectedTableId && selectedTableId !== tableId) {
      // Cambiar de mesa (el carrito viaja a la nueva): el draft anterior
      // queda suelto o se clava ocupada para siempre.
      maybeFreeDraft(selectedTableId)
    } else if (tableId === selectedTableId && cart.length === 0) {
      // Reentrar con el carrito vacío sanea un draft huérfano.
      maybeFreeDraft(tableId)
    }
    if (cart.length > 0) {
      // El carrito ya tiene items: el trigger del primer item no vuelve a
      // correr, así que la mesa nueva se ocupa acá.
      maybeOccupyForLoading(tableId)
    } else if (tables.find((t) => t.id === tableId)?.status === "free") {
      // Fase B: una mesa libre se ABRE con sus comensales (un toque).
      setGuestsPrompt({ tableId, mode: "open" })
      return
    }
    setSelectedTableId(tableId)
    // Escena "Mesa seleccionada" (Scene Architecture §13): primero se ve la
    // mesa y su cuenta; agregar productos es una decisión. Si el carrito ya
    // viaja de otra mesa, se sigue cargando.
    setScene(cart.length > 0 ? "productos" : "mesa")
  }, [selectedTableId, cart.length, tables, maybeFreeDraft, maybeOccupyForLoading])

  const handleGuestsConfirm = useCallback(async (guests: number) => {
    if (!guestsPrompt || guestsBusy) return
    const { tableId, mode } = guestsPrompt
    setGuestsBusy(true)
    try {
      await tableOpChainRef.current.catch(() => {})
      if (mode === "open") {
        await occupyTableWithGuests(tableId, "counter", guests)
        setSelectedTableId(tableId)
        setScene("productos")
      } else {
        await setTableGuests(tableId, guests)
      }
      setGuestsPrompt(null)
    } catch (err) {
      showToast(describePosError(err, mode === "open" ? "No se pudo abrir la mesa" : "No se pudieron guardar los comensales"), "error")
    } finally {
      setGuestsBusy(false)
    }
  }, [guestsPrompt, guestsBusy, occupyTableWithGuests, setTableGuests, showToast])

  // ── Fase C: quitar un plato ya enviado (con motivo; PIN si es cajero) ────
  const handleVoidConfirm = useCallback(async (removeQuantity: number, reason: ItemVoidReason) => {
    if (!voidTarget || !tenantId || voidBusy || !voidTarget.item.lineId) return
    const { order, item } = voidTarget
    const lineId = item.lineId as string
    setVoidBusy(true)
    try {
      await voidSentItem(tenantId, order.id, { productId: item.productId, lineId }, item.quantity - removeQuantity, reason)
      setVoidTarget(null)
      showToast(`${removeQuantity}× ${item.name} quitado`, "success")
    } catch (err) {
      if (err instanceof PosApiError && err.code === "approval_cancelled") return
      showToast(describePosError(err, "No se pudo quitar el producto"), "error")
    } finally {
      setVoidBusy(false)
    }
  }, [voidTarget, tenantId, voidBusy, showToast])

  const handlePrintPrecuenta = useCallback(async (prefix = "Precuenta") => {
    if (!tenantId || !selectedTableId) return
    try {
      const { printerName } = await printPrecuenta(tenantId, selectedTableId)
      showToast(`${prefix} — precuenta enviada a ${printerName}`, "success")
    } catch (err) {
      showToast(`${prefix}. No se imprimió la precuenta: ${describePosError(err, "error de impresión")}`, "error")
    }
  }, [tenantId, selectedTableId, showToast])

  // ── 19/11: anular la mesa entera (sin cobrar) o liberar una mesa vacía ──
  const handleVoidTable = useCallback(async (input: { reason?: TableVoidReason; note?: string; wasted?: boolean }) => {
    if (!tenantId || !selectedTableId || voidTableBusy) return
    const number = tables.find((t) => t.id === selectedTableId)?.number
    setVoidTableBusy(true)
    try {
      const res = await voidTable(tenantId, selectedTableId, input)
      setVoidTableOpen(false)
      setCart([])
      setSelectedTableId(null)
      setScene("salon")
      showToast(
        res.rounds === 0 || !input.reason
          ? `Mesa ${number ?? ""} liberada`
          : `Mesa ${number ?? ""} anulada (${formatCurrency(res.amount)})${res.wasted ? " · a merma" : ""}${res.printed ? " · aviso a cocina" : ""}`,
        "success"
      )
    } catch (err) {
      if (err instanceof PosApiError && err.code === "approval_cancelled") return
      showToast(describePosError(err, "No se pudo anular la mesa"), "error")
    } finally {
      setVoidTableBusy(false)
    }
  }, [tenantId, selectedTableId, voidTableBusy, tables, showToast])

  // ── 19/11: reimprimir comandas (cocina/barra), distinto de precuenta/factura ──
  const handleReprintComanda = useCallback(async (orderIds: string[], station: ComandaStation) => {
    if (!tenantId || reprintBusy) return
    setReprintBusy(true)
    const printers = new Set<string>()
    let done = 0
    try {
      for (const id of orderIds) {
        const res = await reprintComanda(tenantId, id, station === "all" ? undefined : station)
        res.printers.forEach((p) => printers.add(p))
        done++
      }
      setReprintTarget(null)
      showToast(`Comanda reimpresa${done > 1 ? ` (${done})` : ""} → ${[...printers].join(", ")}`, "success")
    } catch (err) {
      if (err instanceof PosApiError && err.code === "approval_cancelled") return
      const prefix = done > 0 ? `Se reimprimieron ${done} de ${orderIds.length}. ` : ""
      showToast(prefix + describePosError(err, "No se pudo reimprimir la comanda"), "error")
    } finally {
      setReprintBusy(false)
    }
  }, [tenantId, reprintBusy, showToast])

  // ── Obs. 24/10: operar reservas (asignar mesa, sentar, no vino, soltar) ──
  const handleReservationAction = useCallback(async (r: PosReservation, action: ReservationAction, tablePosId?: string) => {
    if (!tenantId || reservationBusyId) return
    setReservationBusyId(r.id)
    try {
      const updated = await actOnReservation(tenantId, r.id, action, tablePosId)
      await refreshReservations()
      const labels: Record<ReservationAction, string> = {
        assign: "Mesa reservada",
        unassign: "Mesa liberada",
        seat: `${r.name} sentado/a`,
        no_show: "Marcada como no vino",
      }
      showToast(labels[action], "success")
      if (action === "seat" && updated.tablePosId) {
        // Directo a la mesa para empezar a tomar el pedido.
        setView("salon")
        setSelectedTableId(updated.tablePosId)
        setScene("mesa")
      }
    } catch (err) {
      showToast(describePosError(err, "No se pudo actualizar la reserva"), "error")
    } finally {
      setReservationBusyId(null)
    }
  }, [tenantId, reservationBusyId, refreshReservations, showToast])

  // ── Fase J: pausar / reanudar artículos (faltantes) desde el selector ─────
  const handleToggleAvailability = useCallback(async (product: Product) => {
    if (!tenantId) return
    try {
      await setItemAvailability(tenantId, product.id, !product.isAvailable)
      showToast(product.isAvailable ? `«${product.name}» marcado como faltante` : `«${product.name}» disponible otra vez`, "success")
    } catch (err) {
      showToast(describePosError(err, "No se pudo cambiar la disponibilidad"), "error")
    }
  }, [tenantId, showToast])

  // ── 19/11: «Disponibles hoy» — sabores agotados ───────────────────────────
  const handleToggleOptionSoldOut = useCallback(async (optionId: string, soldOut: boolean) => {
    if (!tenantId) return
    try {
      await setOptionSoldOut(tenantId, optionId, soldOut)
    } catch (err) {
      showToast(describePosError(err, "No se pudo cambiar la disponibilidad"), "error")
      throw err
    }
  }, [tenantId, showToast])

  // ── Fase C: pedir la cuenta / reabrir la mesa ─────────────────────────────
  const handleBillRequest = useCallback(async (needsBill: boolean) => {
    if (!selectedTableId) return
    try {
      // Reabrir pide el PIN de un encargado (lo resuelve pos-api con el diálogo).
      await markNeedsBill(selectedTableId, needsBill)
    } catch (err) {
      if (err instanceof PosApiError && err.code === "approval_cancelled") return
      showToast(describePosError(err, "No se pudo actualizar la mesa"), "error")
      return
    }
    if (!needsBill) {
      showToast("Mesa reabierta", "success")
      return
    }
    // Fase E: la precuenta sale por la impresora de caja. Si no se puede
    // imprimir, la cuenta igual queda pedida (se avisa, no se revierte).
    await handlePrintPrecuenta("Cuenta pedida")
  }, [selectedTableId, markNeedsBill, showToast, handlePrintPrecuenta])

  // ── Fase C: cambiar de mesa (destino libre) o unir (destino ocupado) ─────
  const doMoveTable = useCallback(async (toId: string, join: boolean) => {
    if (!selectedTableId || moveBusy) return
    const from = tables.find((t) => t.id === selectedTableId)
    const to = tables.find((t) => t.id === toId)
    setMoveBusy(true)
    try {
      await moveTable(selectedTableId, toId, join)
      setJoinTargetId(null)
      setSelectedTableId(toId)
      setScene("mesa")
      showToast(join ? `Mesas ${from?.number} y ${to?.number} unidas` : `Mesa ${from?.number} pasó a la ${to?.number}`, "success")
    } catch (err) {
      showToast(describePosError(err, "No se pudo mover la mesa"), "error")
    } finally {
      setMoveBusy(false)
    }
  }, [selectedTableId, moveBusy, tables, moveTable, showToast])

  // ── Fase D: descuentos (cajero: el server pide PIN de encargado) ─────────
  const runDiscount = useCallback(async (op: () => Promise<unknown>, okMessage: string) => {
    if (discountBusy) return
    setDiscountBusy(true)
    try {
      await op()
      setDiscountTarget(null)
      showToast(okMessage, "success")
    } catch (err) {
      if (err instanceof PosApiError && err.code === "approval_cancelled") return
      showToast(describePosError(err, "No se pudo aplicar el descuento"), "error")
    } finally {
      setDiscountBusy(false)
    }
  }, [discountBusy, showToast])

  const handleDiscountConfirm = useCallback((discount: DiscountRequest) => {
    if (!tenantId || !discountTarget) return
    if (discountTarget.scope === "table") {
      if (!selectedTableId) return
      void runDiscount(() => discountTable(tenantId, selectedTableId, discount), "Descuento aplicado a la cuenta")
    } else if (discountTarget.item.lineId) {
      const { order, item } = discountTarget
      void runDiscount(() => discountOrderLine(tenantId, order.id, item.lineId as string, discount), `Descuento aplicado a ${item.name}`)
    }
  }, [tenantId, discountTarget, selectedTableId, runDiscount])

  const handleDiscountRemove = useCallback(() => {
    if (!tenantId || !discountTarget) return
    if (discountTarget.scope === "table") {
      if (!selectedTableId) return
      void runDiscount(() => removeTableDiscounts(tenantId, selectedTableId), "Descuentos quitados")
    } else if (discountTarget.item.lineId) {
      const { order, item } = discountTarget
      void runDiscount(() => removeOrderLineDiscount(tenantId, order.id, item.lineId as string), "Descuento quitado")
    }
  }, [tenantId, discountTarget, selectedTableId, runDiscount])

  // ── 29/11/2026: cobrar otro precio en la mesa (el server pide PIN al cajero) ──
  const handlePriceAdjustConfirm = useCallback((req: PriceAdjustRequest) => {
    if (!tenantId || !priceAdjustTarget) return
    if (priceAdjustTarget.scope === "table") {
      if (!selectedTableId) return
      void runDiscount(async () => { await adjustTablePrice(tenantId, selectedTableId, req); setPriceAdjustTarget(null) }, "Precio de la cuenta actualizado")
    } else if (priceAdjustTarget.scope === "line" && priceAdjustTarget.item.lineId) {
      const { order, item } = priceAdjustTarget
      void runDiscount(async () => { await adjustOrderPrice(tenantId, order.id, req, item.lineId); setPriceAdjustTarget(null) }, `Precio de ${item.name} actualizado`)
    }
  }, [tenantId, priceAdjustTarget, selectedTableId, runDiscount])

  const handlePriceAdjustRemove = useCallback(() => {
    if (!tenantId || !priceAdjustTarget) return
    if (priceAdjustTarget.scope === "table") {
      if (!selectedTableId) return
      void runDiscount(async () => { await removeTablePriceAdjust(tenantId, selectedTableId); setPriceAdjustTarget(null) }, "Volvió al precio de carta")
    } else if (priceAdjustTarget.scope === "line" && priceAdjustTarget.item.lineId) {
      const { order, item } = priceAdjustTarget
      void runDiscount(async () => { await removeOrderPriceAdjust(tenantId, order.id, item.lineId); setPriceAdjustTarget(null) }, "Volvió al precio de carta")
    }
  }, [tenantId, priceAdjustTarget, selectedTableId, runDiscount])

  const handleMoveTarget = useCallback((tableId: string) => {
    if (tableId === selectedTableId) return
    const target = tables.find((t) => t.id === tableId)
    if (!target) return
    if (target.status === "free") void doMoveTable(tableId, false)
    else if (target.status === "occupied") setJoinTargetId(tableId)
    else showToast(`La mesa ${target.number} no está disponible`, "error")
  }, [selectedTableId, tables, doMoveTable, showToast])

  /** Reservar / liberar desde la escena de mesa. El server valida la transición. */
  const handleTableTransition = useCallback(async (kind: "reserve" | "free") => {
    if (!selectedTableId) return
    try {
      if (kind === "reserve") await reserveTable(selectedTableId)
      else await freeTable(selectedTableId)
      showToast(kind === "reserve" ? "Mesa reservada" : "Mesa liberada", "success")
    } catch (err) {
      showToast(describePosError(err, "No se pudo cambiar el estado de la mesa"), "error")
    }
  }, [selectedTableId, reserveTable, freeTable, showToast])

  const cartLengthRef = useRef(cart.length)
  cartLengthRef.current = cart.length
  // Props estables del selector de productos (memo): ver ProductSelector.
  const promoPercentOf = useCallback(
    (product: Product) => productPromoPercent(product, menuDiscounts, selectedTableId ? "dine-in" : "takeaway"),
    [menuDiscounts, selectedTableId]
  )
  const handleSelectCombo = useCallback((combo: Product) => setBuildingCombo({ combo, scene }), [scene])
  const handleAddProduct = useCallback((product: Product, preset?: ProductConfigDraft) => {
    const hasModifiers = product.modifiers && product.modifiers.length > 0
    if (hasModifiers) {
      // preset: variante de un código de barras ya marcada (multi-rubro).
      setConfiguring({ product, index: null, scene, ...(preset ? { initial: preset } : {}) })
      return
    }
    // Ref y no `cart.length` en las dependencias: así la función no cambia en
    // cada plato y la carta (memo) no se redibuja entera (rendimiento 29/11).
    const isFirstItem = cartLengthRef.current === 0
    setCart((prev) => {
      // Suma a la línea igual SIN opciones ni nota (una con nota es otro plato).
      // Mismo tiempo (piloto 06/11): una milanesa de entrada y otra de
      // principal son dos líneas.
      const existing = prev.find((i) => i.productId === product.id && !i.modifiers?.length && !i.notes && (i.course ?? undefined) === activeCourse)
      if (existing) {
        return prev.map((i) =>
          i === existing
            ? { ...i, quantity: i.quantity + 1, total: calculateItemTotal({ ...i, quantity: i.quantity + 1 }) }
            : i
        )
      }
      const item: CartItem = {
        productId: product.id,
        name: product.name,
        quantity: 1,
        unitPrice: product.price,
        total: product.price,
        product,
        ...(activeCourse ? { course: activeCourse } : {}),
      }
      return [...prev, item]
    })
    if (isFirstItem) maybeOccupyForLoading(selectedTableId)
  }, [selectedTableId, maybeOccupyForLoading, scene, activeCourse])

  // Fase B: las líneas del carrito se tocan por POSICIÓN (dos líneas del
  // mismo producto con distinta nota u opciones son independientes).
  const handleUpdateQuantity = useCallback((index: number, quantity: number) => {
    if (quantity > 0 && cart[index]?.reward) return // el canje se quita entero
    if (quantity <= 0) {
      const isEmptying = removeCartLine(cart, index).length === 0
      setCart((prev) => removeCartLine(prev, index))
      if (isEmptying) maybeFreeDraft(selectedTableId)
      return
    }
    setCart((prev) =>
      prev.map((item, i) =>
        i === index
          ? { ...item, quantity, total: scaleLineTotal(item, quantity) }
          : item
      )
    )
  }, [cart, selectedTableId, maybeFreeDraft])

  // Borrar una línea de un combo borra el combo entero.
  const handleRemoveItem = useCallback((index: number) => {
    const isEmptying = removeCartLine(cart, index).length === 0
    setCart((prev) => removeCartLine(prev, index))
    if (isEmptying) maybeFreeDraft(selectedTableId)
  }, [cart, selectedTableId, maybeFreeDraft])

  // Canje del Club: la línea entra a $0 y no cambia de cantidad (se quita
  // entera). Los puntos se descuentan al enviar la ronda o al cobrar.
  const handleClubRewardPick = useCallback((pick: ClubRewardPick) => {
    if (!tenantId) return
    const isFirstItem = cart.length === 0
    const product: Product = products.find((p) => p.id === pick.line.productId) ?? {
      id: pick.line.productId || `canje-${crypto.randomUUID()}`,
      tenantId,
      name: pick.line.name,
      description: "",
      price: 0,
      category: "Canje del Club",
      isAvailable: true,
    }
    const line: CartItem = {
      product,
      productId: pick.line.productId,
      name: pick.line.name,
      quantity: pick.line.quantity,
      unitPrice: 0,
      total: 0,
      itemType: "reward",
      reward: pick.reward,
      clubPoints: pick.points,
    }
    setCart((prev) => [...prev, line])
    if (pick.reward.storeItemId) setClubPhone(pick.phone)
    if (isFirstItem) maybeOccupyForLoading(selectedTableId)
    setClubRewardOpen(false)
    showToast(`Canje cargado: ${pick.label}. Se confirma al ${selectedTableId ? "enviar la ronda" : "cobrar"}.`, "success")
  }, [tenantId, cart.length, products, selectedTableId, maybeOccupyForLoading, showToast])

  const clubRewardsInCart = useMemo(() => ({
    count: cart.filter((i) => i.reward?.storeItemId).length,
    points: cart.reduce((s, i) => s + (i.clubPoints ?? 0), 0),
    redemptionIds: cart.map((i) => i.reward?.redemptionId).filter((id): id is string => Boolean(id)),
  }), [cart])

  const handleComboConfirm = useCallback((combo: Product, units: ComboUnit[]) => {
    setBuildingCombo(null)
    const isFirstItem = cart.length === 0
    const lines = buildComboLines(combo, units, crypto.randomUUID()).map((line) => ({ product: combo, ...line }) as CartItem)
    setCart((prev) => [...prev, ...lines])
    if (isFirstItem) maybeOccupyForLoading(selectedTableId)
  }, [cart.length, selectedTableId, maybeOccupyForLoading])

  const handleEditNote = useCallback((index: number, note: string, course: ItemCourse | undefined) => {
    setCart((prev) => prev.map((item, i) => (i === index ? { ...item, notes: note || undefined, course } : item)))
  }, [])

  const handleConfigConfirm = useCallback((item: OrderItem) => {
    if (!configuring) return
    const { product, index } = configuring
    setConfiguring(null)
    if (index !== null) {
      // Editar opciones: se reemplaza la línea (conserva el curso).
      setCart((prev) => prev.map((line, i) => (i === index ? { ...item, course: line.course, product } : line)))
      return
    }
    const isFirstItem = cart.length === 0
    setCart((prev) => [...prev, { ...item, product, ...(activeCourse ? { course: activeCourse } : {}) }])
    if (isFirstItem) maybeOccupyForLoading(selectedTableId)
  }, [configuring, cart.length, selectedTableId, maybeOccupyForLoading, activeCourse])

  const handleEditOptions = useCallback((index: number) => {
    const line = cart[index]
    if (!line?.product?.modifiers?.length) return
    setConfiguring({
      product: line.product,
      index,
      initial: { selections: selectionsFromItem(line.product, line), notes: line.notes ?? "", quantity: line.quantity },
      scene,
    })
  }, [cart, scene])

  const isConfigurableLine = useCallback((index: number) => !cart[index]?.comboInstanceId && !cart[index]?.reward && Boolean(cart[index]?.product?.modifiers?.length), [cart])

  const showErrorToast = useCallback((message: string) => {
    setToast({ message, type: "error" })
    setTimeout(() => setToast(null), 7000)
  }, [])

  /** Items del carrito tal como viajan al server (con modifiers y notas). */
  const cartToOrderItems = useCallback(
    (): OrderItem[] =>
      cart.map((item) => ({
        productId: item.productId,
        name: item.name,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        total: item.total,
        // Auditoría §4.3: antes handlePay descartaba modifiers y notas → el
        // server rechazaba por descuadre o la comanda salía sin detalle.
        ...(item.modifiers?.length ? { modifiers: item.modifiers } : {}),
        ...comboWireFields(item),
        ...(item.notes ? { notes: item.notes } : {}),
        ...(item.course ? { course: item.course } : {}),
        ...(item.reward ? { reward: item.reward } : {}),
      })),
    [cart]
  )

  // ── Salón: mandar la ronda a cocina SIN cobrar ─────────────────────────
  // Mismo orquestador que el mozo: crea la orden, ata la mesa, la confirma
  // (el server genera la comanda para el printer-agent) y deja la comanda
  // local. La mesa queda abierta y se cobra después (handlePay).
  const handleSendToKitchen = useCallback(async () => {
    if (!tenantId || !selectedTableId || cart.length === 0 || paying) return
    setPaying(true)
    try {
      await tableOpChainRef.current.catch(() => {})
      // id fijado antes: la orden llega a Dexie (y al aviso de "pedido
      // nuevo") antes de que esta función vuelva.
      const roundId = crypto.randomUUID()
      ownOrderIdsRef.current.add(roundId)
      await sendWaiterOrderToKitchen(
        {
          createOrder: (tableId, items) => createOrder(tableId, items, undefined, undefined, { id: roundId, holdCourses: courseHolds.held, clubPhone }),
          readTable: (tableId) => db.diningTable.get(tableId),
          occupyTable,
          bindTableOrder,
          confirmOrder,
          sendToKitchen: confirmAndSendToKitchen,
        },
        { tableId: selectedTableId, items: cartToOrderItems(), serverId: "counter" }
      )
      setCart([])
      const heldNow = courseHolds.held
      courseHolds.reset()
      setActiveCourse(undefined)
      showToast(
        heldNow.length > 0
          ? `Ronda enviada. ${heldNow.map((c) => c[0].toUpperCase() + c.slice(1)).join(" y ")} en espera: marchalo desde la mesa cuando corresponda.`
          : "Ronda enviada a cocina",
        "success"
      )
      setScene("productos")
    } catch (err) {
      console.error("[Counter] sendToKitchen failed:", err)
      showErrorToast(describePosError(err, "Error al enviar a cocina"))
    } finally {
      setPaying(false)
    }
  }, [tenantId, selectedTableId, cart.length, paying, createOrder, occupyTable, bindTableOrder, confirmOrder, confirmAndSendToKitchen, cartToOrderItems, showToast, showErrorToast, courseHolds, clubPhone])

  // ── Marcha (piloto 06/11): saca de la espera un tiempo de la mesa ──────
  // Cada ronda que tenga ese tiempo en espera marcha (la cocina imprime
  // «MARCHA PRINCIPAL» + mesa, sin repetir los platos).
  const handleFireCourse = useCallback(async (course: ItemCourse) => {
    if (!tenantId || firingCourse) return
    const rounds = tableOrders.filter((o) => (o.heldCourses ?? []).includes(course))
    if (rounds.length === 0) return
    setFiringCourse(course)
    try {
      for (const o of rounds) await fireCourse(tenantId, o.id, course)
      showToast(`Marcha ${course} enviada a cocina · Mesa ${selectedTable?.number ?? ""}`, "success")
    } catch (err) {
      showErrorToast(describePosError(err, "No se pudo marchar"))
    } finally {
      setFiringCourse(null)
    }
  }, [tenantId, firingCourse, tableOrders, selectedTable, showToast, showErrorToast])

  // ── Cobro ────────────────────────────────────────────────────────────────
  // 1. Si hay carrito, crea su orden (posId fijo → reintento idempotente).
  //    Mostrador + "Enviar a cocina" ⇒ nace `confirmed` (comanda).
  // 2. Reparte las partes entre las órdenes a cobrar (rondas de la mesa +
  //    la nueva) y registra el cobro en cada orden (el server valida que la
  //    suma cierre contra SU total).
  // 3. Deja un movimiento de caja por parte (cualquier método).
  // 4. Cierra: mesa / venta inmediata → `delivered` por el grafo legal; el
  //    mostrador enviado a cocina queda en Mostrador → «Para entregar».
  const handlePay = useCallback(async (parts: CheckoutPart[], meta?: CheckoutMeta) => {
    if (!tenantId || paying) return
    // Con beneficio de la red, la orden ya existe: se respeta cómo nació.
    const keepForKitchen = view === "mostrador" && (mostradorBenefitRef.current ? mostradorBenefitRef.current.kitchen : sendToKitchen)
    const tableId = selectedTableId ?? `mostrador-${Date.now()}`
    setPaying(true)
    setCharging({
      totalCents: parts.reduce((acc, p) => acc + p.amount, 0) + (meta?.tip?.amount ?? 0),
      parts: parts.map((p) => ({ method: p.method, amount: p.amount })),
      label: view === "mostrador" || !selectedTable ? "Mostrador" : `Mesa ${selectedTable.number}`,
    })
    try {
      // Espera las mutaciones de mesa en vuelo (draft-occupy del primer
      // item): sin esto la ocupación real llegaría antes que el draft, el
      // server respondería 409 por concurrencia optimista y el cobro se
      // cortaría con la orden creada a medio camino.
      await tableOpChainRef.current.catch(() => {})

      // POS offline: el posnet integrado necesita internet. Se avisa ANTES de
      // crear nada. (Los descuentos sí salen sin internet desde la etapa 7:
      // el PIN del encargado se verifica en el equipo.)
      if (!getOfflineStatus().online && (pointEnabled || qrEnabled) && parts.some((p) => p.method === "mercadopago")) {
        showErrorToast("Sin internet el posnet integrado no cobra. Cobralo en el posnet en modo manual y elegí Débito o Crédito.")
        return
      }

      if (mostradorBenefitRef.current && (mostradorDiscount || mostradorPriceAdjust || Object.keys(mostradorLineDiscounts).length > 0 || Object.keys(mostradorLineAdjusts).length > 0)) {
        showErrorToast("El beneficio de la red no se combina con descuentos ni con otro precio: quitalos para cobrar.")
        return
      }
      const lineDiscountEntries = !selectedTableId && !mostradorDiscount ? Object.entries(mostradorLineDiscounts) : []
      const lineAdjustEntries = !selectedTableId && !mostradorPriceAdjust ? Object.entries(mostradorLineAdjusts) : []
      if (!selectedTableId && (mostradorPriceAdjust || lineAdjustEntries.length > 0) && !getOfflineStatus().online) {
        showErrorToast("Sin internet no se puede cobrar otro precio: quitalo o esperá a que vuelva la conexión.")
        return
      }
      if (lineDiscountEntries.length > 0 && !getOfflineStatus().online) {
        showErrorToast("Sin internet no se puede descontar por plato: quitá esos descuentos y usá «Descuento» a toda la venta.")
        return
      }

      const toCharge: Order[] = [...unpaidTableOrders]

      if (cart.length > 0) {
        // Con beneficio de la red aplicado, se cobra ESA orden (ya descontada).
        const orderId = mostradorBenefitRef.current?.orderId ?? pendingOrderIdRef.current ?? crypto.randomUUID()
        pendingOrderIdRef.current = orderId
        ownOrderIdsRef.current.add(orderId)
        let order = await createOrder(tableId, cartToOrderItems(), undefined, undefined, {
          id: orderId,
          status: keepForKitchen ? "confirmed" : "pending",
          clubPhone,
        })

        // La mesa ya puede estar ocupada por la carga en curso (draft, sin
        // orden): re-leer el read model local decide si ocupar de nuevo o
        // solo vincular. occupied con OTRA orden no se toca.
        if (selectedTableId) {
          const fresh = await db.diningTable.get(selectedTableId)
          if (fresh?.status === "free") {
            await occupyTable(selectedTableId, "counter", order.id)
          } else if (fresh?.status === "occupied" && !fresh.currentOrderId) {
            await bindTableOrder(selectedTableId, "counter", order.id)
          }
          // En Salón la orden ya existe y es visible en la mesa: si un paso
          // siguiente falla, el reintento la cobra desde ahí (no desde el
          // carrito), así que el carrito se vacía ya para no duplicarla.
          setCart([])
        }
        // Fase E: descuento del Mostrador. El server lo aplica (y pide el PIN
        // si es cajero); el cobro sigue contra el total que él devuelve.
        if (!selectedTableId && mostradorDiscount) {
          order = await discountOrder(tenantId, order.id, mostradorDiscount)
        } else if (lineDiscountEntries.length > 0) {
          // 20/11/2026: cada plato del carrito es la línea del mismo índice
          // en la orden recién creada (el server le puso su lineId).
          const created = order
          const lines = lineDiscountEntries.map(([k, discount]) => {
            const idx = Number(k)
            const line = created.items[idx]
            if (!line?.lineId || line.productId !== cart[idx]?.productId) {
              throw new Error("No se pudo ubicar un plato para el descuento. Revisá la venta y cobrá de nuevo.")
            }
            return { lineId: line.lineId, discount }
          })
          order = await discountOrderLines(tenantId, order.id, lines)
        }
        // 29/11/2026: precio de app externa (importe final o por plato).
        if (!selectedTableId && mostradorPriceAdjust) {
          order = await adjustOrderPrice(tenantId, order.id, mostradorPriceAdjust)
        } else if (lineAdjustEntries.length > 0) {
          const created = order
          const adjustLines = lineAdjustEntries.map(([k, req]) => {
            const idx = Number(k)
            const line = created.items[idx]
            if (!line?.lineId || line.productId !== cart[idx]?.productId) {
              throw new Error("No se pudo ubicar un plato para el precio cambiado. Revisá la venta y cobrá de nuevo.")
            }
            return { lineId: line.lineId, req }
          })
          order = await adjustOrderLinesPrice(tenantId, order.id, adjustLines)
        }
        if (!toCharge.some((o) => o.id === order.id)) toCharge.push(order)
      }

      if (toCharge.length === 0) {
        showErrorToast("No hay nada para cobrar")
        return
      }

      let allocation: Map<string, AllocatedPayment[]>
      try {
        allocation = allocatePayments(
          toCharge.map((o) => ({ id: o.id, total: o.total })),
          parts
        )
      } catch {
        showErrorToast("El total cambió (precios o rondas nuevas). Revisá el cobro y confirmá de nuevo.")
        return
      }

      const label = selectedTable ? `M${selectedTable.number}` : "mostrador"
      let clubPhoneFailed = false
      for (const order of toCharge) {
        const allocated = allocation.get(order.id) ?? []
        if (pointEnabled || qrEnabled) {
          for (const part of allocated) {
            if (part.method !== "mercadopago" || part.reference) continue
            // Lo ya aprobado se recuerda por parte: un reintento no vuelve a cobrar.
            const known = pointPaidRef.current.get(part.id)
            const paymentId = known ?? (pointEnabled
              ? await chargeOnPoint(tenantId, order.id, part.amount)
              : await chargeWithQr(tenantId, order.id, part.amount))
            pointPaidRef.current.set(part.id, paymentId)
            part.reference = `${pointEnabled ? "MP Point" : "MP QR"} ${paymentId}`
          }
        }
        await recordPayments(
          tenantId,
          order.id,
          allocated,
          `Pedido ${label}`,
          fiscalConfig.enabled ? invoiceIntentFor(invoiceChoice) : undefined
        )

        // Club: el celular viaja ANTES de entregar, así el pedido entregado
        // suma los puntos del cliente. Si falla, el cobro sigue: es un extra.
        if (clubPhone.replace(/\D/g, "").length >= 8) {
          try {
            await setOrderCustomerPhone(tenantId, order.id, clubPhone)
          } catch (err) {
            console.warn("[Counter] No se pudo guardar el celular del club:", err)
            clubPhoneFailed = true
          }
        }

        // Registro en caja por parte: relatedOrderId lleva `#n` cuando la
        // orden tiene varias partes (el índice único del server es por
        // relatedOrderId + type: sin el sufijo, la parte 2 chocaría con la 1).
        for (let i = 0; i < allocated.length; i++) {
          const part = allocated[i]
          const isSplit = allocated.length > 1
          await processPayment(
            order.id,
            part.amount,
            `Pedido ${label}` + (isSplit ? ` (parte ${i + 1}/${allocated.length})` : ""),
            part.method,
            isSplit ? `${order.id}#${i}` : undefined
          )
        }
      }

      // Propina (piloto 06/11): ingreso de caja aparte, ligado a la primera
      // orden cobrada (`<orden>:tip`, reintento sin duplicar). No toca el
      // total de la orden ni la factura. registerCounterSale no lanza: sin
      // caja o sin red queda en pendientes, como cualquier venta.
      const tip = meta?.tip ?? null
      if (tip && tip.amount > 0 && toCharge[0]) {
        await registerCounterSale({
          tenantId,
          amount: tip.amount,
          paymentMethod: tip.method,
          reason: `Propina ${label}`,
          relatedOrderId: tipRelatedOrderId(toCharge[0].id),
          type: "income",
        })
      }

      if (!keepForKitchen) {
        // También se cierran las rondas ya cobradas que seguían abiertas.
        const toClose = [
          ...toCharge,
          ...tableOrders.filter((o) => !toCharge.some((c) => c.id === o.id)),
        ]
        for (const order of toClose) {
          await settleToDelivered(tenantId, order.id, jwt)
        }
        // El server libera la mesa solo si currentOrderId coincide; con
        // varias rondas (o una ocupación draft) puede seguir ocupada.
        if (selectedTableId) {
          const fresh = await db.diningTable.get(selectedTableId)
          if (fresh && fresh.status !== "free") await freeTable(selectedTableId)
        }
      }

      // Factura (Fase 5): una por orden cobrada. Nunca corta la venta: si ARCA
      // no responde, queda pendiente y se reintenta sola.
      const invoices: FiscalDocumentSummary[] = []
      if (fiscalConfig.enabled && invoiceChoice.type !== "none") {
        for (const order of toCharge) {
          try {
            invoices.push(await invoiceOrder(tenantId, order.id, invoiceChoice, takeOfflineInvoiceReason(order.id)))
          } catch (err) {
            invoices.push({
              id: order.id,
              kind: "invoice",
              letter: "",
              status: "retrying",
              label: "Factura",
              cae: null,
              totalCents: order.total,
              message: describePosError(err, "No se pudo facturar"),
              requestFailed: true,
            })
          }
        }
      }

      pointPaidRef.current.clear()
      setLastSale({ total: parts.reduce((s, p) => s + p.amount, 0), sentToKitchen: keepForKitchen, invoices, parts, cashReceivedCents: meta?.cashReceivedCents ?? null, tip })
      setInvoiceChoice(defaultInvoiceChoice(fiscalConfig))
      if (clubPhoneFailed) showErrorToast("El cobro quedó registrado, pero no se pudo guardar el celular del club.")
      setClubPhone("")
      pendingOrderIdRef.current = null
      // La venta con beneficio quedó cobrada: no se cancela al vaciar el carrito.
      mostradorBenefitRef.current = null
      setMostradorBenefit(null)
      setCart([])
      setMostradorDiscount(null)
      setMostradorLineDiscounts({})
      setMostradorLineSig(null)
      setMostradorPriceAdjust(null)
      setMostradorLineAdjusts({})
      setMostradorAdjustSig(null)
      setScene("cierre")
    } catch (err) {
      console.error("[Counter] Payment failed:", err)
      if (err instanceof PointChargeError) {
        showErrorToast(err.canceled ? "Cobro con posnet cancelado: la venta sigue abierta." : err.message)
        return
      }
      if (err instanceof QrChargeError) {
        showErrorToast(err.canceled ? "Cobro con QR cancelado: la venta sigue abierta." : err.message)
        return
      }
      showErrorToast(describePosError(err, "Error al procesar el pago. Intente nuevamente."))
    } finally {
      setPaying(false)
      setCharging(null)
    }
  }, [tenantId, paying, view, sendToKitchen, clubPhone, selectedTableId, selectedTable, unpaidTableOrders, tableOrders, cart.length, cartToOrderItems, createOrder, occupyTable, bindTableOrder, freeTable, processPayment, jwt, showErrorToast, fiscalConfig, invoiceChoice, pointEnabled, qrEnabled, mostradorDiscount, mostradorLineDiscounts, mostradorPriceAdjust, mostradorLineAdjusts, cart])

  // Mostrador: «Beneficio de la red» en el cobro.
  const openMostradorBenefit = useCallback(async () => {
    if (!tenantId || cart.length === 0 || paying) return
    if (!getOfflineStatus().online) {
      showErrorToast("El beneficio de la red se valida en línea: esperá a tener internet.")
      return
    }
    if (mostradorDiscount || mostradorPriceAdjust || Object.keys(mostradorLineDiscounts).length > 0 || Object.keys(mostradorLineAdjusts).length > 0) {
      showErrorToast("El beneficio de la red no se combina con descuentos ni con otro precio: quitalos para usarlo.")
      return
    }
    try {
      const orderId = pendingOrderIdRef.current ?? crypto.randomUUID()
      pendingOrderIdRef.current = orderId
      ownOrderIdsRef.current.add(orderId)
      const kitchen = sendToKitchen
      await createOrder(`mostrador-${Date.now()}`, cartToOrderItems(), undefined, undefined, { id: orderId, status: kitchen ? "confirmed" : "pending", clubPhone })
      setMostradorBenefitScan({ orderId, kitchen })
    } catch (err) {
      showErrorToast(describePosError(err, "No se pudo preparar la venta para el beneficio. Intentá de nuevo."))
    }
  }, [tenantId, cart.length, paying, mostradorDiscount, mostradorPriceAdjust, mostradorLineDiscounts, mostradorLineAdjusts, sendToKitchen, createOrder, cartToOrderItems, showErrorToast, clubPhone])

  const handleNewSale = useCallback(() => {
    const pendingBenefit = mostradorBenefitRef.current
    if (pendingBenefit && tenantId) {
      mostradorBenefitRef.current = null
      setMostradorBenefit(null)
      void cancelOrder(tenantId, pendingBenefit.orderId).catch(() => {})
    }
    maybeFreeDraft(selectedTableId)
    setCart([])
    setCustomer(null)
    setSelectedTableId(null)
    setSelectedCategory(null)
    setLastSale(null)
    setSendToKitchen(true)
    setClubPhone("")
    setMostradorDiscount(null)
    setMostradorLineDiscounts({})
    setMostradorLineSig(null)
    setMostradorPriceAdjust(null)
    setMostradorLineAdjusts({})
    setMostradorAdjustSig(null)
    const defaults: Record<string, Scene> = {
      salon: "salon",
      mostrador: "mostrador_rapido",
      entrantes: "entrantes",
      delivery: "delivery",
      reservaciones: "reservaciones",
    }
    setScene(defaults[view] ?? "salon")
  }, [view, selectedTableId, maybeFreeDraft])

  // ============================================================================
  // DERIVED STATE
  // ============================================================================

  // Recibir: los más viejos primero (esperan hace más). Filtros que funcionan.
  const filteredGatewayOrders = useMemo(
    () => gatewayOrders
      .filter((o) => matchesFilter(o, gatewayFilter))
      .sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt)),
    [gatewayOrders, gatewayFilter]
  )

  const gatewayFilterCounts = useMemo((): Record<AppOrderFilter, number> => ({
    all: gatewayOrders.length,
    delivery: gatewayOrders.filter((o) => matchesFilter(o, "delivery")).length,
    takeaway: gatewayOrders.filter((o) => matchesFilter(o, "takeaway")).length,
    pay: gatewayOrders.filter((o) => matchesFilter(o, "pay")).length,
  }), [gatewayOrders])

  const selectedOrder = useMemo(
    () => gatewayOrders.find((o) => o.id === selectedOrderId),
    [gatewayOrders, selectedOrderId]
  )
  const selectedKanbanOrder = useMemo(
    () => kanbanOrders.find((o) => o.id === selectedKanbanOrderId),
    [kanbanOrders, selectedKanbanOrderId]
  )

  // ============================================================================
  // CONTEXT PANEL + ACTION BAR PER SCENE
  // ============================================================================

  useEffect(() => {
    switch (scene) {
      case "salon":
      case "setup":
        setContextPanel(null)
        setActionBar(null)
        break

      case "mesa": {
        if (!selectedTable) {
          setContextPanel(null)
          setActionBar(null)
          break
        }
        // Contexto «Mesa» (obs. 24/10): el detalle vive en el workspace
        // (TableDetail) y TODAS las acciones de la mesa en el Context Panel,
        // agrupadas por tipo (registro de acciones: sumar una = una entrada).
        const activity = tableActivity.get(selectedTable.id)
        const unpaid = activity?.unpaid ?? 0
        const occupied = selectedTable.status === "occupied"
        const tableReservation = selectedTable.status === "reserved" ? reservationsByTable.get(selectedTable.id) : undefined
        // Mesa reservada por una reserva: se suelta desde la reserva (no «Liberar»).
        const canRelease = !activity && !tableReservation && (selectedTable.status === "reserved" || occupied)
        const resBusy = tableReservation ? reservationBusyId === tableReservation.id : false
        // 19/11: rondas ya enviadas (comanda reimprimible) y anulación de mesa.
        const sentRounds = [...tableOrders]
          .filter((o) => o.status !== "pending" && o.items.length > 0)
          .sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt))
        const hasPlates = tableOrders.some((o) => o.items.length > 0)
        const anyPaid = tableOrders.some((o) => o.payments?.length)
        // Mesa amarilla sin nada cargado (rondas vacías): se libera, sin motivo.
        const stuckEmpty = Boolean(activity) && !hasPlates && !anyPaid
        // Piloto 06/11: tiempos en espera de la mesa ⇒ «Marcha» arriba de todo.
        const heldOnTable = COURSE_SEQUENCE.filter((c) => tableOrders.some((o) => (o.heldCourses ?? []).includes(c)))
        const platesHeld = (c: ItemCourse) => tableOrders
          .filter((o) => (o.heldCourses ?? []).includes(c))
          .reduce((s, o) => s + o.items.filter((i) => i.course === c && !(i.comboInstanceId && !i.comboComponent)).reduce((n, i) => n + i.quantity, 0), 0)
        const actionGroups: ContextActionGroup[] = [
          {
            title: "Cocina",
            actions: heldOnTable.map((c, i) => ({
              id: `fire-${c}`,
              label: `Marcha ${c}`,
              hint: firingCourse === c ? "Marchando…" : `${platesHeld(c)} en espera`,
              icon: Flame,
              tone: "orange" as const,
              primary: i === 0,
              disabled: firingCourse !== null,
              onClick: () => { void handleFireCourse(c) },
            })),
          },
          {
            title: "Servicio",
            actions: [
              ...(!selectedTable.needsBill && (occupied || selectedTable.status === "free")
                ? [{ id: "add", label: "Agregar productos", icon: Plus, tone: "teal" as const, onClick: () => setScene("productos") }]
                : []),
              ...(occupied
                ? [{ id: "guests", label: "Comensales", hint: selectedTable.guests ? `${selectedTable.guests} personas` : "Sin cargar", icon: Users, tone: "gray" as const,
                    onClick: () => setGuestsPrompt({ tableId: selectedTable.id, mode: "edit" }) }]
                : []),
              ...(unpaid > 0 && !selectedTable.needsBill
                ? [{ id: "bill", label: "Pedir cuenta", hint: "Imprime la precuenta", icon: Receipt, tone: "amber" as const, onClick: () => { void handleBillRequest(true) } }]
                : []),
              ...(selectedTable.needsBill
                ? [
                    { id: "reopen", label: "Reabrir mesa", hint: "PIN de encargado", icon: Unlock, tone: "amber" as const, onClick: () => { void handleBillRequest(false) } },
                    { id: "reprint", label: "Reimprimir precuenta", icon: Printer, tone: "amber" as const, onClick: () => { void handlePrintPrecuenta() } },
                  ]
                : []),
            ],
          },
          {
            title: "Impresión",
            actions: sentRounds.length > 0
              ? [{ id: "reprint-comanda", label: "Reimprimir comanda", hint: canAuthorize || role === "cashier" ? "Cocina / barra" : "PIN de encargado", icon: Printer, tone: "blue" as const,
                  onClick: () => setReprintTarget({ title: `Mesa ${selectedTable.number}`, rounds: sentRounds }) }]
              : [],
          },
          {
            title: "Cuenta",
            actions: unpaid > 0
              ? [
                  // Piloto 06/11: «Cobrar» ya es la acción principal del pie
                  // (sólida); acá no se repite.
                  { id: "split", label: "Dividir cuenta", hint: "Por platos o comensal", icon: Split, tone: "orange" as const, onClick: () => { setCheckoutStartSplit(true); setScene("cobro") } },
                  { id: "discount", label: "Descuento", hint: "A toda la cuenta", icon: Percent, tone: "green" as const, onClick: () => setDiscountTarget({ scope: "table" }) },
                  // 29/11/2026: pedido de app externa con otro precio (importe final mayor).
                  { id: "price-adjust", label: "Otro precio", hint: "Pedido de app externa", icon: Tags, tone: "green" as const, onClick: () => setPriceAdjustTarget({ scope: "table" }) },
                  // Multi-rubro etapa 6: QR de beneficio de la red de comercios.
                  ...(benefitOrder ? [{ id: "network-benefit", label: "Beneficio de la red", hint: "QR del cliente", icon: Gift, tone: "green" as const, onClick: () => setBenefitOpen(true) }] : []),
                ]
              : [],
          },
          {
            title: "Mesa",
            actions: [
              ...(occupied ? [{ id: "move", label: "Cambiar / unir", icon: ArrowLeftRight, tone: "blue" as const, onClick: () => setScene("mover") }] : []),
              ...(selectedTable.status === "free" ? [{ id: "reserve", label: "Reservar", icon: CalendarClock, tone: "violet" as const, onClick: () => handleTableTransition("reserve") }] : []),
              ...(canRelease ? [{ id: "release", label: "Liberar mesa", icon: DoorOpen, tone: "red" as const, onClick: () => handleTableTransition("free") }] : []),
              ...(stuckEmpty ? [{ id: "release-empty", label: "Liberar mesa", hint: "No tiene productos", icon: DoorOpen, tone: "red" as const, disabled: voidTableBusy, onClick: () => { void handleVoidTable({}) } }] : []),
              ...(hasPlates && !anyPaid
                ? [{ id: "void-table", label: "Anular mesa", hint: canAuthorize ? "Sin cobrar · con motivo" : "PIN de admin/encargado", icon: Ban, tone: "red" as const, disabled: voidTableBusy, onClick: () => setVoidTableOpen(true) }]
                : []),
            ],
          },
          {
            title: "Reserva",
            actions: tableReservation
              ? [
                  { id: "seat", label: "Sentar", hint: `${tableReservation.name.split(" ")[0]} · ${tableReservation.partySize}p`, icon: UserCheck, tone: "teal" as const, disabled: resBusy,
                    onClick: () => { void handleReservationAction(tableReservation, "seat") } },
                  { id: "noshow", label: "No vino", icon: UserX, tone: "red" as const, disabled: resBusy, onClick: () => { void handleReservationAction(tableReservation, "no_show") } },
                  { id: "unassign", label: "Soltar mesa", icon: Unlink, tone: "gray" as const, disabled: resBusy, onClick: () => { void handleReservationAction(tableReservation, "unassign") } },
                ]
              : [],
          },
        ]
        setContextPanel({
          title: `Mesa ${selectedTable.number}`,
          subtitle: [selectedTable.section || "Sala principal", activity ? formatCurrency(activity.total) : null].filter(Boolean).join(" · "),
          body: <ContextActionPanel groups={actionGroups} />,
          openOnMobile: true,
        })
        // Barra inferior despejada: entidad/total, volver y UNA acción principal.
        setActionBar({
          left: (
            <div className="action-bar-total">
              <span className="action-bar-total-label">Cuenta Mesa {selectedTable.number}</span>
              <span className="action-bar-total-value">{formatCurrency(activity?.total ?? 0)}</span>
            </div>
          ),
          center: (
            <BackButton label="Salón" onClick={() => { setSelectedTableId(null); setScene("salon") }} />
          ),
          right: tableReservation ? (
            <button className="btn btn-primary btn-lg" disabled={resBusy} onClick={() => { void handleReservationAction(tableReservation, "seat") }}>
              Sentar a {tableReservation.name.split(" ")[0]} ({tableReservation.partySize})
            </button>
          ) : unpaid > 0 ? (
            <button className="btn btn-primary btn-lg" onClick={() => setScene("cobro")}>
              Cobrar {formatCurrency(unpaid)}
            </button>
          ) : selectedTable.needsBill ? (
            <button className="btn btn-primary btn-lg" onClick={() => { void handleBillRequest(false) }}>
              Reabrir mesa
            </button>
          ) : (
            <button className="btn btn-primary btn-lg" onClick={() => setScene("productos")}>
              + Agregar productos
            </button>
          ),
        })
        break
      }

      case "mostrador_entregas":
        setContextPanel({
          title: "Para entregar",
          subtitle: pickupOrders.length === 0 ? "Sin pedidos pendientes" : `${pickupOrders.length} ${pickupOrders.length === 1 ? "pedido" : "pedidos"} de Mostrador`,
          body: (
            <div className="mesa-panel">
              <p className="text-sm">Ventas de Mostrador ya cobradas y enviadas a cocina. Cuando el cliente retira, tocá <strong>Entregado</strong>.</p>
            </div>
          ),
        })
        setActionBar({
          center: (
            <BackButton label="Volver a vender" onClick={() => setScene("mostrador_rapido")} />
          ),
        })
        break

      case "delivery":
        setContextPanel(null)
        setActionBar(null)
        break

      case "mover": {
        if (!selectedTable) {
          setScene("salon")
          break
        }
        setContextPanel({
          title: `Cambiar Mesa ${selectedTable.number}`,
          subtitle: "Elegí la mesa destino en el salón",
          body: (
            <div className="mesa-panel">
              <p className="text-sm">
                <strong>Mesa libre:</strong> la cuenta entera (rondas, comensales y mozo) pasa a esa mesa.
              </p>
              <p className="text-sm" style={{ marginTop: "var(--sp-2)" }}>
                <strong>Mesa ocupada:</strong> se unen las cuentas y se suman los comensales (te pedimos confirmación).
              </p>
            </div>
          ),
          openOnMobile: true,
        })
        setActionBar({
          left: (
            <div className="action-bar-total">
              <span className="action-bar-total-label">Moviendo</span>
              <span className="action-bar-total-value">Mesa {selectedTable.number}</span>
            </div>
          ),
          right: (
            <button className="btn btn-ghost btn-lg" onClick={() => setScene("mesa")} disabled={moveBusy}>
              Cancelar
            </button>
          ),
        })
        break
      }

      case "productos":
      case "mostrador_rapido": {
        // Salón (productos) y Mostrador (mostrador_rapido) comparten panel:
        // antes "mostrador_rapido" no tenía case y la venta rápida quedaba
        // sin carrito ni botón de cobro (Auditoría §4.1).
        const isMostrador = scene === "mostrador_rapido"
        const title = isMostrador ? "Mostrador" : `Mesa ${selectedTable?.number ?? "?"}`
        const openTotal = sentTotal
        setContextPanel({
          title,
          subtitle: cart.length > 0
            ? `${cart.length} items — ${formatCurrency(cartNetTotal)}`
            : openTotal > 0 ? `Cuenta abierta — ${formatCurrency(openTotal)}` : "Sin productos",
          body: (
            <>
              {!isMostrador && tableOrders.length > 0 && (
                <div className="card" style={{ padding: "var(--sp-3)", margin: "var(--sp-2)" }}>
                  <div style={{ fontSize: "var(--font-size-xs)", color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: "0.5px" }}>
                    Ya enviado a cocina ({tableOrders.length} {tableOrders.length === 1 ? "ronda" : "rondas"})
                  </div>
                  {tableOrders.flatMap((o) => o.items).map((item, idx) => (
                    <div key={`${item.productId}-${idx}`} style={{ display: "flex", justifyContent: "space-between", fontSize: "var(--font-size-sm)", marginTop: 4 }}>
                      <span>{item.quantity}× {item.name}{item.itemType === "reward" ? " · CANJE" : ""}</span>
                      <span>{formatCurrency(item.total)}</span>
                    </div>
                  ))}
                </div>
              )}
              <OrderPanel
                title={tableOrders.length > 0 && !isMostrador ? "Nueva ronda" : title}
                items={cart}
                activeCourse={isMostrador ? undefined : activeCourse}
                onActiveCourse={isMostrador ? undefined : setActiveCourse}
                heldCourses={courseHolds.held}
                onUpdateQuantity={handleUpdateQuantity}
                onRemoveItem={handleRemoveItem}
                onEditNote={handleEditNote}
                onEditOptions={handleEditOptions}
                isConfigurable={isConfigurableLine}
                total={cartNetTotal}
                promoOf={promoOf}
                footerContent={
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ width: "100%", marginBottom: "var(--sp-2)" }}
                    onClick={() => setClubRewardOpen(true)}
                    disabled={paying}
                  >
                    🎁 Canje del Club
                  </button>
                }
                primaryAction={{
                  label: cart.length > 0 ? "Revisar pedido" : "Cobrar cuenta",
                  onClick: () => setScene(cart.length > 0 ? "revision" : "cobro"),
                  disabled: cart.length === 0 && chargeTotal === 0 && !hasRewardToSettle,
                }}
              />
            </>
          ),
        })
        // Piloto 06/11: el espacio «left» es para el total; las acciones
        // secundarias van en la grilla (center) con borde visible.
        setActionBar({
          center: (
            <>
              {isMostrador && (
                <button className="btn btn-secondary" onClick={() => setScene("mostrador_entregas")}>
                  <PackageCheck size={18} aria-hidden /> Para entregar{pickupOrders.length > 0 ? ` (${pickupOrders.length})` : ""}
                </button>
              )}
              {isMostrador && (
                <button
                  className={`btn ${clubArrived > 0 ? "btn-primary" : "btn-secondary"}`}
                  onClick={() => setClubRequestsOpen(true)}
                  title="Canjes del Club hechos en la app"
                >
                  🎁 Canjes{clubArrived > 0 ? ` (${clubArrived} en el local)` : ""}
                </button>
              )}
              <button className="btn btn-secondary" onClick={() => setShowCustomerSearch(true)}>
                {customer ? `👤 ${customer.name}` : "+ Cliente"}
              </button>
            </>
          ),
        })
        break
      }

      case "revision": {
        const isMostrador = view === "mostrador"
        // UI/UX 24/10: la lista vive en el workspace (OrderReview); el panel
        // solo resume, sin duplicarla.
        setContextPanel({
          title: isMostrador ? "Mostrador" : `Mesa ${selectedTable?.number ?? "?"}`,
          subtitle: customer ? customer.name : "Revisá y confirmá la ronda",
          body: (
            <div className="mesa-panel">
              <div className="mesa-panel-account">
                <div className="mesa-panel-account-label">Total de la cuenta</div>
                <div className="mesa-panel-account-total">{formatCurrency(chargeTotal)}</div>
                {sentTotal > 0 && (
                  <div className="text-sm text-muted">Incluye {formatCurrency(sentTotal)} ya enviado a cocina</div>
                )}
              </div>
            </div>
          ),
        })
        setActionBar({
          center: (
            <>
              <button className="btn btn-secondary" onClick={() => setScene(isMostrador ? "mostrador_rapido" : "productos")}>
                + Agregar más
              </button>
              {!isMostrador && cart.length > 0 && (
                <button className="btn btn-secondary" onClick={() => setScene("cobro")} disabled={paying || (chargeTotal === 0 && !hasRewardToSettle)}>
                  Cobrar {formatCurrency(chargeTotal)}
                </button>
              )}
            </>
          ),
          right: !isMostrador && cart.length > 0 ? (
            <button className="btn btn-primary btn-lg" onClick={handleSendToKitchen} disabled={paying}>
              {paying ? "Enviando…" : "Enviar a cocina"}
            </button>
          ) : (
            <button className="btn btn-primary btn-lg" onClick={() => setScene("cobro")} disabled={paying || (chargeTotal === 0 && !hasRewardToSettle)}>
              Cobrar {formatCurrency(chargeTotal)}
            </button>
          ),
        })
        break
      }

      case "cobro":
        setContextPanel({
          title: "Resumen de cuenta",
          subtitle: view === "mostrador" ? "Mostrador" : `Mesa ${selectedTable?.number ?? "?"}`,
          body: (
            <div style={{ padding: "var(--sp-2)" }}>
              <div style={{ fontSize: "var(--font-size-xs)", color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: "0.5px" }}>
                Total
              </div>
              <div style={{ fontSize: "var(--font-size-2xl)", fontWeight: 700 }}>
                {formatCurrency(chargeTotal)}
              </div>
              {sentTotal > 0 && (
                <div className="text-sm text-muted" style={{ marginTop: "var(--sp-2)" }}>
                  Incluye {unpaidTableOrders.length} {unpaidTableOrders.length === 1 ? "ronda enviada" : "rondas enviadas"} a cocina
                </div>
              )}
            </div>
          ),
        })
        setActionBar({
          left: (
            <div className="action-bar-total">
              <span className="action-bar-total-label">Total a cobrar</span>
              <span className="action-bar-total-value">{formatCurrency(chargeTotal)}</span>
            </div>
          ),
          center: (
            <BackButton onClick={() => setScene(cart.length > 0 ? "revision" : view === "mostrador" ? "mostrador_rapido" : "productos")} disabled={paying} />
          ),
        })
        break

      case "entrantes": {
        // Maqueta aprobada 30/10: el detalle del pedido elegido va al panel;
        // la barra tiene LA acción (aceptar / confirmar pago / avanzar).
        const detail = entrantesSubView === "gateway" ? selectedOrder : selectedKanbanOrder
        if (!detail) {
          setContextPanel({
            title: entrantesSubView === "gateway" ? "Recibir" : "En curso",
            subtitle: connected ? "● Conectado" : "○ Sin conexión: los pedidos llegan al reconectar",
            body: (
              <p className="cash-help">
                {entrantesSubView === "gateway"
                  ? "Elegí un pedido para ver el cliente, la entrega, los productos con sus opciones y el pago. Aceptarlo lo pasa a En curso; la comanda la imprime el sistema cuando el pedido queda confirmado."
                  : "Avanzá cada pedido desde su tarjeta: Empezar → Marcar listo → Entregado (o Salió el delivery → Llegó → Entregado)."}
              </p>
            ),
          })
          setActionBar(null)
          break
        }
        setContextPanel({
          title: `Pedido ${orderNumberLabel(detail)}`,
          subtitle: customerLabel(detail),
          body: (
            <AppOrderDetail
              order={detail}
              now={now}
              rejecting={rejectingId === detail.id}
              onReject={(reason) => { void handleRejectOrder(detail.id, reason) }}
            />
          ),
        })
        if (entrantesSubView === "gateway") {
          const state = payStateOf(detail)
          const busy = appOrderBusyId === detail.id
          setActionBar({
            center: (
              <button className="btn btn-ghost ao-reject" onClick={() => setRejectingId(rejectingId === detail.id ? null : detail.id)}>
                {rejectingId === detail.id ? "Cancelar rechazo" : "Rechazar"}
              </button>
            ),
            right: state === "transfer_pending" ? (
              <button className="btn ao-btn-warn ao-bar-main" disabled={busy} onClick={() => { void handleConfirmTransfer(detail.id) }}>
                Confirmar pago recibido · {formatCurrency(detail.total)}
              </button>
            ) : state === "mp_pending" ? (
              <button className="btn btn-secondary ao-bar-main" disabled>Esperando el pago</button>
            ) : (
              <button className="btn btn-primary ao-bar-main" disabled={busy} onClick={() => { void handleAcceptOrder(detail.id) }}>
                Aceptar pedido
              </button>
            ),
          })
        } else {
          const step = nextStep(detail)
          setActionBar(step ? {
            right: (
              <button className="btn btn-primary ao-bar-main" disabled={appOrderBusyId === detail.id} onClick={() => { void handleAdvanceAppOrder(detail) }}>
                {step.label}
              </button>
            ),
          } : null)
        }
        break
      }

      case "cierre":
        setContextPanel({
          title: view === "mostrador" ? "Venta completada" : "Mesa cerrada",
          subtitle: view === "mostrador" ? "" : `Mesa ${selectedTable?.number ?? "?"}`,
          body: (
            <div style={{ padding: "var(--sp-2)" }}>
              <div style={{ fontSize: "var(--font-size-xs)", color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: "0.5px", marginBottom: "var(--sp-2)" }}>
                Total cobrado
              </div>
              <div style={{ fontSize: "var(--font-size-2xl)", fontWeight: 700, color: "var(--primary-action)" }}>
                {formatCurrency(lastSale?.total ?? 0)}
              </div>
              {lastSale?.sentToKitchen && (
                <div className="text-sm" style={{ marginTop: "var(--sp-2)" }}>
                  Enviado a cocina — se entrega desde <strong>Mostrador → Para entregar</strong>.
                </div>
              )}
              {customer && (
                <div style={{ marginTop: "var(--sp-3)" }}>
                  <div style={{ fontSize: "var(--font-size-xs)", color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: "0.5px" }}>
                    Cliente
                  </div>
                  <div style={{ fontSize: "var(--font-size-sm)", fontWeight: 600 }}>
                    {customer.name}
                  </div>
                </div>
              )}
            </div>
          ),
        })
        setActionBar({
          right: (
            <button className="btn btn-primary" onClick={handleNewSale}>
              Nueva venta
            </button>
          ),
        })
        break
    }
  }, [scene, view, selectedTable, tableActivity, now, handleTableTransition, cart, cartTotal, cartNetTotal, sentTotal, promoOf, chargeTotal, tableOrders, unpaidTableOrders, paying, lastSale, handleSendToKitchen, customer, entrantesSubView, connected, selectedOrder, selectedKanbanOrder, rejectingId, appOrderBusyId, setContextPanel, setActionBar, handleUpdateQuantity, handleRemoveItem, handleEditNote, handleEditOptions, isConfigurableLine, handleBillRequest, handlePrintPrecuenta, moveBusy, pickupOrders, reservationsByTable, reservationBusyId, handleReservationAction, handleNewSale, handleRejectOrder, handleAcceptOrder, handleConfirmTransfer, handleAdvanceAppOrder, activeCourse, courseHolds.held, firingCourse, handleFireCourse, canAuthorize, role, voidTableBusy, handleVoidTable, hasRewardToSettle, clubArrived])

  // Hoja de personalización: misma para Salón y Mostrador, sobre la grilla.
  // Si se cambió de pantalla con la hoja abierta, no vuelve a aparecer sola.
  const comboSheet = buildingCombo && buildingCombo.scene === scene ? (
    <ComboBuilderSheet
      key={buildingCombo.combo.id}
      combo={buildingCombo.combo}
      products={products}
      showImage={showProductImages}
      onConfirm={(units) => handleComboConfirm(buildingCombo.combo, units)}
      onCancel={() => setBuildingCombo(null)}
    />
  ) : null

  const hasCart = cart.length > 0
  const selectorBack = useMemo(
    () => ({
      label: hasCart ? "Salón" : `Mesa ${selectedTable?.number ?? ""}`,
      onClick: () => setScene(hasCart ? "salon" : "mesa"),
    }),
    [hasCart, selectedTable?.number]
  )
  const sheet = comboSheet ?? (configuring && configuring.scene === scene ? (
    <ProductConfigSheet
      key={`${configuring.product.id}-${configuring.index ?? "new"}`}
      product={configuring.product}
      initial={configuring.initial}
      isNew={configuring.index === null}
      showImage={showProductImages}
      onConfirm={handleConfigConfirm}
      onCancel={() => setConfiguring(null)}
    />
  ) : null)

  // ============================================================================
  // RENDER
  // ============================================================================

  return (
    <>
      {charging && <PaymentProcessingOverlay snapshot={charging} />}
      {/* View Bar */}

      {/* ================================================ */}
      {/* VIEW: SALÓN */}
      {/* ================================================ */}
      {view === "salon" && (
        <>
          {scene === "setup" && <SalonSetup onDone={() => setScene("salon")} />}

          {scene === "mesa" && selectedTable && (
            <TableDetail
              table={selectedTable}
              activity={tableActivity.get(selectedTable.id)}
              orders={tableOrders}
              now={now}
              reservation={selectedTable.status === "reserved" ? reservationsByTable.get(selectedTable.id) : undefined}
              onVoidItem={(order, item) => setVoidTarget({ order, item })}
              onDiscountItem={(order, item) => setDiscountTarget({ scope: "line", order, item })}
              onPriceItem={(order, item) => setPriceAdjustTarget({ scope: "line", order, item })}
              onAddProducts={() => setScene("productos")}
            />
          )}

          {(scene === "salon" || scene === "mover" || (scene === "mesa" && !selectedTable)) && (
            <>
              <div className="salon-content">
                {tables.length === 0 ? (
                  <div className="empty-state" style={{ padding: "var(--sp-12) var(--sp-6)" }}>
                    <div className="empty-state-icon">🪑</div>
                    <div className="empty-state-text">No hay mesas configuradas</div>
                    <button className="btn btn-primary" onClick={() => setScene("setup")} style={{ marginTop: "var(--sp-4)" }}>
                      Configurar salón
                    </button>
                  </div>
                ) : (
                  <>
                    <SalonHeaderBar view={salonView} onConfigure={scene === "mover" ? undefined : () => setScene("setup")} canEditLayout={scene !== "mover"} />
                    <SalonMap
                      view={salonView}
                      variant="counter"
                      activity={tableActivity}
                      selectedTableId={selectedTableId}
                      onSelectTable={scene === "mover" ? handleMoveTarget : handleSelectTable}
                      reservations={reservationsByTable}
                      showServer={role === "admin" || role === "manager"}
                      onLayoutChange={scene === "mover" ? undefined : (id, layout) => updateTableSetup(id, { layout })}
                    />
                  </>
                )}
              </div>
            </>
          )}

          {scene === "productos" && (
            <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
              <ProductSelector
                promoPercentOf={promoPercentOf}
                showImages={showProductImages}
                products={products}
                categories={categories}
                selectedCategory={selectedCategory}
                onSelectCategory={setSelectedCategory}
                onSelectProduct={handleAddProduct}
                combos={combos}
                onSelectCombo={handleSelectCombo}
                popularIds={popularIds}
                onToggleAvailability={handleToggleAvailability}
                onToggleOptionSoldOut={handleToggleOptionSoldOut}
                overlay={sheet}
                back={selectorBack}
              />
            </div>
          )}

          {scene === "revision" && (
            <OrderReview
              title={isMostradorView ? "Mostrador" : `Mesa ${selectedTable?.number ?? "?"}`}
              subtitle={[
                !isMostradorView && selectedTable?.guests ? `${selectedTable.guests} comensales` : null,
                customer ? customer.name : null,
              ].filter(Boolean).join(" · ") || undefined}
              items={cart}
              cartTotal={cartNetTotal}
              sentTotal={sentTotal}
              promoOf={promoOf}
              busy={paying}
              onAddMore={() => setScene(isMostradorView ? "mostrador_rapido" : "productos")}
              onSendToKitchen={!isMostradorView && cart.length > 0 ? () => { void handleSendToKitchen() } : undefined}
              onCharge={() => setScene("cobro")}
              courseHold={isMostradorView ? undefined : { holdable: courseHolds.holdable, held: courseHolds.held, onToggle: courseHolds.toggle }}
              onSetCourse={isMostradorView ? undefined : (idx, course) => handleEditNote(idx, cart[idx]?.notes ?? "", course)}
            />
          )}

          {scene === "cobro" && (
            <div className="checkout-scene">
              <div className="checkout-scene-inner">
                {/* key: si el total cambia (ronda nueva por polling) el cobro arranca de cero */}
                <CheckoutPanel
                  key={`${chargeTotal}-${checkoutStartSplit}`}
                  total={chargeTotal}
                  busy={paying}
                  onConfirm={handlePay}
                  startSplit={checkoutStartSplit}
                  clubPhone={{ value: clubPhone, onChange: setClubPhone }}
                  invoice={{ config: fiscalConfig, value: invoiceChoice, onChange: setInvoiceChoice }}
                  splitLines={splitLines}
                  guests={selectedTable?.guests}
                  onBack={cobroBack}
                />
              </div>
            </div>
          )}

          {scene === "cierre" && (
            <SaleDoneModal
              title="Mesa cerrada"
              subtitle={`Mesa ${selectedTable?.number ?? "?"}`}
              sale={lastSale}
              actionLabel="Volver al salón"
              onDone={handleNewSale}
            >
              <InvoiceResults invoices={lastSale?.invoices} />
            </SaleDoneModal>
          )}
        </>
      )}

      {/* ================================================ */}
      {/* VIEW: MOSTRADOR */}
      {/* ================================================ */}
      {view === "mostrador" && (
        <>

          {scene === "mostrador_entregas" && (
            <div className="channel-view">
              {pickupOrders.length === 0 ? (
                <div className="empty-state channel-empty">
                  <PackageCheck size={40} aria-hidden />
                  <span className="empty-state-text">Nada para entregar</span>
                  <span className="text-sm text-muted">Las ventas de Mostrador enviadas a cocina aparecen acá hasta que se entregan.</span>
                </div>
              ) : (
                <div className="pickup-list">
                  {pickupOrders.map((order) => (
                    <article key={order.id} className="pickup-card">
                      <div className="pickup-head">
                        <span className="pickup-code">#{order.id.slice(0, 6).toUpperCase()}</span>
                        <span className="text-sm text-muted">
                          {new Date(order.createdAt).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" })} · hace {timeAgo(order.createdAt)}
                        </span>
                      </div>
                      <div className="pickup-items">{order.items.map((i) => `${i.quantity}× ${i.name}`).join(" · ")}</div>
                      <div className="pickup-foot">
                        <span className="pickup-total">{formatCurrency(order.total)}</span>
                        <button type="button" className="btn btn-secondary" title="Reimprimir comanda (cocina/barra)" onClick={() => setReprintTarget({ title: `Pedido #${order.id.slice(0, 6).toUpperCase()}`, rounds: [order] })}>
                          <Printer size={18} aria-hidden /> Comanda
                        </button>
                        <button type="button" className="btn btn-primary" onClick={() => { void handleHandOver(order.id) }}>
                          <PackageCheck size={18} aria-hidden /> Entregado
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </div>
          )}

          {scene === "mostrador_rapido" && (
            <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
              <ProductSelector
                promoPercentOf={promoPercentOf}
                showImages={showProductImages}
                products={products}
                categories={categories}
                selectedCategory={selectedCategory}
                onSelectCategory={setSelectedCategory}
                onSelectProduct={handleAddProduct}
                combos={combos}
                onSelectCombo={handleSelectCombo}
                popularIds={popularIds}
                onToggleAvailability={handleToggleAvailability}
                onToggleOptionSoldOut={handleToggleOptionSoldOut}
                overlay={sheet}
              />
            </div>
          )}

          {scene === "revision" && (
            <OrderReview
              title={isMostradorView ? "Mostrador" : `Mesa ${selectedTable?.number ?? "?"}`}
              subtitle={[
                !isMostradorView && selectedTable?.guests ? `${selectedTable.guests} comensales` : null,
                customer ? customer.name : null,
              ].filter(Boolean).join(" · ") || undefined}
              items={cart}
              cartTotal={cartNetTotal}
              sentTotal={sentTotal}
              promoOf={promoOf}
              busy={paying}
              onAddMore={() => setScene(isMostradorView ? "mostrador_rapido" : "productos")}
              onSendToKitchen={!isMostradorView && cart.length > 0 ? () => { void handleSendToKitchen() } : undefined}
              onCharge={() => setScene("cobro")}
              courseHold={isMostradorView ? undefined : { holdable: courseHolds.holdable, held: courseHolds.held, onToggle: courseHolds.toggle }}
              onSetCourse={isMostradorView ? undefined : (idx, course) => handleEditNote(idx, cart[idx]?.notes ?? "", course)}
              lineDiscount={isMostradorView ? {
                amountOf: lineDiscountCentsOf,
                labelOf: (idx) => {
                  const d = mostradorLineDiscounts[idx]
                  return d ? `${d.kind === "percent" ? `${d.value}% · ` : ""}${DISCOUNT_REASONS.find((r) => r.id === d.reason)?.label ?? ""}` : undefined
                },
                onEdit: (idx) => setLineDiscountIdx(idx),
                total: mostradorDiscountCents,
                general: Boolean(mostradorDiscount),
              } : undefined}
              lineAdjust={isMostradorView ? {
                amountOf: (idx) => (mostradorPriceAdjust ? 0 : lineAdjustCentsOf(idx)),
                labelOf: (idx) => mostradorLineAdjusts[idx]?.channel ?? PRICE_ADJUST_REASONS[mostradorLineAdjusts[idx]?.reason ?? "other"],
                onEdit: (idx) => setPriceAdjustTarget({ scope: "cart-line", idx }),
                total: mostradorAdjustCents,
                general: Boolean(mostradorPriceAdjust),
              } : undefined}
            />
          )}

          {scene === "cobro" && (
            <div className="checkout-scene">
              <div className="checkout-scene-inner">
                <CheckoutPanel
                  key={`${chargeTotal}-${mostradorDiscountCents}-${mostradorAdjustCents}-${mostradorBenefit?.discountCents ?? 0}`}
                  total={chargeTotal - mostradorDiscountCents + mostradorAdjustCents - (isMostradorView ? (mostradorBenefit?.discountCents ?? 0) : 0)}
                  busy={paying}
                  onConfirm={handlePay}
                  discount={{
                    appliedCents: mostradorDiscountCents,
                    label: mostradorDiscount
                      ? (mostradorDiscount.kind === "percent" ? `${mostradorDiscount.value}%` : mostradorDiscount.finalCents !== undefined ? "importe final" : "") +
                        ` (${DISCOUNT_REASONS.find((r) => r.id === mostradorDiscount.reason)?.label ?? ""})`
                      : mostradorLineDiscountCents > 0
                        ? `por plato (${Object.keys(mostradorLineDiscounts).length})`
                        : undefined,
                    onEdit: () => setMostradorDiscountOpen(true),
                  }}
                  priceAdjust={isMostradorView && cart.length > 0 ? {
                    appliedCents: mostradorAdjustCents,
                    label: mostradorPriceAdjust
                      ? mostradorPriceAdjust.channel ?? PRICE_ADJUST_REASONS[mostradorPriceAdjust.reason]
                      : Object.keys(mostradorLineAdjusts).length > 0 ? `por plato (${Object.keys(mostradorLineAdjusts).length})` : undefined,
                    onEdit: () => setPriceAdjustTarget({ scope: "mostrador" }),
                  } : undefined}
                  networkBenefit={isMostradorView && cart.length > 0 ? {
                    appliedCents: mostradorBenefit?.discountCents ?? 0,
                    label: mostradorBenefit?.title,
                    onApply: () => { void openMostradorBenefit() },
                  } : undefined}
                  sendToKitchen={{ value: mostradorBenefit ? mostradorBenefit.kitchen : sendToKitchen, onChange: mostradorBenefit ? () => showToast("Con el beneficio aplicado, la venta ya se cargó: no se puede cambiar el envío a cocina", "info") : setSendToKitchen }}
                  clubPhone={{ value: clubPhone, onChange: setClubPhone }}
                  invoice={{ config: fiscalConfig, value: invoiceChoice, onChange: setInvoiceChoice }}
                  splitLines={mostradorAdjustCents > 0 ? undefined : splitLines}
                  onBack={cobroBack}
                />
              </div>
            </div>
          )}

          {scene === "cierre" && (
            <SaleDoneModal
              title="Venta completada"
              subtitle="Mostrador"
              sale={lastSale}
              actionLabel="Nueva venta"
              onDone={handleNewSale}
            >
              {lastSale?.sentToKitchen && (
                <div className="sale-done-note">Enviado a cocina — entregalo desde Mostrador → «Para entregar».</div>
              )}
              <InvoiceResults invoices={lastSale?.invoices} />
            </SaleDoneModal>
          )}
        </>
      )}

      {/* ================================================ */}
      {/* VIEW: ENTRANTES (Gateway + Kanban) */}
      {/* ================================================ */}
      {view === "entrantes" && (
        <div className="ao">
          <AppOrdersHead
            mode={entrantesSubView === "gateway" ? "recv" : "run"}
            onMode={(m) => { setEntrantesSubView(m === "recv" ? "gateway" : "kanban"); setRejectingId(null) }}
            recvCount={gatewayOrders.length}
            runCount={kanbanOrders.length}
            filter={gatewayFilter}
            onFilter={setGatewayFilter}
            counts={gatewayFilterCounts}
          />
          <div className="ao-body">
            {entrantesSubView === "gateway" ? (
              <ReceiveGrid
                orders={filteredGatewayOrders}
                now={now}
                selectedId={selectedOrderId}
                onSelect={(id) => { setSelectedOrderId(id); if (rejectingId !== id) setRejectingId(null) }}
                onAccept={(id) => { void handleAcceptOrder(id) }}
                onConfirmPayment={(id) => { void handleConfirmTransfer(id) }}
                busyId={appOrderBusyId}
              />
            ) : (
              <RunBoard
                orders={kanbanOrders}
                now={now}
                selectedId={selectedKanbanOrderId}
                highlightId={arrivedOrderId}
                onSelect={setSelectedKanbanOrderId}
                onAdvance={(o) => { void handleAdvanceAppOrder(o) }}
                busyId={appOrderBusyId}
              />
            )}
          </div>
        </div>
      )}

      {/* ================================================ */}
      {/* VIEW: DELIVERY EXTERNO (apps de delivery integradas) */}
      {/* ================================================ */}
      {view === "delivery" && (
        <div className="channel-view">
          {deliveryOrders.length === 0 ? (
            <div className="empty-state channel-empty">
              <Bike size={40} aria-hidden />
              <span className="empty-state-text">Delivery externo</span>
              <span className="text-sm text-muted channel-empty-text">
                Acá van a entrar los pedidos de las apps de delivery integradas ({DELIVERY_PLATFORMS.map((p) => p.label).join(", ")}),
                separados de los pedidos de la App TakeasyGO. Todavía no hay ninguna integración conectada en este local.
              </span>
            </div>
          ) : (
            <div className="pickup-list">
              {deliveryOrders.map((order) => (
                <article key={order.id} className="pickup-card">
                  <div className="pickup-head">
                    <span className="pickup-code">{DELIVERY_PLATFORMS.find((p) => p.id === order.channel)?.label ?? "Delivery"} · #{order.id.slice(0, 6)}</span>
                    <span className="text-sm text-muted">{new Date(order.createdAt).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" })}</span>
                  </div>
                  <div className="pickup-items">{order.items.map((i) => `${i.quantity}× ${i.name}`).join(" · ")}</div>
                  <div className="pickup-foot"><span className="pickup-total">{formatCurrency(order.total)}</span></div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ================================================ */}
      {/* VIEW: RESERVACIONES */}
      {/* ================================================ */}
      {view === "reservaciones" && (
        <ReservationsView
          reservations={reservations}
          tables={tables}
          busyId={reservationBusyId}
          canManage
          onAction={(r, action, tablePosId) => { void handleReservationAction(r, action, tablePosId) }}
          onOpenTable={(tableId) => { setView("salon"); setSelectedTableId(tableId); setScene("mesa") }}
        />
      )}

      {/* Modals */}
      {voidTableOpen && selectedTable && (
        <VoidTableDialog
          tableNumber={selectedTable.number}
          summary={{
            rounds: tableOrders.length,
            units: tableOrders.reduce((s, o) => s + o.items.filter((i) => !(i.comboInstanceId && !i.comboComponent)).reduce((n, i) => n + i.quantity, 0), 0),
            total: tableOrders.reduce((s, o) => s + o.total, 0),
            sentToKitchen: tableOrders.some((o) => o.status !== "pending" && o.items.length > 0),
          }}
          canAuthorize={canAuthorize}
          busy={voidTableBusy}
          onConfirm={(input) => { void handleVoidTable(input) }}
          onCancel={() => setVoidTableOpen(false)}
        />
      )}
      {reprintTarget && (
        <ReprintComandaDialog
          title={reprintTarget.title}
          rounds={reprintTarget.rounds}
          needsPin={!canAuthorize && role !== "cashier"}
          busy={reprintBusy}
          onConfirm={(ids, station) => { void handleReprintComanda(ids, station) }}
          onCancel={() => setReprintTarget(null)}
        />
      )}
      {voidTarget && (
        <VoidItemDialog
          name={voidTarget.item.name}
          quantity={voidTarget.item.quantity}
          busy={voidBusy}
          onConfirm={(n, reason) => { void handleVoidConfirm(n, reason) }}
          onCancel={() => setVoidTarget(null)}
        />
      )}
      {mostradorDiscountOpen && (
        <DiscountDialog
          target="Mostrador, toda la venta"
          base={cartTotal}
          hasDiscount={Boolean(mostradorDiscount)}
          allowFinal
          policy={discountPolicy}
          evaluate={(off) => evaluateForCurrentUser(discountPolicy, { grossCents: cartTotal, discountCents: off, previousDiscountCents: 0 })}
          onConfirm={(d) => {
            if (Object.keys(mostradorLineDiscounts).length > 0) showToast("Se reemplazaron los descuentos por plato por uno a toda la venta", "info")
            setMostradorLineDiscounts({})
            setMostradorLineSig(null)
            if (mostradorPriceAdjust || Object.keys(mostradorLineAdjusts).length > 0) showToast("Se quitó el precio de la app: la venta lleva descuento", "info")
            setMostradorPriceAdjust(null)
            setMostradorLineAdjusts({})
            setMostradorAdjustSig(null)
            setMostradorDiscount(d)
            setMostradorDiscountBase(cartTotal)
            setMostradorDiscountOpen(false)
          }}
          onRemove={() => { setMostradorDiscount(null); setMostradorDiscountBase(null); setMostradorDiscountOpen(false) }}
          onCancel={() => setMostradorDiscountOpen(false)}
        />
      )}
      {lineDiscountIdx !== null && cart[lineDiscountIdx] && (() => {
        const idx = lineDiscountIdx
        const line = cart[idx]
        const others = mostradorLineDiscountCents - lineDiscountCentsOf(idx)
        return (
          <DiscountDialog
            target={`${line.quantity}× ${line.name}`}
            base={line.total}
            hasDiscount={Boolean(mostradorLineDiscounts[idx])}
            policy={discountPolicy}
            evaluate={(off) => evaluateForCurrentUser(discountPolicy, { grossCents: cartTotal, discountCents: others + off, previousDiscountCents: 0 })}
            onConfirm={(d) => {
              if (mostradorDiscount) showToast("Se reemplazó el descuento a toda la venta por descuentos por plato", "info")
              setMostradorDiscount(null)
              setMostradorDiscountBase(null)
              if (mostradorPriceAdjust || mostradorLineAdjusts[idx]) showToast("Se quitó el precio de la app de ese plato: lleva descuento", "info")
              setMostradorPriceAdjust(null)
              setMostradorLineAdjusts((prev) => {
                const next = { ...prev }
                delete next[idx]
                return next
              })
              setMostradorLineDiscounts((prev) => ({ ...prev, [idx]: d }))
              setMostradorLineSig(cartSignature)
              setLineDiscountIdx(null)
            }}
            onRemove={() => {
              setMostradorLineDiscounts((prev) => {
                const next = { ...prev }
                delete next[idx]
                return next
              })
              setLineDiscountIdx(null)
            }}
            onCancel={() => setLineDiscountIdx(null)}
          />
        )
      })()}
      {discountTarget && selectedTable && (() => {
        // Base = importe SIN descuentos (el nuevo reemplaza a los anteriores).
        const gross = (i: OrderItem) => i.total + (i.discount?.amount ?? 0)
        const lines = discountTarget.scope === "table" ? unpaidTableOrders.flatMap((o) => o.items) : [discountTarget.item]
        // La política se evalúa sobre TODA la cuenta de la mesa (como el server).
        const accountLines = unpaidTableOrders.flatMap((o) => o.items)
        const accountGross = accountLines.reduce((s, i) => s + gross(i), 0)
        const accountDiscount = accountLines.reduce((s, i) => s + (i.discount?.amount ?? 0), 0)
        const replacedDiscount = discountTarget.scope === "table" ? accountDiscount : (discountTarget.item.discount?.amount ?? 0)
        return (
          <DiscountDialog
            target={discountTarget.scope === "table" ? `Mesa ${selectedTable.number}, toda la cuenta` : discountTarget.item.name}
            base={lines.reduce((s, i) => s + gross(i), 0)}
            hasDiscount={lines.some((i) => i.discount)}
            allowFinal={discountTarget.scope === "table"}
            policy={discountPolicy}
            evaluate={(off) => evaluateForCurrentUser(discountPolicy, { grossCents: accountGross, discountCents: accountDiscount - replacedDiscount + off, previousDiscountCents: accountDiscount })}
            busy={discountBusy}
            onConfirm={handleDiscountConfirm}
            onRemove={handleDiscountRemove}
            onCancel={() => setDiscountTarget(null)}
          />
        )
      })()}
      {priceAdjustTarget && (() => {
        const t = priceAdjustTarget
        const needsPin = !canAuthorize
        // Mostrador: se guarda en el carrito y se aplica al cobrar (con el PIN ahí).
        if (t.scope === "mostrador") {
          return (
            <PriceAdjustDialog
              target="Mostrador, toda la venta"
              mode="final"
              current={cartTotal}
              hasAdjust={Boolean(mostradorPriceAdjust) || Object.keys(mostradorLineAdjusts).length > 0}
              needsPin={needsPin}
              onConfirm={(req) => {
                if (mostradorDiscount || Object.keys(mostradorLineDiscounts).length > 0) showToast("Se quitaron los descuentos: la venta se cobra al precio de la app", "info")
                setMostradorDiscount(null)
                setMostradorDiscountBase(null)
                setMostradorLineDiscounts({})
                setMostradorLineSig(null)
                setMostradorLineAdjusts({})
                setMostradorPriceAdjust(req)
                setMostradorAdjustSig(cartSignature)
                setPriceAdjustTarget(null)
              }}
              onRemove={() => { setMostradorPriceAdjust(null); setMostradorLineAdjusts({}); setMostradorAdjustSig(null); setPriceAdjustTarget(null) }}
              onCancel={() => setPriceAdjustTarget(null)}
            />
          )
        }
        if (t.scope === "cart-line") {
          const line = cart[t.idx]
          if (!line) return null
          return (
            <PriceAdjustDialog
              target={`${line.quantity}× ${line.name}`}
              mode="unit"
              current={Math.round(line.total / Math.max(1, line.quantity))}
              quantity={line.quantity}
              hasAdjust={Boolean(mostradorLineAdjusts[t.idx])}
              needsPin={needsPin}
              onConfirm={(req) => {
                if (mostradorDiscount || mostradorLineDiscounts[t.idx]) showToast("Se quitó el descuento: el plato se cobra al precio de la app", "info")
                setMostradorDiscount(null)
                setMostradorDiscountBase(null)
                setMostradorLineDiscounts((prev) => {
                  const next = { ...prev }
                  delete next[t.idx]
                  return next
                })
                setMostradorPriceAdjust(null)
                setMostradorLineAdjusts((prev) => ({ ...prev, [t.idx]: req }))
                setMostradorAdjustSig(cartSignature)
                setPriceAdjustTarget(null)
              }}
              onRemove={() => {
                setMostradorLineAdjusts((prev) => {
                  const next = { ...prev }
                  delete next[t.idx]
                  return next
                })
                setPriceAdjustTarget(null)
              }}
              onCancel={() => setPriceAdjustTarget(null)}
            />
          )
        }
        if (!selectedTable) return null
        if (t.scope === "table") {
          const accountLines = unpaidTableOrders.flatMap((o) => o.items)
          // Base = la cuenta sin precios cambiados (el nuevo importe final los reemplaza).
          const base = accountLines.reduce((s, i) => s + i.total - (i.priceAdjust?.amount ?? 0) + (i.discount && i.discount.reason === "promotion" ? i.discount.amount : 0), 0)
          return (
            <PriceAdjustDialog
              target={`Mesa ${selectedTable.number}, toda la cuenta`}
              mode="final"
              current={base}
              hasAdjust={accountLines.some((i) => i.priceAdjust)}
              needsPin={needsPin}
              busy={discountBusy}
              onConfirm={handlePriceAdjustConfirm}
              onRemove={handlePriceAdjustRemove}
              onCancel={() => setPriceAdjustTarget(null)}
            />
          )
        }
        const item = t.item
        const unitList = Math.round((item.total - (item.priceAdjust?.amount ?? 0) + (item.discount?.amount ?? 0)) / Math.max(1, item.quantity))
        return (
          <PriceAdjustDialog
            target={`${item.quantity}× ${item.name}`}
            mode="unit"
            current={unitList}
            quantity={item.quantity}
            hasAdjust={Boolean(item.priceAdjust)}
            needsPin={needsPin}
            busy={discountBusy}
            onConfirm={handlePriceAdjustConfirm}
            onRemove={handlePriceAdjustRemove}
            onCancel={() => setPriceAdjustTarget(null)}
          />
        )
      })()}
      {benefitOpen && tenantId && benefitOrder && selectedTable && (
        <NetworkBenefitDialog
          tenantId={tenantId}
          orderId={benefitOrder.id}
          target={unpaidTableOrders.length > 1 ? `Mesa ${selectedTable.number}, ronda de ${formatCurrency(benefitOrder.total)}` : `Mesa ${selectedTable.number}, toda la cuenta`}
          busy={discountBusy}
          onConfirm={(code) => {
            void runDiscount(async () => { await applyNetworkBenefit(tenantId, benefitOrder.id, code); setBenefitOpen(false) }, "Beneficio de la red aplicado")
          }}
          onCancel={() => setBenefitOpen(false)}
        />
      )}
      {clubRequestsOpen && tenantId && (
        <ClubRequestsPanel
          tenantId={tenantId}
          jwt={jwt}
          onClose={() => setClubRequestsOpen(false)}
          onCount={setClubArrived}
        />
      )}
      {clubRewardOpen && tenantId && (
        <ClubRewardDialog
          tenantId={tenantId}
          initialPhone={clubPhone}
          inCart={clubRewardsInCart}
          onPick={handleClubRewardPick}
          onClose={() => setClubRewardOpen(false)}
        />
      )}
      {mostradorBenefitScan && tenantId && (
        <NetworkBenefitDialog
          tenantId={tenantId}
          orderId={mostradorBenefitScan.orderId}
          target="Mostrador, toda la venta"
          busy={discountBusy}
          onConfirm={(code) => {
            const scan = mostradorBenefitScan
            void runDiscount(async () => {
              const before = chargeTotal
              const updated = await applyNetworkBenefit(tenantId, scan.orderId, code)
              const applied = { orderId: scan.orderId, kitchen: scan.kitchen, discountCents: Math.max(0, before - updated.total), title: "", signature: cartSignature }
              mostradorBenefitRef.current = applied
              setMostradorBenefit(applied)
              setMostradorBenefitScan(null)
            }, "Beneficio de la red aplicado")
          }}
          onCancel={() => setMostradorBenefitScan(null)}
        />
      )}
      {joinTargetId && selectedTable && (
        <ConfirmDialog
          title="Unir mesas"
          message={`La mesa ${tables.find((t) => t.id === joinTargetId)?.number} está ocupada. ¿Unir la cuenta de la mesa ${selectedTable.number} con esa? Se suman las rondas y los comensales.`}
          confirmLabel="Unir mesas"
          busy={moveBusy}
          onConfirm={() => { void doMoveTable(joinTargetId, true) }}
          onCancel={() => setJoinTargetId(null)}
        />
      )}
      {guestsPrompt && (() => {
        const t = tables.find((x) => x.id === guestsPrompt.tableId)
        if (!t) return null
        return (
          <GuestsDialog
            tableNumber={t.number}
            capacity={t.capacity}
            initial={guestsPrompt.mode === "edit" ? t.guests ?? undefined : undefined}
            busy={guestsBusy}
            onConfirm={(n) => { void handleGuestsConfirm(n) }}
            onCancel={() => setGuestsPrompt(null)}
          />
        )
      })()}
      {showCustomerSearch && (
        <CustomerSearch
          onSelect={(c) => { setCustomer(c); setShowCustomerSearch(false) }}
          onClose={() => setShowCustomerSearch(false)}
        />
      )}

      {toast && (
        <div className="toast-container">
          <div className={`toast ${toast.type}`} role={toast.type === "error" ? "alert" : "status"}>
            <span className="toast-message">{toast.message}</span>
            <button className="toast-close" onClick={() => setToast(null)}>✕</button>
          </div>
        </div>
      )}
    </>
  )
}


/** Impresora fiscal: se consulta hasta tener el resultado real del equipo. */
function ControllerResult({ doc }: { doc: FiscalDocumentSummary }) {
  const { state } = useAuth()
  const tenantId = state.status === "authenticated" ? state.tenantId : undefined
  const [live, setLive] = useState<ControllerDocument | null>(null)
  const active = !live || CONTROLLER_ACTIVE.has(live.status)
  useEffect(() => {
    if (!tenantId || !active) return
    let tries = 0
    const tick = () => {
      tries++
      void getControllerDocument(tenantId, doc.id).then(setLive).catch(() => undefined)
    }
    tick()
    const id = setInterval(() => {
      if (tries >= 100) clearInterval(id)
      else tick()
    }, 3000)
    return () => clearInterval(id)
  }, [tenantId, doc.id, active])
  const ok = live?.status === "confirmed"
  const bad = live && !active && !ok
  return (
    <div className={`invoice-result ${ok ? "authorized" : bad ? "rejected" : "pending"}`} role={bad ? "alert" : "status"}>
      {live ? controllerOutcomeText(live) : doc.message ?? "Enviado a la impresora fiscal de la caja"}
    </div>
  )
}

/** Resultado de la factura en la pantalla de venta completada (Fase 5). */
function InvoiceResults({ invoices }: { invoices?: FiscalDocumentSummary[] }) {
  if (!invoices || invoices.length === 0) return null
  return (
    <div className="invoice-results">
      {invoices.map((doc) => doc.channel === "controller" ? <ControllerResult key={doc.id} doc={doc} /> : (
        <div key={doc.id} className={`invoice-result ${doc.requestFailed ? "rejected" : doc.status}`} role={doc.requestFailed ? "alert" : undefined}>
          {doc.requestFailed
            ? `Comprobante no confirmado: ${doc.message}. La venta quedó cobrada.`
            : doc.status === "authorized"
            ? `${doc.label} · CAE ${doc.cae}`
            : doc.status === "rejected"
              ? `ARCA rechazó la factura: ${doc.message ?? "revisá los datos"}`
              : doc.status === "needs_review"
                ? `Factura en revisión: ${doc.message ?? "la resuelve un administrador en Facturación"}`
                : "Factura esperando a ARCA — se emite sola en cuanto responda"}
        </div>
      ))}
    </div>
  )
}
