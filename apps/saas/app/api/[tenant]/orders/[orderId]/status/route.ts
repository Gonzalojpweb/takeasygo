import { connectDB } from '@/lib/mongoose'
import { stripRapiboyPrivate } from '@/lib/rapiboy/visibility'
import Order from '@/models/Order'
import Tenant from '@/models/Tenant'
import { rapiboyCustomerPrice } from '@/lib/delivery/quote-token'
import Location from '@/models/Location'
import PushSubscription from '@/models/PushSubscription'
import DeliveryPushSubscription from '@/models/DeliveryPushSubscription'
import HiddenRewardClaim from '@/models/HiddenRewardClaim'
import SystemAnnouncement from '@/models/SystemAnnouncement'
import { finalizeHiddenRewardClaims } from '@/lib/hidden-rewards'
import { revertRewardRedemptions } from '@/lib/loyalty'
import { NextRequest, NextResponse } from 'next/server'
import { requireAuth, getSessionUser } from '@/lib/apiAuth'
import { enforcePermissionForRequest } from '@/lib/rbac'
import { logAudit } from '@/lib/audit'
import { triggerBackgroundAdjustment } from '@/lib/hooks/useEstimatedTimeAdjustment'
import { addPointsFromOrder } from '@/lib/loyalty'
import { syncReferralsForOrder } from '@/lib/referrals'
import { cotizarEnvio, isRapiboyEnabled, recotizarParaReady } from '@/lib/delivery/cotizar'
import { cancelarViaje, RAPIBOY_MOTIVO } from '@/lib/rapiboy/client'
import { buildTripParams, createTripForOrder, notifyRapiboyFallback, rapiboyConfigFromLocation, rapiboySnapshot, recordCreatedTrip } from '@/lib/rapiboy/trips'
import { maybeNotifySyncLayerStatus } from '@/lib/order-side-effects'
import { generateRatingToken } from '@/lib/rating-token'
import { captureOrderStatusChanged } from '@/lib/events'
import { resolveOrderAlerts } from '@/lib/compliance-alerts'
import { incrementCommissionBalance, revertCommissionBalance } from '@/lib/commission-balance'
import { allowedTransitionsFrom } from '@/lib/order-transitions'
import { matchesInternalSecret } from '@/lib/internal-secret'
import { claimCheckoutRedemptionsForOrder } from '@/lib/store-redemptions'
import webpush from 'web-push'
import { runAfterResponse } from '@/lib/after-response'

try {
  webpush.setVapidDetails(
    'mailto:clickandthink1@gmail.com',
    process.env.VAPID_PUBLIC_KEY!,
    process.env.VAPID_PRIVATE_KEY!
  )
} catch {
  // Sin VAPID en el ambiente: Next importa todas las rutas al build y
  // setVapidDetails revienta sin claves — no debe romper el build.
}

// Mapeo de status → campo de timestamp (para analytics de TPP)
const STATUS_TIMESTAMP: Record<string, keyof import('@/models/Order').IStatusTimestamps> = {
  confirmed: 'confirmedAt',
  preparing: 'preparingAt',
  ready:     'readyAt',
  en_ruta:   'enRutaAt',
  arrived:   'arrivedAt',
  delivered: 'deliveredAt',
  cancelled: 'cancelledAt',
}

/** Check if request uses internal secret auth (SyncLayer → SaaS) */
function isInternalAuth(request: NextRequest): boolean {
  // Acepta SYNC_LAYER_SECRET o INTERNAL_API_SECRET (ambos nombres conviven).
  return matchesInternalSecret(request.headers.get('x-internal-secret'))
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ tenant: string; orderId: string }> }
) {
  try {
    const { tenant: tenantSlug, orderId } = await params
    await connectDB()

    const tenant = await Tenant.findOne({ slug: tenantSlug, isActive: true })
    if (!tenant) {
      return NextResponse.json({ error: 'Tenant no encontrado' }, { status: 404 })
    }

    // Support both JWT auth (admin) and internal secret auth (SyncLayer)
    if (!isInternalAuth(request)) {
      const authError = await requireAuth(request, tenant._id.toString())
      if (authError) return authError
      const permError = await enforcePermissionForRequest(request, {
        tenant,
        tenantId: tenant._id.toString(),
        permission: 'orders.write',
      })
      if (permError) return permError
    }

    const { status, printKitchen } = await request.json()

    const order = await Order.findOne({ _id: orderId, tenantId: tenant._id })
    if (!order) {
      return NextResponse.json({ error: 'Orden no encontrada' }, { status: 404 })
    }

    // ── Aislamiento por sede ──────────────────────────────────────────────
    // Un usuario con assignedLocations no puede cambiar estados de pedidos
    // de otras sedes (el SyncLayer/POS entra por internal secret y queda
    // exento, igual que los guards de transición). Mismo criterio que el GET
    // de /orders/[orderId]: scoped no-admin → 404 (no filtrar existencia).
    if (!isInternalAuth(request)) {
      const sessionUser = await getSessionUser(request)
      if (
        sessionUser &&
        sessionUser.role !== 'admin' &&
        sessionUser.role !== 'superadmin'
      ) {
        const locs = sessionUser.assignedLocations ?? []
        if (locs.length > 0 && !locs.includes(order.locationId?.toString())) {
          return NextResponse.json({ error: 'Orden no encontrada' }, { status: 404 })
        }
      }
    }

    // ── POS integration guard ──────────────────────────────────────────────
    // Si POS está activo y la orden fue sincronizada con éxito, el estado
    // solo se actualiza via webhooks del POS para evitar conflictos.
    if (
      !isInternalAuth(request) &&
      tenant.posIntegration?.enabled &&
      tenant.posIntegration.provider !== 'none' &&
      order.posSync?.status === 'synced'
    ) {
      return NextResponse.json(
        { error: 'La integración POS está activa. El estado de la orden se actualiza automáticamente desde el POS.' },
        { status: 409 }
      )
    }

    const allowedTransitions = allowedTransitionsFrom(order.status)
    if (!isInternalAuth(request) && !allowedTransitions.includes(status)) {
      return NextResponse.json(
        { error: `No se puede pasar de "${order.status}" a "${status}"` },
        { status: 400 }
      )
    }

    // ── Terminal guard (solo interno) ──────────────────────────────────────
    // El SyncLayer reenvía estados del POS con X-Internal-Secret y ese camino
    // salta el grafo a propósito (catch-up cuando el SaaS quedó atrás). Pero
    // un cancelled/delivered del SaaS es terminal: si el POS todavía tiene el
    // pedido activo y avanza, aceptar otro estado lo resucita (venta fantasma
    // al cobrar, estados que mienten). El mismo status sigue permitido para
    // que el reenvío idempotente no se rompa.
    if (
      isInternalAuth(request) &&
      (order.status === 'cancelled' || order.status === 'delivered') &&
      status !== order.status
    ) {
      return NextResponse.json(
        { error: `El pedido está en estado terminal "${order.status}" y no puede pasar a "${status}"` },
        { status: 409 }
      )
    }

    const previousStatus = order.status
    order.status = status

    // Cobro en efectivo: pending → approved SOLO al entregar. La venta en caja
    // se registra en el mismo momento (post-save), así caja y estado de pago
    // cambian juntos. La salvaguarda NO aplica a otros estados: preparando o
    // listo todavía no es cobro (y un pedido cancelado nunca debe quedar
    // approved — eso dejaba venta fantasma en los reportes).
    let cashSaleToRegister = false
    if (
      status === 'delivered' &&
      order.payment?.method === 'cash' &&
      order.payment.status === 'pending'
    ) {
      order.payment.status = 'approved'
      cashSaleToRegister = true
    }

    // Motivo si Rapiboy no tomó el envío al pasar a «Listo» (se avisa al local tras guardar).
    let rapiboyFallbackReason: string | null = null
    if (status === 'ready' && order.orderMode === 'delivery') {
      // Verificar si Rapiboy está habilitado para esta sede
      const location = await Location.findById(order.locationId)
        .select('name phone deliveryConfig rapiboyConfig geo address')
        .lean()

      const rapiboyEnabled = isRapiboyEnabled(location?.rapiboyConfig)

      const rapiboyCfg = location ? rapiboyConfigFromLocation(location as any) : null
      const tripParams = rapiboyCfg && location ? buildTripParams(order, location as any) : null

      if (rapiboyEnabled && rapiboyCfg && tripParams) {
        // ── Rapiboy: re-cotizar + decidir acción ──
        // Crear el viaje requiere una cotización vigente (3 min) con las MISMAS
        // coordenadas: por eso se cotiza acá mismo, justo antes de crear.
        try {
          const { origen, destino } = tripParams

          // ── CASO A: El pedido ya fue cotizado en checkout (tiene checkoutCost) ──
          const hasCheckoutQuote = order.deliveryProvider?.rapiboy?.checkoutCost
            && order.deliveryProvider.rapiboy.checkoutCost > 0
            && order.deliveryProvider.type === 'rapiboy'

          if (hasCheckoutQuote) {
            const recotizacion = await recotizarParaReady({
              origen,
              destino,
              rapiboyConfig: {
                ...rapiboyCfg,
                enabled: true,
                margen: location!.rapiboyConfig!.margen ?? 0,
              },
              checkoutCost: order.deliveryProvider!.rapiboy!.checkoutCost,
              transferBuffer: order.deliveryProvider!.rapiboy!.transferBuffer ?? 0,
              paymentMethod: order.payment?.method ?? 'mercadopago',
              paidByCustomer: order.deliveryCost || undefined,
            })

            if (recotizacion.action === 'create_trip') {
              const viaje = await createTripForOrder(order, tripParams, rapiboyCfg)
              if (viaje) {
                // 30/11/2026: TakeasyGO le paga el viaje a Rapiboy. Su parte del
                // envío quedó fijada en el checkout (payment.deliveryPlatformFeeAmount);
                // lo que sobra después de pagar el viaje real es resultado de
                // TakeasyGO. Se registra solo para el desglose del superadmin.
                const tgoDeliveryFee = order.payment?.deliveryPlatformFeeAmount ?? 0
                const finalSurplus = Math.max(0, tgoDeliveryFee - recotizacion.newCost)
                const r = order.deliveryProvider!.rapiboy!
                r.quotedCost = recotizacion.newCost
                r.chargedToCustomer = recotizacion.chargedToCustomer
                r.environment = rapiboyCfg.environment
                r.quoteStatus = 'none'
                r.pendingQuoteCost = 0
                r.pendingQuoteTimestamp = null
                recordCreatedTrip(order, viaje)

                if (order.payment) order.payment.rapiboySurplus = finalSurplus
                console.log(`[status] Rapiboy trip created for order ${orderId}: ${viaje.tripId} (surplus: ${finalSurplus})`)
              }
            } else {
              // ── CASO B: Precio subió, notificar al cliente ──
              order.deliveryProvider!.rapiboy!.quoteStatus = 'pending_customer_accept'
              order.deliveryProvider!.rapiboy!.pendingQuoteCost = recotizacion.newCost
              // Lo que ve el cliente: el envío nuevo con todo incluido (nunca el precio de Rapiboy).
              const newCustomerCost = rapiboyCustomerPrice(recotizacion.newCost, location!.rapiboyConfig as any)
              order.deliveryProvider!.rapiboy!.pendingQuoteCustomerCost = newCustomerCost
              order.deliveryProvider!.rapiboy!.pendingQuoteTimestamp = new Date()

              console.log(`[status] Rapiboy price increased for order ${orderId}: ${recotizacion.chargedToCustomer} → ${recotizacion.newCost}, notifying client`)

              // Notificar al cliente via push
              if ((order as any).clientToken) {
                try {
                  const sub = await PushSubscription.findOne({ clientToken: (order as any).clientToken })
                  if (sub) {
                    await webpush.sendNotification(
                      { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
                      JSON.stringify({
                        title: '🔄 Costo de envío actualizado',
                        body: `Tu envío de $${(recotizacion.chargedToCustomer / 100).toFixed(0)} pasó a $${(newCustomerCost / 100).toFixed(0)}. Abrí el link para aceptar o rechazar.`,
                        icon: '/tgoicon-192.png',
                        badge: '/tgoicon-192.png',
                        url: `/${tenantSlug}/tracking/${order.orderNumber}`,
                        tag: `order-${orderId}`,
                        orderId,
                      })
                    )
                  }
                } catch (pushErr: any) {
                  if (pushErr?.statusCode === 410) {
                    await PushSubscription.deleteOne({ clientToken: (order as any).clientToken })
                  }
                  console.warn('[push] Error notifying rapiboy price change:', pushErr?.message)
                }
              }
            }
          } else {
            // ── CASO C: No tiene checkoutCost (pedido anterior al sistema de cotización) ──
            const cotizacion = await cotizarEnvio({
              origen,
              destino,
              distanciaKm: order.deliveryDistance || 0,
              deliveryConfig: location!.deliveryConfig as any,
              rapiboyConfig: {
                ...rapiboyCfg,
                enabled: true,
                margen: location!.rapiboyConfig!.margen ?? 0,
              },
            })

            if (cotizacion.provider === 'rapiboy' && !cotizacion.fallback) {
              const charged = order.deliveryCost || cotizacion.costoAlCliente
              order.deliveryProvider = {
                type: 'rapiboy',
                rapiboy: {
                  tripId: '',
                  trackingId: '',
                  trackingUrl: '',
                  quotedCost: cotizacion.costoRealRapiboy,
                  chargedToCustomer: charged,
                  margin: charged - cotizacion.costoRealRapiboy,
                  environment: rapiboyCfg.environment,
                  checkoutCost: 0,
                  checkoutQuoteTimestamp: null,
                  transferBuffer: 0,
                  quoteStatus: 'none',
                  pendingQuoteCost: 0,
                  pendingQuoteTimestamp: null,
                },
              }
              const viaje = await createTripForOrder(order, tripParams, rapiboyCfg)
              if (viaje) recordCreatedTrip(order, viaje)
              console.log(`[status] Rapiboy trip created for order ${orderId}: ${viaje?.tripId}`)
            } else {
              // Franja fija (distancia dentro de maxRangeKm, o Rapiboy no disponible)
              order.deliveryProvider = { type: 'own' }
              const customerCode = String(Math.floor(100000 + Math.random() * 900000))
              order.deliveryConfirmation = {
                customerCode: { code: customerCode, expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000) },
                deliveryPersonId: null, deliveryPersonName: null, status: 'pending',
                arrivalLat: null, arrivalLng: null, arrivalAt: null, completedAt: null,
              }
            }
          }
        } catch (rapiboyErr: any) {
          console.error(`[status] Rapiboy error for order ${orderId}:`, rapiboyErr?.message, rapiboyErr?.apiMessage ?? '')
          // Fallback: reparto propio. 26/11/2026: se conserva la cotización de
          // Rapiboy (antes se borraba), se deja el motivo y se avisa al local
          // (antes quedaba en reparto propio sin que nadie se enterara).
          const fallbackReason = rapiboyErr?.apiMessage || (rapiboyErr?.isUncertain ? 'Rapiboy no respondió' : 'error al pedir el viaje')
          const prevRapiboy = rapiboySnapshot(order)
          order.deliveryProvider = {
            type: 'own',
            ...(prevRapiboy ? { rapiboy: { ...prevRapiboy, fallbackAt: new Date(), fallbackReason } } : {}),
          } as any
          rapiboyFallbackReason = fallbackReason
          // 30/11/2026: el envío lo hace el comercio → la parte del envío que
          // era de TakeasyGO (para pagarle a Rapiboy) vuelve al comercio. En
          // transferencia/efectivo se descuenta del saldo semanal; en Mercado
          // Pago el split ya se cobró y queda a devolver (desglose superadmin).
          const tgoShare = order.payment?.deliveryPlatformFeeAmount ?? 0
          const payMethod = order.payment?.method
          if (tgoShare > 0 && order.payment && (payMethod === 'transfer' || payMethod === 'cash')) {
            order.payment.platformFeeAmount = Math.max(0, (order.payment.platformFeeAmount ?? 0) - tgoShare)
            if (order.payment.platformFeeCustomerAmount != null) {
              order.payment.platformFeeCustomerAmount = Math.max(0, order.payment.platformFeeCustomerAmount - tgoShare)
            }
            order.payment.deliveryPlatformFeeAmount = 0
            if (order.payment.commissionBalanceAdded) {
              await Tenant.updateOne({ _id: tenant._id }, { $inc: { 'commissionBalance.transfer': -tgoShare } })
            }
          }
          const customerCode = String(Math.floor(100000 + Math.random() * 900000))
          order.deliveryConfirmation = {
            customerCode: { code: customerCode, expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000) },
            deliveryPersonId: null, deliveryPersonName: null, status: 'pending',
            arrivalLat: null, arrivalLng: null, arrivalAt: null, completedAt: null,
          }
        }

        // NO enviar push a repartidores propios si se usó Rapiboy
      } else {
        // ── Flujo actual: franja fija + push a repartidores ──
        // 26/11/2026: si el pedido se cobró con envío de Rapiboy pero no se
        // puede pedir el viaje (sin credenciales o sin coordenadas), se
        // conserva la cotización y se avisa al local en vez de pasar en silencio.
        const quotedWithRapiboy = order.deliveryProvider?.type === 'rapiboy'
        if (quotedWithRapiboy) {
          rapiboyFallbackReason = !rapiboyEnabled
            ? 'Rapiboy está desactivado en la sede'
            : !rapiboyCfg ? 'la sede no tiene credenciales de Rapiboy' : 'la sede o la dirección del cliente no tienen ubicación en el mapa'
        }
        const prevRapiboy = rapiboyFallbackReason ? rapiboySnapshot(order) : null
        order.deliveryProvider = (prevRapiboy
          ? { type: 'own', rapiboy: { ...prevRapiboy, fallbackAt: new Date(), fallbackReason: rapiboyFallbackReason } }
          : { type: 'own' }) as any
        const customerCode = String(Math.floor(100000 + Math.random() * 900000))
        order.deliveryConfirmation = {
          customerCode: {
            code: customerCode,
            expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000), // 2h validez
          },
          deliveryPersonId: null,
          deliveryPersonName: null,
          status: 'pending',
          arrivalLat: null,
          arrivalLng: null,
          arrivalAt: null,
          completedAt: null,
        }
      }
    }

    if (status === 'confirmed') {
      // Calcular estimatedReadyAt = confirmedAt + estimatedPickupTime de la sede (línea base ICO)
      // customerEstimatedReadyAt suma la demora informada para el modo específico (solo UX, no afecta ICO)
      const location = await Location.findById(order.locationId)
        .select('settings.estimatedPickupTime settings.delayAnnouncement')
        .lean<{ settings: { estimatedPickupTime: number; delayAnnouncement?: Record<string, { enabled: boolean; extraMinutes: number } | undefined> } }>()
      const baseTime = location?.settings?.estimatedPickupTime ?? 20
      const modeKey = order.orderMode as string
      const modeDelay = location?.settings?.delayAnnouncement?.[modeKey]
      const delayExtra = modeDelay?.enabled ? (modeDelay.extraMinutes ?? 0) : 0
      const pickupMs = baseTime * 60_000
      const customerPickupMs = (baseTime + delayExtra) * 60_000
      const confirmedAt = new Date()
      order.statusTimestamps.confirmedAt = confirmedAt
      order.statusTimestamps.estimatedReadyAt = new Date(confirmedAt.getTime() + pickupMs)
      order.statusTimestamps.customerEstimatedReadyAt = new Date(confirmedAt.getTime() + customerPickupMs)
    } else {
      // Registrar timestamp del cambio de estado para cálculo de TPP y Score Operativo
      const tsField = STATUS_TIMESTAMP[status]
      if (tsField) {
        order.statusTimestamps[tsField] = new Date()
      }
      if (status === 'cancelled') {
        order.cancelledBy = 'admin'

        // Reconciliación: revertir commissionBalance si se incrementó (idempotente vía flag)
        await revertCommissionBalance(order._id, tenant._id, order.payment?.platformFeeAmount || 0)

        // Revertir reward redemptions (loyalty points, store stock)
        await revertRewardRedemptions(order, tenant)

        // Programa de referidos: si este pedido había cumplido un paso, se revierte.
        runAfterResponse('referidos (cancelado)', () => syncReferralsForOrder(order))

        // Marcar payment.status como cancelled:
        //  - approved (cobrado de verdad) → cancelled en cualquier método.
        //  - pending + efectivo → cancelled: el cobro nunca se concretó y el
        //    pedido está cancelado; dejarlo "pending" sería mentir (y la
        //    salvaguarda de delivered ya no puede alcanzarlo).
        if (
          order.payment?.status === 'approved' ||
          (order.payment?.method === 'cash' && order.payment?.status === 'pending')
        ) {
          order.payment.status = 'cancelled'
        }

        // SystemAnnouncement in-app: aviso para admins del tenant (el cliente
        // ve el cambio de estado en su tracking, este anuncio no tiene UI cliente)
        const orderNumber = order.orderNumber || orderId
        const customerName = order.customer?.name || 'Cliente'
        await SystemAnnouncement.create({
          title: `Pedido #${orderNumber} cancelado por el restaurante`,
          content: `Se canceló el pedido #${orderNumber} de ${customerName} desde el panel. Verificá el detalle en el panel de pedidos.`,
          type: 'alert',
          status: 'published',
          publishedAt: new Date(),
          targetPlans: [],
          targetTenantIds: [tenant._id],
          readBy: [],
          acceptances: [],
          requiresConsent: false,
          expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        })

        // Cancelar viaje Rapiboy si existe
        if (order.deliveryProvider?.type === 'rapiboy' && order.deliveryProvider.rapiboy?.tripId) {
          try {
            const rapiboyLoc = await Location.findById(order.locationId)
              .select('rapiboyConfig')
              .lean()
            if (rapiboyLoc?.rapiboyConfig?.enabled) {
              await cancelarViaje(
                order.deliveryProvider.rapiboy.tripId,
                RAPIBOY_MOTIVO.Otro, // el 1 del catálogo es «FueraAreaCobertura»
                {
                  apiToken: rapiboyLoc.rapiboyConfig.apiToken,
                  environment: rapiboyLoc.rapiboyConfig.environment as 'production' | 'uat',
                  codigoPlataforma: rapiboyLoc.rapiboyConfig.codigoPlataforma,
                }
              )
              console.log(`[status] Rapiboy trip cancelled for order ${orderId}`)
            }
          } catch (err) {
            console.error('[status] Error cancelling Rapiboy trip:', err)
          }
        }
      }
    }

    // ── Impresión en cocina diferida (pedidos en efectivo) ──────────────────
    // Al confirmarse el pedido cash solo imprimió en la BARRA; el flag
    // kitchenPrintDeferred queda pendiente. Se resuelve ANTES del save para
    // que el flag limpio (y los jobs nuevos, si aplica) viajen en el mismo.
    //   - confirmed → preparing: decide el cajero (printKitchen del modal);
    //     default true para rutas sin UI (POS / internal) — nunca dejar a
    //     cocina sin comanda por un header que no mandó nadie.
    //   - cancelled: no imprimir nada, solo limpiar el flag huérfano.
    if (status === 'cancelled') {
      const { settleDeferredKitchenPrint } = await import('@/lib/printing')
      await settleDeferredKitchenPrint(order, { print: false })
    } else if (status === 'preparing' && previousStatus === 'confirmed') {
      const { settleDeferredKitchenPrint } = await import('@/lib/printing')
      await settleDeferredKitchenPrint(order, { print: printKitchen !== false })
    }

    await order.save()
    // 26/11/2026: Rapiboy no tomó el envío → aviso al local (antes era silencioso).
    if (rapiboyFallbackReason) await notifyRapiboyFallback(order, rapiboyFallbackReason)

    // Inventario: una cancelación devuelve los insumos ya descontados. (La
    // confirmación la registra onOrderConfirmed.) Idempotente, nunca bloquea.
    if (status === 'cancelled') {
      const { syncOrderConsumptionSafe } = await import('@/lib/inventory/sales')
      await syncOrderConsumptionSafe(order.toObject())
      // Fase 6: si el pedido estaba facturado, nota de crédito (nunca lanza).
      const { creditNoteForCancelledOrder } = await import('@/lib/fiscal/online')
      await creditNoteForCancelledOrder(order._id.toString())
    }

    // Compliance: cerrar las alertas SLA cuyo objetivo este movimiento ya cumplió
    // (no bloqueante: /compliance/status igual las sanea en cada lectura).
    resolveOrderAlerts(order._id, status)
      .catch((err) => console.error('[status] compliance resolve error (non-blocking):', err))

    // M3: Track order status change (MongoDB)
    captureOrderStatusChanged({
      orderId: order._id.toString(),
      previousStatus,
      newStatus: status,
      phoneHash: order.customerPhoneHash || order.customer?.phoneHash || '',
    })

    // ── Acumular comisión por transferencia en balance del tenant ──────
    // Idempotente: el flag payment.commissionBalanceAdded garantiza 1 solo incremento por orden.
    // Solo si payment.status === 'approved' (consistente con la query de Pendiente Período).
    // Nota: platformFeeAmount es 0 para órdenes takeaway (solo delivery genera comisión).
    if (
      status === 'confirmed' &&
      previousStatus !== 'confirmed' &&
      order.payment?.method === 'transfer' &&
      order.payment?.status === 'approved'
    ) {
      await incrementCommissionBalance(order._id, tenant._id, order.payment?.platformFeeAmount || 0)
    }

    // ── Hidden Rewards: consumir claims al confirmar la orden (idempotente) ──
    if (status === 'confirmed' && previousStatus !== 'confirmed') {
      await finalizeHiddenRewardClaims(order._id, order.customerPhoneHash).catch(() => {})
      const { onOrderConfirmed } = await import('@/lib/printing')
      runAfterResponse('onOrderConfirmed', () => onOrderConfirmed(order))

      // checkout_completed (gate becameCompleted sobre previousStatus +
      // dedup atómico por orderId — criterio único en lib/events-server.ts)
      const { captureCheckoutCompletedFromOrder } = await import('@/lib/events-server')
      await captureCheckoutCompletedFromOrder(order, tenant._id, previousStatus).catch((err) =>
        console.error('[status] checkout_completed event error:', err)
      )
    }

    // ── Notify SyncLayer of status change (so POS receives order:status_updated)
    // Puerta única (maybeNotifySyncLayerStatus): tenant con POS habilitado y
    // orden no creada por el POS (esas no existen en SyncLayer). skipForward
    // en el notify evita el loop SaaS → Sync → SaaS.
    maybeNotifySyncLayerStatus({ order, tenant })

    // ── Push notification al cliente cuando el pedido está listo ──────────────
    if (status === 'ready' && (order as any).clientToken) {
      try {
        const sub = await PushSubscription.findOne({ clientToken: (order as any).clientToken })
        if (sub) {
          const isDelivery = order.orderMode === 'delivery'
          const orderId = order._id.toString()
          await webpush.sendNotification(
            { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
            JSON.stringify({
              title: '🛍️ ¡Tu pedido está listo!',
              body: isDelivery
                ? `Pedido #${order.orderNumber} — el delivery está por pasar a buscarlo.`
                : `Pedido #${order.orderNumber} — podés pasar a retirarlo.`,
              icon: '/tgoicon-192.png',
              badge: '/tgoicon-192.png',
              url: '/app',
              tag: `order-${orderId}`,
              orderId,
            })
          )
          console.log(`[push] Customer notified: ready order=${order.orderNumber}`)
        }
      } catch (pushErr: any) {
        if (pushErr?.statusCode === 410) {
          await PushSubscription.deleteOne({ clientToken: (order as any).clientToken })
        }
        console.warn('[push] Error customer ready:', pushErr?.message)
      }
    }

    // ── Push notification a los deliveries cuando hay un pedido listo ──────────
    if (status === 'ready' && order.orderMode === 'delivery') {
      try {
        const subs = await DeliveryPushSubscription.find({ tenantId: tenant._id }).lean()
        const orderId = order._id.toString()
        const payload = JSON.stringify({
          title: '📦 Nuevo pedido listo',
          body: `Pedido #${order.orderNumber} — listo para entregar.`,
          icon: '/tgoicon-192.png',
          badge: '/tgoicon-192.png',
          url: `/app`,
          tag: `order-${orderId}`,
          orderId,
        })
        console.log(`[push] Sending to ${subs.length} delivery subscribers`)
        for (const sub of subs) {
          try {
            await webpush.sendNotification(
              { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
              payload
            )
          } catch (pushErr: any) {
            if (pushErr?.statusCode === 410) {
              await DeliveryPushSubscription.deleteOne({ _id: sub._id })
            }
          }
        }
      } catch {
        // No fallar el endpoint por errores de push a deliveries
      }
    }

    // ── Trigger ajuste automático de tiempo estimado (anti-gaming) ───────────
    // Se ejecuta en background cuando un pedido se completa (delivered)
    // para recalcular el tiempo óptimo basado en datos reales
    if (status === 'delivered') {
      // Canjes de checkout del pedido: al entregar se reclaman solos
      // (decisión: claimed + claimedAt + locationId). Best-effort: nunca
      // corta el guard del pedido.
      await claimCheckoutRedemptionsForOrder(order._id, order.locationId)

      // Cobro en efectivo concretado (pending → approved en este mismo
      // request): registrar la venta en caja + evento CIS. Fire-and-forget —
      // la respuesta del endpoint no depende del registro.
      if (cashSaleToRegister) {
        const { registerCashSaleOnDelivery } = await import('@/lib/order-side-effects')
        registerCashSaleOnDelivery({ order, tenant })
      }

      triggerBackgroundAdjustment(order.locationId.toString(), tenant._id.toString())
      // Sumar puntos al club de fidelidad (si no se sumaron antes por pago automático)
      addPointsFromOrder(order, tenant).catch(err => 
        console.error('[Loyalty] Error sumando puntos en delivered:', err)
      )
      // Programa de referidos: el pedido entregado puede cumplir un paso del invitado.
      runAfterResponse('referidos (entregado)', () => syncReferralsForOrder(order))

      // ── Push notification al cliente: pedido entregado + link a rating ──────
      if ((order as any).clientToken) {
        try {
          const sub = await PushSubscription.findOne({ clientToken: (order as any).clientToken })
          if (sub) {
            const ratingToken = generateRatingToken(order._id.toString())
            const ratingUrl = `/${tenantSlug}/rate/${order.orderNumber}?token=${ratingToken}`
            const isDelivery = order.orderMode === 'delivery'
            const orderId = order._id.toString()
            await webpush.sendNotification(
              { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
              JSON.stringify({
                title: isDelivery ? '📦 ¡Pedido entregado!' : '✅ ¡Pedido entregado!',
                body: isDelivery
                  ? `Pedido #${order.orderNumber} fue entregado. ¡Calificalo para ayudarnos a mejorar!`
                  : `Pedido #${order.orderNumber} fue retirado. ¡Calificalo para ayudarnos a mejorar!`,
                icon: '/tgoicon-192.png',
                badge: '/tgoicon-192.png',
                url: ratingUrl,
                tag: `order-${orderId}`,
                orderId,
              })
            )
            console.log(`[push] Customer notified: delivered order=${order.orderNumber}`)
          }
        } catch (pushErr: any) {
          if (pushErr?.statusCode === 410) {
            await PushSubscription.deleteOne({ clientToken: (order as any).clientToken })
          }
          console.warn('[push] Error enviando notificación delivered:', pushErr?.message)
        }
      }
    }

    // Milestone detection: notificar al cliente cuando el pedido #30 es procesado (solo plan trial)
    let milestoneReached = false
    if (tenant.plan === 'trial' && status !== 'cancelled') {
      const activeCount = await Order.countDocuments({
        tenantId: tenant._id,
        deletedAt: null,
        status: { $nin: ['cancelled'] },
      })
      milestoneReached = activeCount === 30
    }

    logAudit({
      tenantId: tenant._id.toString(),
      action: 'order.status_changed',
      entity: 'order',
      entityId: orderId,
      details: { orderNumber: order.orderNumber, from: previousStatus, to: status },
      request,
    })

    return NextResponse.json({ order: stripRapiboyPrivate(order), milestoneReached })
  } catch (error) {
    return NextResponse.json({ error: String(error) }, { status: 500 })
  }
}
