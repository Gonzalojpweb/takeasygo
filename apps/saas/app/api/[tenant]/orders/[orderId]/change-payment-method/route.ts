import { safeEqual } from '@/lib/safe-equal'
import Location from '@/models/Location'
import { isMethodAllowedForRapiboy, rapiboyAllowedMethods, rapiboyMethodsMessage } from '@/lib/rapiboy/payment-methods'
import Order from '@/models/Order'
import Tenant from '@/models/Tenant'
import { safeDecrypt } from '@/lib/crypto'
import { NextRequest, NextResponse } from 'next/server'
import { rateLimit } from '@/lib/rateLimit'
import { calculateFinalTotal, rapiboyTakeasygoShare, type PaymentMethod } from '@/lib/pricing'
import {
  buildPaymentMethodCatalog,
  isPaymentMethodAvailable,
  loadPaymentMethodContext,
  LocationNotFoundError,
  TenantNotFoundError,
} from '@/lib/payment-methods'
import { notifyCashOrderCreated, applyStatusTransitionSideEffects } from '@/lib/order-side-effects'
import { captureCheckoutCompletedFromOrder } from '@/lib/events-server'

const ALLOWED_METHODS: PaymentMethod[] = ['mercadopago', 'kripton', 'transfer', 'cash']

/**
 * POST /api/[tenant]/orders/[orderId]/change-payment-method
 *
 * Segunda salida para un pedido varado en `awaiting_payment`: cambiar el método
 * de pago sin perder el pedido ni el número de pedido.
 *
 * ── POR QUÉ EXISTE ───────────────────────────────────────────────────────────
 * El incidente que motivó esto: el cliente pagó con MP, MP falló del lado de
 * la billetera y no tenía ni cancelación ni reintento. Cancelar y rearmar todo
 * desde cero es perder la chance de comprar; poder elegir otro método es la
 * diferencia entre vender y perder la venta.
 *
 * ── SEGURIDAD ────────────────────────────────────────────────────────────────
 * Endpoint PÚBLICO (tracking sin sesión). El `x-tracking-token` es
 * OBLIGATORIO y se valida contra la orden, igual que en `cancel-awaiting`:
 * sin esa validación, cualquiera que adivine un orderId podría cambiar el método
 * de pago de un pedido ajeno. Ojo: el token va en header, no querystring, para no
 * terminar en logs ni en el `Referer`.
 *
 * ── ESTADO ───────────────────────────────────────────────────────────────────
 * La orden solo puede cambiar de método mientras está en `awaiting_payment`
 * (nunca cobrada). Si ya avanzó —MP cobrado, admin preparando— el cobro existe y
 * cancelar/reencaminar acá no devolvería la plata: ese caso es de
 * `cancel-by-client` con reembolso vía API de MP.
 *
 * ── EFECTIVO ─────────────────────────────────────────────────────────────────
 * Cambiar a efectivo NO inventa una semántica nueva: el pedido queda
 * `confirmed` + `payment pending` (se cobra contra entrega, igual que el
 * checkout normal), avisa al admin con `notifyCashOrderCreated` y la venta en
 * caja se registra recién al entregar (registerCashSaleOnDelivery).
 */

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ tenant: string; orderId: string }> }
) {
  try {
    const { tenant: tenantSlug, orderId } = await params
    const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'

    const { success } = await rateLimit(
      `change-payment-method:${tenantSlug}:${orderId}:${ip}`,
      10,
      60_000
    )
    if (!success) {
      return NextResponse.json({ error: 'Demasiados intentos. Esperá un momento.' }, { status: 429 })
    }

    // ── Token obligatorio: se valida más abajo contra la orden ──────────────
    const trackingToken = request.headers.get('x-tracking-token')
    if (!trackingToken) {
      return NextResponse.json({ error: 'Token requerido' }, { status: 401 })
    }

    const body = await request.json().catch(() => null)
    const method = body?.method as PaymentMethod | undefined
    if (!method || !ALLOWED_METHODS.includes(method)) {
      return NextResponse.json({ error: 'Método de pago inválido' }, { status: 400 })
    }

    const tenant = await Tenant.findOne({ slug: tenantSlug, isActive: true })
    if (!tenant) {
      return NextResponse.json({ error: 'Tenant no encontrado' }, { status: 404 })
    }

    const order = await Order.findOne({ _id: orderId, tenantId: tenant._id })
    if (!order) {
      return NextResponse.json({ error: 'Orden no encontrada' }, { status: 404 })
    }

    if (!safeEqual(order.trackingToken, trackingToken)) {
      return NextResponse.json({ error: 'Token inválido' }, { status: 403 })
    }

    if (order.status !== 'awaiting_payment') {
      return NextResponse.json(
        { error: 'Este pedido ya no está esperando pago' },
        { status: 400 }
      )
    }

    // Si la comisión ya entró al balance del tenant, cambiar el total de la
    // orden dejaría el balance descuadrado. Es defensivo: en `awaiting_payment`
    // debería ser false, pero si algún camino la cargó antes, no se toca.
    if (order.payment?.commissionBalanceAdded) {
      return NextResponse.json(
        { error: 'No se puede cambiar el método de pago de este pedido' },
        { status: 400 }
      )
    }

    // ── Disponibilidad real del método para esta sede y modo ──────────────
    const ctx = await loadPaymentMethodContext(
      tenantSlug,
      order.locationId ? order.locationId.toString() : null
    )
    const previousMethod = order.payment?.method ?? 'mercadopago'
    // ── Obtener baseTotal (pre-recargo), usado para repricing y descuentos
    const baseTotal = order.payment?.baseTotal ?? order.total ?? 0

    // ── Obtener configuración de descuento de efectivo del tenant ────────
    const cashDiscountPercent = tenant.cash?.discountPercent ?? 0
    // Subtotal original del pedido (para revertir el descuento después)
    const orderSubtotal = order.subtotal ?? 0

    // ── Paso 1: Quitar el descuento de efectivo si el método anterior era cash ──
    // Esto obtiene un "baseTotal neutro" sin descuentos de método previo,
    // replicando el cálculo inverso de orders/route.ts:1051:
    //   cashDiscount = Math.floor(subtotal * (discountPercent / 100))
    let neutralBaseTotal = baseTotal
    if (previousMethod === 'cash' && cashDiscountPercent > 0) {
      const cashDiscount = Math.floor(orderSubtotal * (cashDiscountPercent / 100))
      neutralBaseTotal = baseTotal + cashDiscount
    }
    const catalog = buildPaymentMethodCatalog(ctx, order.orderMode ?? 'takeaway', {
      baseTotal,
      deliveryCost: order.deliveryCost ?? 0,
    })

    if (!isPaymentMethodAvailable(catalog, method)) {
      return NextResponse.json(
        { error: 'Ese método de pago no está disponible para este pedido' },
        { status: 400 }
      )
    }

    // ── Repricing desde baseTotal (pre-recargo), nunca desde el total actual ─
    // ── Repricing desde baseTotal (pre-recargo), nunca desde el total actual ─
    // Se usa neutralBaseTotal si el método anterior era cash, para que el
    // nuevo precio no incorpore descuentos del método anterior.
    // Envío tercerizado (Rapiboy): Mercado Pago siempre, transferencia solo si
    // el superadmin la habilitó, nunca efectivo (30/11/2026).
    if (order.orderMode === 'delivery' && order.deliveryProvider?.type === 'rapiboy') {
      const locMethods = await Location.findById(order.locationId).select('rapiboyConfig.allowTransfer').lean() as any
      if (!isMethodAllowedForRapiboy(method, locMethods?.rapiboyConfig)) {
        return NextResponse.json({ error: rapiboyMethodsMessage(locMethods?.rapiboyConfig) }, { status: 400 })
      }
    }
    const rapiboyR = order.deliveryProvider?.rapiboy as { checkoutCost?: number; quotedCost?: number; transferBuffer?: number } | undefined
    const pricing = calculateFinalTotal(
      neutralBaseTotal,
      method,
      tenant,
      ctx.platformConfig || {},
      undefined,
      order.orderMode,
      order.deliveryCost ?? 0,
      // 30/11/2026: la parte del envío Rapiboy que es de TakeasyGO depende del
      // medio (efectivo: Rapiboy + colchón; el resto: el envío entero).
      rapiboyR && order.deliveryProvider?.type === 'rapiboy'
        ? rapiboyTakeasygoShare(method, {
            chargedToCustomer: order.deliveryCost ?? 0,
            rapiboyCost: rapiboyR.checkoutCost || rapiboyR.quotedCost || 0,
            buffer: rapiboyR.transferBuffer ?? 0,
          })
        : (order.payment?.deliveryPlatformFeeAmount ?? 0),
      // 20/11/2026: comisión a precio de lista (nunca baja por promos ni por
      // el descuento por efectivo).
      order.payment?.commissionListTotal ?? null
    )

    order.payment.method = method
    order.payment.baseTotal = baseTotal
    order.payment.surchargePercent = pricing.surchargePercent
    order.payment.surchargeAmount = pricing.surchargeAmount
    order.payment.platformFeeAmount = pricing.platformFeeAmount
    // Desglose de quién paga la comisión (solo transferencia; resto: sin desglose).
    order.payment.platformFeeCustomerAmount = pricing.platformFeeCustomerAmount ?? null
    order.payment.merchantSurchargeAmount = pricing.merchantSurchargeAmount ?? null
    order.payment.deliveryPlatformFeeAmount = pricing.deliveryPlatformFeeAmount
    order.payment.commissionListGapAmount = pricing.commissionListGapAmount
    order.total = pricing.finalTotal
    
    // ── Aplicar descuento de efectivo si el nuevo método es cash ────────
    // Lógica idéntica a la de orders/route.ts:1051-1054:
    //   cashDiscount = Math.floor(subtotal * (cashConfig.discountPercent / 100))
    if (method === 'cash') {
      const cashDiscount = Math.floor(order.subtotal * (cashDiscountPercent / 100))
      order.total = order.total - cashDiscount
      order.payment.surchargeAmount = order.payment.surchargeAmount - cashDiscount
    }

    // ── Limpiar referencias de pago ──────────────────────────────────────
    // Sin esto quedan datos de una preferencia vieja que mislead al webhook,
    // al tracking (que auto-confirma si ve mercadopagoId) y a la conciliación.
    //
    // Se limpian las del método ANTERIOR y las del método DESTINO, y no solo
    // cuando son distintos. Reintentar MercadoPago sobre un pedido que ya tenía
    // una preferencia vieja es el caso peligroso: si `create-preference` vuelve
    // a fallar, el pedido queda en awaiting_payment CON un mercadopagoId
    // apuntando a una preferencia que nunca se cobró — el mismo pedido varado
    // que este deliverable viene a eliminar.
    const clearRefs = (m: string) => {
      if (m === 'mercadopago') {
        order.payment.mercadopagoId = null
        order.payment.mercadopagoData = null
      }
      if (m === 'kripton') {
        order.payment.kriptonExternalCode = null
        order.payment.kriptonToken = null
        order.payment.kriptonData = null
      }
      if (m === 'transfer') {
        order.payment.transferConfirmed = false
        order.payment.transferConfirmedAt = null
        order.payment.transferConfirmedBy = null
      }
    }

    clearRefs(previousMethod)
    if (method !== previousMethod) clearRefs(method)

    // ── Efectivo: el pedido queda confirmado al instante ───────────────────
    // NO espera al cajero (la confirmación del cajero es para transferencia),
    // pero el cobro todavía no: payment queda pending hasta delivered.
    // prev del ORDER status, capturado antes de mutar: solo emite
    // checkout_completed si esta request es la que confirma por primera vez
    // (criterio único en lib/events-server.ts).
    const previousStatus = order.status
    if (method === 'cash') {
      order.status = 'confirmed'
      order.statusTimestamps.confirmedAt = new Date()
      order.payment.status = 'pending'
    } else {
      order.payment.status = 'pending'
      // Cambió el medio de pago: cualquier diferimiento de impresión en
      // cocina del flujo cash previo queda sin efecto.
      order.kitchenPrintDeferred = false
    }

    await order.save()

    // ── Efectos DESPUÉS del save ──────────────────────────────────────────
    // Necesitan la orden persistida: si fallan, el pedido ya está coherente.
    const customerName = safeDecrypt(order.customer?.name ?? '') || 'Cliente'

    if (method === 'cash') {
      // MISMO aviso al admin que el checkout normal de efectivo.
        await notifyCashOrderCreated({ order, tenant, tenantSlug, customerName })
        await applyStatusTransitionSideEffects({ order, tenant })
        // checkout_completed (gate becameCompleted + dedup atómico por orderId)
        await captureCheckoutCompletedFromOrder(order, tenant._id, previousStatus).catch(err =>
          console.error('[change-payment-method] checkout_completed event error:', err)
        )
      }

    return NextResponse.json({
      ok: true,
      method,
      previousMethod,
      status: order.status,
      paymentStatus: order.payment.status,
      total: pricing.finalTotal,
      surchargeAmount: pricing.surchargeAmount,
      transfer: method === 'transfer' ? catalog.transfer : null,
      requiresPreference: method === 'mercadopago' || method === 'kripton',
    })
  } catch (error) {
    if (error instanceof TenantNotFoundError || error instanceof LocationNotFoundError) {
      return NextResponse.json({ error: error.message }, { status: 404 })
    }
    console.error('[change-payment-method]', error)
    return NextResponse.json({ error: 'Error al cambiar el método de pago' }, { status: 500 })
  }
}