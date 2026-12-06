import { useState, useEffect, useMemo, useSyncExternalStore, type CSSProperties } from "react"
import { BillingHoldOverlay, BILLING_HOLD_EVENT } from "./components/BillingHoldOverlay"
import { useLiveQuery } from "dexie-react-hooks"
import { useAuth } from "./hooks/useAuth"
import { db } from "./db/dexie"
import { AccessScreen } from "./components/Root/AccessScreen"
import { BootScreen } from "./components/Root/BootScreen"
import { SessionExpiredOverlay } from "./components/Root/SessionExpiredOverlay"
import { useIdleLock } from "./hooks/useIdleLock"
import { useFiscalRecoveryPulse } from "./hooks/useFiscalRecoveryPulse"
import { CounterDashboard } from "./components/Counter/CounterDashboard"
import { WaiterDashboard } from "./components/Waiter/WaiterDashboard"
import { FlotaWidget } from "./components/Flota/FlotaWidget"
import { SalesDashboard } from "./components/Sales/SalesDashboard"
import { SummaryDashboard } from "./components/Summary/SummaryDashboard"
import { FiscalDashboard } from "./components/Fiscal/FiscalDashboard"
import { ConfigDashboard } from "./components/Config/ConfigDashboard"
import { UserDashboard } from "./components/User/UserDashboard"
import { ClientsDashboard } from "./components/Customers/ClientsDashboard"
import { CashDashboard } from "./components/Cash/CashDashboard"
import { Header } from "./components/layout/Header"
import { Navigation } from "./components/layout/Navigation"
import { ContextPanel } from "./components/layout/ContextPanel"
import { UpdateBanner } from "./components/layout/UpdateBanner"
import { AppOrderBanner, OPEN_APP_ORDERS_EVENT } from "./components/layout/AppOrderBanner"
import { useAppOrderAlert } from "./hooks/useAppOrderAlert"
import { applyAppUpdate, isAppUpdateReady, subscribeAppUpdate } from "./services/app-update"
import { LayoutProvider, useLayout } from "./components/layout/LayoutContext"
import { PanelResizer, useContextPanelWidth } from "./components/layout/PanelResizer"
import { contextsForRole, findContext, posFeatures, roleLabel, type ContextId } from "./components/layout/contexts"
import type { SessionProfile } from "./services/auth-api"
import {
  startConnectivityMonitoring,
  stopConnectivityMonitoring,
  onReconnect,
} from "./services/connectivity"
import { flush } from "./services/event-queue"
import { startPosPolling, stopPosPolling } from "./services/polling"
import { startOfflineMonitor, stopOfflineMonitor } from "./services/offline/monitor"
import "./services/offline/kinds"
import { connectSocket, disconnectSocket, onSocketEvent } from "./services/socket-client"
import { handleTakeasyGOSale } from "./services/sync-cash"
import type { TakeasyGOSalePayload } from "./services/sync-cash"
import {
  acknowledgeCashSale,
  fetchFailedCashSaleEvents,
  fetchPendingOrders,
} from "./services/sync-api"
import {
  persistExternalOrder,
  updateExternalOrderStatus,
  cancelExternalOrder,
  cleanupPendingStatusUpdates,
} from "./services/external-orders"
import { playOrderNotification, installAudioUnlock } from "./services/notification-sound"
import type { Order } from "@takeasygo/types"
import "./styles/pos.css"
import { ManagerApprovalDialog } from "./components/shared/ManagerApprovalDialog"
import { PointWaitingDialog } from "./components/shared/PointWaitingDialog"
import { QrWaitingDialog } from "./components/shared/QrWaitingDialog"

function App() {
  // Cobro automático: bloqueo por falta de pago (423 billing_hold del server).
  const [billingHold, setBillingHold] = useState<string | null>(null)
  useEffect(() => {
    const onHold = (e: Event) => setBillingHold(String((e as CustomEvent).detail ?? "") || "La cuenta de este comercio está pausada por falta de pago.")
    window.addEventListener(BILLING_HOLD_EVENT, onHold)
    return () => window.removeEventListener(BILLING_HOLD_EVENT, onHold)
  }, [])

  const { state, login, logout } = useAuth()

  // Desbloquea el audio en el primer gesto del usuario (autoplay, §7.4).
  useEffect(() => installAudioUnlock(), [])
  const [activeContext, setActiveContext] = useState<ContextId>("counter")
  const updateReady = useSyncExternalStore(subscribeAppUpdate, isAppUpdateReady)
  // A6: se bloquea tras 10 min sin uso, solo con una sesión abierta en el shell.
  const idleLocked = useIdleLock(state.status === "authenticated" ? state.jwt?.accessToken : undefined, state.status === "authenticated")

  // Versión nueva sin sesión activa (login, carga o justo después de cerrar
  // sesión): se aplica sola. Con sesión activa se avisa (UpdateBanner).
  useEffect(() => {
    if (updateReady && state.status !== "authenticated") applyAppUpdate()
  }, [updateReady, state.status])

  useEffect(() => {
    if (state.status !== "authenticated" || !state.tenantId || !state.jwt) {
      return
    }

    // ── Celular del mozo (token handheld, rol waiter) ──────────────────────
    // Solo opera el Salón: polling de mesas y órdenes, sin caja (el server se
    // la niega) y sin socket (ventas de caja y pedidos externos no son suyos;
    // los estados de cocina le llegan por el polling de órdenes).
    if (decodeRole(state.jwt.accessToken) === "waiter") {
      startConnectivityMonitoring()
      startPosPolling(state.tenantId, { includeCash: false })
      void startOfflineMonitor(state.tenantId).catch((err) => console.warn("[offline] monitor:", err))
      return () => {
        stopConnectivityMonitoring()
        stopPosPolling()
        stopOfflineMonitor()
      }
    }

    startConnectivityMonitoring()

    // ── M6: diff-then-put de mesas/órdenes/cajas contra el SaaS ──
    // Sin esto cada terminal solo ve lo que ella misma escribió (D14).
    // El primer tick corre adentro de startPosPolling, sin esperar el intervalo.
    startPosPolling(state.tenantId)

    // ── POS offline (12/11): habilitación del equipo y envío de la cola ──
    void startOfflineMonitor(state.tenantId).catch((err) => console.warn("[offline] monitor:", err))

    // ── Connect socket at root level (CRITICAL) ──
    connectSocket(state.jwt.accessToken)

    // ── Disconnect socket on auth expiry ──
    const onAuthExpired = () => disconnectSocket()
    window.addEventListener("auth:expired", onAuthExpired)

    const unsubCashSale = onSocketEvent("cash_sale", (data: unknown) => {
      const payload = data as TakeasyGOSalePayload
      handleTakeasyGOSale(payload)
        .then((result) => {
          if (payload.eventId && state.jwt) {
            acknowledgeCashSale(payload.eventId, state.jwt.accessToken)
          }
          if (result.status !== "duplicate") {
            console.log(`[App] cash_sale ${result.status}:`, payload.orderId)
          }
        })
        .catch((err) => {
          console.error("[App] cash_sale processing failed:", err)
        })
    })

    // ── External order socket listeners (root level — always active) ──
    // These MUST be in App.tsx, not in the "Entrantes" view of the Counter,
    // because that view is unmounted when the user is on any other view.
    // If these listeners lived only in the view, orders and
    // status updates would be silently lost when the user is on Counter, Caja, etc.

    // Cleanup pending status updates from previous sessions (TTL 24h)
    cleanupPendingStatusUpdates().catch(() => {})

    // Fetch pending orders from SyncLayer on connect/reconnect
    fetchPendingOrders(state.jwt!.accessToken).then((pending) => {
      if (pending.length > 0) {
        pending.forEach((o) => {
          persistExternalOrder({
            orderId: o.orderId,
            tenantId: o.tenantId,
            source: "external",
            status: (o.status as Order["status"]) ?? "pending",
            externalStatus: (o.status as Order["externalStatus"]) ?? "awaiting_payment",
            paymentMethod: o.paymentMethod as Order["paymentMethod"],
            orderMode: o.orderMode,
            items: o.items as Order["items"],
            total: o.total,
            baseTotal: o.baseTotal,
            surchargeAmount: o.surchargeAmount,
            notes: o.notes,
            display: o.display,
            createdAt: o.createdAt ? new Date(o.createdAt) : undefined,
          }).catch(() => {})
        })

        // Reconcile: mirror terminal SaaS statuses to local status for existing records
        // This handles the case where POS was offline when delivery was completed
        // (e.g., delivery driver marked delivered in SaaS while POS was disconnected).
        // updateExternalOrderStatus has a monotony guard — stale events are discarded.
        pending.forEach((o) => {
          if (o.status === "delivered" || o.status === "cancelled") {
            updateExternalOrderStatus(o.orderId, o.tenantId, o.status as Order["externalStatus"]).catch(() => {})
          }
        })

        console.log(`[App] persisted ${pending.length} pending orders from SyncLayer`)
      }
    }).catch(() => {})

    const unsubOrderCreated = onSocketEvent("order:created", (data: unknown) => {
      const event = data as { orderId: string; items: unknown[]; total: number; baseTotal?: number; surchargeAmount?: number; source?: string; paymentMethod?: string; orderMode?: string; notes?: string; display?: Order["display"] }
      const orderSource = (event.source as Order["source"]) || "external"

      persistExternalOrder({
        orderId: event.orderId,
        tenantId: state.tenantId!,
        source: orderSource,
        status: "pending",
        // 2026-10-25: un pedido en efectivo ya nace CONFIRMADO en el SaaS (se
        // cobra al entregar); mostrarlo «esperando pago» era incorrecto.
        // Transferencia / MP esperan el pago hasta `order:confirmed`.
        externalStatus: event.paymentMethod === "cash" ? "confirmed" : "awaiting_payment",
        paymentMethod: event.paymentMethod as Order["paymentMethod"],
        orderMode: event.orderMode,
        items: event.items as Order["items"],
        total: event.total,
        baseTotal: event.baseTotal,
        surchargeAmount: event.surchargeAmount,
        notes: event.notes,
        display: event.display,
      }).then(() => {
        console.log(`[App] order:created persisted: ${event.orderId}`)
      }).catch((err) => {
        console.error("[App] order:created persist failed:", err)
      })

      playOrderNotification()
    })

    const unsubOrderConfirmed = onSocketEvent("order:confirmed", (data: unknown) => {
      const event = data as { orderId: string }
      updateExternalOrderStatus(event.orderId, state.tenantId!, "confirmed")
        .then(() => {
          console.log(`[App] order:confirmed persisted: ${event.orderId}`)
        })
        .catch(() => {})
    })

    const unsubOrderStatusUpdated = onSocketEvent("order:status_updated", (data: unknown) => {
      const event = data as { orderId: string; externalStatus: string }
      updateExternalOrderStatus(event.orderId, state.tenantId!, event.externalStatus as Order["externalStatus"])
        .catch(() => {})
    })

    const unsubOrderCancelled = onSocketEvent("order:cancelled", (data: unknown) => {
      const event = data as { orderId: string; reason?: string }
      // 2026-10-25: el «timeout offline» del Sync (10 min MP/efectivo, 24 h
      // transferencia) es de cuando el POS tenía que aceptar el pedido. Hoy
      // los pedidos de la App los gestiona el SaaS y nadie le avisa al Sync
      // que siguen vivos: ese timeout los borraba de «Pedidos App» aunque en
      // el SaaS estuvieran confirmados. Una cancelación real llega con otro
      // motivo (o como estado «cancelled») y se aplica siempre.
      if (event.reason === "offline_timeout") {
        console.info(`[App] order:cancelled por offline_timeout ignorado (lo gestiona el SaaS): ${event.orderId}`)
        return
      }
      cancelExternalOrder(event.orderId, state.tenantId!, event.reason)
        .then(() => {
          console.log(`[App] order:cancelled persisted: ${event.orderId}`)
        })
        .catch(() => {})
    })

    const unsubscribe = onReconnect(async () => {
      console.log("[App] reconnect detected, flushing events...")
      const result = await flush(state.tenantId!, state.jwt!.accessToken)
      if (result.synced > 0) {
        console.log(`[App] flushed ${result.synced} events`)
      }

      // ── Fetch pending orders from SyncLayer on reconnect ──
      fetchPendingOrders(state.jwt!.accessToken).then((pending) => {
        if (pending.length > 0) {
          pending.forEach((o) => {
            persistExternalOrder({
              orderId: o.orderId,
              tenantId: o.tenantId,
              source: "external",
              status: (o.status as Order["status"]) ?? "pending",
              externalStatus: (o.status as Order["externalStatus"]) ?? "awaiting_payment",
              paymentMethod: o.paymentMethod as Order["paymentMethod"],
              orderMode: o.orderMode,
              items: o.items as Order["items"],
              total: o.total,
              baseTotal: o.baseTotal,
              surchargeAmount: o.surchargeAmount,
              notes: o.notes,
              display: o.display,
              createdAt: o.createdAt ? new Date(o.createdAt) : undefined,
            }).catch(() => {})
          })

          // Reconcile terminal SaaS statuses (delivery completed while offline)
          pending.forEach((o) => {
            if (o.status === "delivered" || o.status === "cancelled") {
              updateExternalOrderStatus(o.orderId, o.tenantId, o.status as Order["externalStatus"]).catch(() => {})
            }
          })

          console.log(`[App] reconnected: persisted ${pending.length} pending orders`)
        }
      }).catch(() => {})

      // ── Fetch eventos fallidos del Sync Layer ──────────────────────
      // Cuando el Hub reconecta, busca eventos que el Sync Layer no
      // pudo entregar (status: "failed") y los muestra en Pendientes
      // para que el manager los asigne manualmente.
      const failedEvents = await fetchFailedCashSaleEvents(
        state.jwt!.accessToken
      )
      if (failedEvents.length > 0) {
        // Ya están expuestos: Caja → "Pendientes" los lista con badge y botón
        // de reintento (CashDashboard → retryCashSaleEvent).
        console.warn(`[App] ${failedEvents.length} failed cash sale events found (ver Caja → Pendientes)`)
      }
    })

    return () => {
      window.removeEventListener("auth:expired", onAuthExpired)
      unsubCashSale()
      unsubOrderCreated()
      unsubOrderConfirmed()
      unsubOrderStatusUpdated()
      unsubOrderCancelled()
      unsubscribe()
      stopConnectivityMonitoring()
      stopPosPolling()
      stopOfflineMonitor()
      disconnectSocket()
    }
  }, [state.status, state.tenantId, state.jwt])

  // ── Root del POS (obs. UX 25/10 — pos-root-interface.html) ──────────────
  // R0 arranque mientras se restaura la sesión.
  if (state.status === "loading" && state.phase !== "login") {
    return <BootScreen />
  }

  // R1/R2/R3 acceso. Sigue montado mientras valida (phase "login"): no se
  // pierde lo tipeado ni el paso (local elegido) si el login final falla.
  if (state.status === "login" || state.status === "error" || state.status === "loading") {
    return (
      <AccessScreen
        onLogin={login}
        errorInfo={state.status === "error" ? state.errorInfo : undefined}
        busy={state.status === "loading"}
      />
    )
  }

  // Shell. Con la sesión vencida (R6) el shell NO se desmonta: queda inerte
  // bajo el overlay y, al reingresar, todo sigue exactamente donde estaba.
  const expired = state.status === "expired"
  // Auditoría 30/10 (A6): bloqueo por inactividad, mismo overlay, sesión viva.
  const locked = idleLocked && !expired
  const covered = expired || locked
  return (
    <LayoutProvider>
      {billingHold && <BillingHoldOverlay message={billingHold} />}
      <div className="root-shell-wrap" inert={covered || billingHold ? true : undefined} aria-hidden={covered || billingHold ? true : undefined}>
        <AppShell
          tenantId={state.tenantId}
          profile={state.jwt?.profile}
          tokenRole={decodeRole(state.jwt?.accessToken)}
          activeContext={activeContext}
          setActiveContext={setActiveContext}
          logout={logout}
        />
      </div>
      {covered && (
        <SessionExpiredOverlay
          state={state}
          where={findContext(activeContext).title}
          onLogin={login}
          onLogout={() => { void logout() }}
          variant={locked ? "locked" : "expired"}
        />
      )}
      {updateReady && !covered && <UpdateBanner />}
    </LayoutProvider>
  )
}

/** Rol del token (fallback si el Sync todavía no devuelve `profile`). Solo para la UI. */
function decodeRole(token: string | undefined): string | undefined {
  if (!token) return undefined
  try {
    const payload = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")))
    return typeof payload.role === "string" ? payload.role : undefined
  } catch {
    return undefined
  }
}

function AppShell({
  tenantId,
  profile,
  tokenRole,
  activeContext,
  setActiveContext,
  logout,
}: {
  tenantId?: string
  profile?: SessionProfile
  tokenRole?: string
  activeContext: ContextId
  setActiveContext: (ctx: ContextId) => void
  logout: () => void
}) {
  const { sidebarCollapsed, panelHidden } = useLayout()
  // Obs. UX 25/10: ancho del panel de detalle regulable (como VS Code).
  const panelWidth = useContextPanelWidth()
  const role = profile?.role ?? tokenRole
  // Orden 31/10 (P1.3): emite las facturas pendientes aunque nadie mire Facturación.
  useFiscalRecoveryPulse(tenantId, role)
  const modules = profile?.modules
  const features = useMemo(() => posFeatures(modules), [modules])
  const contexts = useMemo(() => contextsForRole(role, modules), [role, modules])

  // Un rol que perdió acceso al contexto activo vuelve al primero permitido.
  const current = contexts.some((c) => c.id === activeContext)
    ? findContext(activeContext)
    : contexts[0]

  // Badge de trabajo pendiente: pedidos externos sin integrar (Entrantes vive
  // dentro de Counter). Reconocimiento > memoria (Axioma 03).
  const pendingIncoming = useLiveQuery(
    () => (tenantId
      ? db.orders
          .where("tenantId")
          .equals(tenantId)
          .and((o) => o.source === "external" && !o.integratedAt && o.status !== "cancelled" && o.status !== "delivered")
          .count()
      : 0),
    [tenantId]
  ) ?? 0

  // Obs. UX 30/10: los pedidos de la App avisan en cualquier pantalla (sonido
  // que insiste, aviso arriba, badges que parpadean) para quien los atiende.
  const handlesAppOrders = contexts.some((c) => c.id === "counter")
  const appAlert = useAppOrderAlert(tenantId, handlesAppOrders)
  const openAppOrders = () => {
    setActiveContext("counter")
    appAlert.dismiss()
    // Counter puede estar montándose: el pedido de vista va después del render.
    window.setTimeout(() => window.dispatchEvent(new CustomEvent(OPEN_APP_ORDERS_EVENT)), 0)
  }

  return (
    // .ros-frame lleva el zoom de la interfaz y es el contenedor `app` de las
    // container queries: los breakpoints miden el espacio real del POS (pantalla
    // ÷ zoom), no el ancho físico. Auditoría responsive 08/11.
    <div className="ros-frame">
    <div
      className={`ros-app${sidebarCollapsed ? " sidebar-collapsed" : ""}${panelHidden ? " panel-hidden" : ""}`}
      style={panelWidth.width !== null ? ({ "--context-panel-width": `${panelWidth.width}px` } as CSSProperties) : undefined}
    >
      <Header
        tenantName={profile?.tenantName ?? ""}
        locationName={profile?.locationName}
        userName={profile?.userName ?? ""}
        roleLabel={roleLabel(role)}
        contextTitle={current.title}
        showSaasLink={role !== "waiter"}
      />

      <Navigation
        tenantName={profile?.tenantName ?? ""}
        locationName={profile?.locationName}
        items={contexts}
        activeId={current.id}
        badges={{ counter: pendingIncoming }}
        alerts={{ counter: appAlert.pending > 0 }}
        onSelect={(id) => setActiveContext(id as ContextId)}
        onLogout={logout}
      />

      <main className="workspace" aria-label={current.title}>
        {/* key: si cambian los módulos del rubro (otra sesión), el Counter
            arranca de nuevo en su vista inicial (Salón o Mostrador). */}
        {current.id === "counter" && <CounterDashboard key={`${features.dineIn}-${features.reservations}`} role={role} features={features} />}
        {current.id === "waiter" && <WaiterDashboard role={role} />}
        {current.id === "flota" && <FlotaWidget />}
        {current.id === "caja" && <CashDashboard role={role} />}
        {current.id === "ventas" && <SalesDashboard />}
        {current.id === "resumen" && <SummaryDashboard />}
        {current.id === "facturacion" && <FiscalDashboard />}
        {current.id === "config" && <ConfigDashboard role={role} />}
        {current.id === "usuario" && <UserDashboard role={role} />}
        {current.id === "clientes" && <ClientsDashboard />}
      </main>

      <ContextPanel
        empty={current.empty}
        resizer={<PanelResizer width={panelWidth.width} onChange={panelWidth.setWidth} />}
      />
      {appAlert.latest && (
        <AppOrderBanner order={appAlert.latest} pending={appAlert.pending} onOpen={openAppOrders} onDismiss={appAlert.dismiss} />
      )}
      {/* PIN del encargado: aparece solo cuando una operación lo pide. */}
      <ManagerApprovalDialog />
      {/* Cobro en el posnet MercadoPago Point (Fase 6). */}
      <PointWaitingDialog />
      <QrWaitingDialog />
    </div>
    </div>
  )
}

export default App
