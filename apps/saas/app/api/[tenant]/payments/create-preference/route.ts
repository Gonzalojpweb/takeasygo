import { connectDB } from '@/lib/mongoose'
import Order from '@/models/Order'
import Tenant from '@/models/Tenant'
import Location from '@/models/Location'
import PlatformConfig from '@/models/PlatformConfig'
import { decrypt, safeDecrypt } from '@/lib/crypto'
import { MercadoPagoConfig, Preference } from 'mercadopago'
import { NextRequest, NextResponse } from 'next/server'
import { rateLimit } from '@/lib/rateLimit'
import { createPaymentPreferenceSchema } from '@/lib/schemas'
import { calculateFinalTotal } from '@/lib/pricing'
import { resolveMpCommission } from '@/lib/commission-rules'
import { networkCommissionForSplit } from '@/lib/network/settlements'
import { revertRewardRedemptions } from '@/lib/loyalty'
import { toPesos } from '@takeasygo/business'
import { getMpAccountForLocation, isOAuthValid } from '@/lib/mercadopago'
import { MP_PAUSED_CUSTOMER_MESSAGE, canChargeWithMercadoPago, markSplitRevoked } from '@/lib/mp-split-guard'
import { getBaseUrl } from '@/lib/site-url'
import { buildMpItems } from '@/lib/payments/mp-items'
import { withLocationCommercialSettings, type LocationCommercialSettings } from '@/lib/location-resolvers'
import { compensationForSale } from '@/lib/billing/compensation'

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ tenant: string }> }
) {
  try {
    const ip = request.headers.get('x-forwarded-for') || 'unknown'
const { success } = await rateLimit(`payment:${ip}`, 10, 60_000)
if (!success) {
  return NextResponse.json({ error: 'Demasiadas solicitudes' }, { status: 429 })
}
    const { tenant: tenantSlug } = await params
    await connectDB()

    const tenant = await Tenant.findOne({ slug: tenantSlug })
    if (!tenant) return NextResponse.json({ error: 'Tenant no encontrado' }, { status: 404 })

    const parsed = createPaymentPreferenceSchema.safeParse(await request.json())
    if (!parsed.success) {
      return NextResponse.json({ error: 'orderId inválido' }, { status: 400 })
    }
    const { orderId, retry } = parsed.data

    const order = await Order.findOne({ _id: orderId, tenantId: tenant._id })
    if (!order) return NextResponse.json({ error: 'Orden no encontrada' }, { status: 404 })

    // ── Resolve MP account for this order's location ───────────────────────────
    let locationMpAccountId: string | null = null
    let locationSettings: LocationCommercialSettings | null = null
    if (order.locationId) {
      const location = await Location.findById(order.locationId).lean()
      locationMpAccountId = (location as any)?.settings?.mpAccountId ?? null
      locationSettings = (location as any)?.settings ?? null
    }
    const account = getMpAccountForLocation(tenant, locationMpAccountId)
    if (!account) {
      return NextResponse.json({ error: 'Cuenta MP no configurada para esta sede' }, { status: 400 })
    }

    // ── Get platform commission from PlatformConfig ────────────────────────────
    const platformConfig = await PlatformConfig.findById('platform').lean() as any

    const oauthValid = isOAuthValid(account)

    // Candado del split: sin split vigente, MercadoPago está pausado en este
    // comercio (nunca se cobra sin comisión). El pedido queda esperando pago
    // y el cliente puede elegir otro medio (flujo de cambio de medio).
    if (!canChargeWithMercadoPago(tenant, account)) {
      return NextResponse.json({ error: MP_PAUSED_CUSTOMER_MESSAGE, code: 'MP_PAUSED' }, { status: 409 })
    }

    // Calcular marketplace_fee consistente con orders/route.ts
    // % propio del comercio (superadmin) o global: misma regla que el precio
    // que vio el cliente (lib/pricing → resolveMpCommission).
    const platformFeePercent = resolveMpCommission(tenant, platformConfig).percent
    const pricingTenant = withLocationCommercialSettings(tenant.toObject ? tenant.toObject() : tenant, locationSettings)
    const pricing = calculateFinalTotal(
      order.payment.baseTotal || order.total, 'mercadopago', pricingTenant, platformConfig || {}, platformFeePercent,
      order.orderMode, order.deliveryCost ?? 0,
      // Comisión de envío de TakeasyGO (Rapiboy): viaja en el mismo split.
      order.payment.deliveryPlatformFeeAmount ?? 0,
      // 20/11/2026: comisión a precio de lista (nunca baja por promos).
      order.payment.commissionListTotal ?? null,
    )

    // ── Usar token de OAuth si está vigente, sino el propio del tenant ────────
    const rawToken = oauthValid
      ? decrypt(account.oauthAccessToken!)
      : decrypt(account.accessToken)

    const client = new MercadoPagoConfig({ accessToken: rawToken })
    const preference = new Preference(client)

    // Dirección canónica única (NEXT_PUBLIC_URL) — no el origin de la request.
    const baseUrl = getBaseUrl(request)

    // ── Sanitize external_reference (defensive, MP SDK expects safe strings) ──
    const safeRef = order.orderNumber.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64)

    // ── Marketplace fee (platform commission) ─────────────────────────────────
    // Solo se envía cuando OAuth está conectado y vigente
    const commissionFee = oauthValid
      ? pricing.platformFeeAmount
      : undefined
    // Cobro automático, etapa 5 (compensación): si el superadmin la encendió,
    // se suma al split lo que el comercio debe a TakeasyGO (plan impago y
    // comisiones de transferencia), con tope por venta. Va aparte de la
    // comisión del pedido (platformFeeAmount no lo incluye). Nunca corta el cobro.
    let compensationCents = 0
    if (commissionFee !== undefined) {
      compensationCents = await compensationForSale({
        tenant: tenant as never,
        accountId: account.accountId ?? null,
        saleCents: order.total,
        platformFeeCents: commissionFee,
        orderId: order._id,
      }).catch((err) => {
        console.error('[create-preference] compensación:', (err as Error)?.message)
        return 0
      })
    }
    const marketplaceFee = commissionFee !== undefined ? commissionFee + compensationCents : undefined

    // ── Ítems de MP (descuento QR proporcional, sin líneas a $0) ──────────
    // Ver lib/payments/mp-items.ts: los platos de un combo y los premios van a
    // $0 en el pedido y MP rechaza ítems sin precio (bug 14/11, combos sin ventas).
    const mpItems = buildMpItems(order as never)

    // ── Distribuir recargo proporcionalmente en cada item ──────────────
    // order.total ya incluye el surcharge; asegurar que la suma de
    // unit_price * quantity de TODOS los items = order.total
    const itemsBaseTotal = mpItems.reduce((sum, item) => sum + item.unit_price * item.quantity, 0)
    const surchargeRatio = itemsBaseTotal > 0 ? order.total / itemsBaseTotal : 1

    if (surchargeRatio !== 1) {
      let accumulated = 0
      for (let i = 0; i < mpItems.length; i++) {
        const mpItem = mpItems[i]
        if (i === mpItems.length - 1) {
          const remaining = order.total - accumulated
          mpItem.unit_price = Math.max(1, Math.ceil(remaining / mpItem.quantity))
        } else {
          mpItem.unit_price = Math.max(1, Math.round(mpItem.unit_price * surchargeRatio))
          accumulated += mpItem.unit_price * mpItem.quantity
        }
      }
    }

    // ── Convertir a PESOS para MercadoPago ───────────────────────────────
    // La DB almacena centavos enteros; MP recibe unit_price/marketplace_fee
    // en pesos ARS. La conversión se hace UNA vez al final, con el recargo ya
    // distribuido, para que todo el cálculo interno siga en centavos.
    for (const mpItem of mpItems) {
      mpItem.unit_price = toPesos(mpItem.unit_price)
    }

    // ── Save mpAccountId BEFORE creating preference (prevent race condition) ──
    //    If we save after, the webhook can arrive before the Order has mpAccountId,
    //    and try-all-secrets won't know which account to persist.
    // Lo que efectivamente se le descuenta al comercio en el split queda
    // registrado en el pedido (reportes y desglose del superadmin).
    let paymentDirty = false
    if (commissionFee !== undefined && order.payment.platformFeeAmount !== commissionFee) {
      order.payment.platformFeeAmount = commissionFee
      paymentDirty = true
    }
    if ((order.payment.compensationCents ?? 0) !== compensationCents) {
      order.payment.compensationCents = compensationCents
      paymentDirty = true
    }
    if (!order.payment.mpAccountId) {
      order.payment.mpAccountId = account.accountId || null
      paymentDirty = true
    }
    // Red de beneficios (03/12/2026): la comisión del canje de este pedido la
    // paga el comercio receptor y viaja en el mismo split (se registra aparte:
    // la liquidación semanal descuenta lo cobrado así).
    let networkFee = 0
    if (marketplaceFee !== undefined && order.networkBenefit?.ledgerId) {
      networkFee = await networkCommissionForSplit(order.networkBenefit.ledgerId, order.total - marketplaceFee)
    }
    if ((order.payment.networkFeeAmount ?? 0) !== networkFee) {
      order.payment.networkFeeAmount = networkFee
      paymentDirty = true
    }
    if (paymentDirty) await order.save()
    const splitFee = marketplaceFee !== undefined ? marketplaceFee + networkFee : undefined

    // ── Crear preferencia, con rollback si falla ────────────────────────────
    // La orden YA existe (se creó antes, en POST /orders). Si la preferencia
    // no se crea, no hay init_point → el cliente nunca puede llegar a MP ni
    // pagar. Dejarla en awaiting_payment la volvería un zombie: el 409
    // ACTIVE_ORDER_EXISTS bloquearía un re-pedido y no habría webhook que la
    // resuelva. Por eso se cancela acá mismo.
    //
    // EXCEPCIÓN — reintento desde el flujo de emergencia (`retry: true`):
    // ahí el cliente YA tiene el pedido creado y visible en el tracking. Cancelar
    // le haría perderlo y tendría que rearmar todo, y encima MP/Kripton pueden
    // seguir fallando por una causa externa (credenciales, red). Se mantiene
    // `awaiting_payment` para que la UI de reintento vuelva a ofrecerse y pueda
    // elegir efectivo o transferencia, que no dependen de MP.
    // La creación inicial NO pasa por acá: sigue cancelando igual que siempre.
    //
    // Nota de seguridad: si `preference.create` lanza, MP no devolvió id ni
    // init_point, o sea que no existe preferencia que el cliente pueda pagar.
    // No hay cobro posible → cancelar no implica reembolso.
    let result: { id?: string | null; init_point?: string | null; sandbox_init_point?: string | null }
    try {
      result = await preference.create({
        body: {
          items: mpItems,
          payer: {
            name:  safeDecrypt(order.customer.name),
            email: safeDecrypt(order.customer.email) || 'cliente@menuplatform.com',
          },
          back_urls: {
            success: `${baseUrl}/${tenantSlug}/order-success/${order.orderNumber}`,
            failure: `${baseUrl}/${tenantSlug}/order-failure/${order.orderNumber}`,
            pending: `${baseUrl}/${tenantSlug}/order-pending/${order.orderNumber}`,
          },
          ...(baseUrl.startsWith('https://') ? { auto_return: 'approved' as const } : {}),
          external_reference: safeRef,
          notification_url: `${baseUrl}/api/webhooks/mercadopago/${tenantSlug}?account=${account.accountId}`,
          // Marketplace split — only when OAuth authorized
          ...(splitFee !== undefined ? {
            marketplace: 'takeasygo',
            marketplace_fee: toPesos(splitFee),
          } : {}),
        }
      })
    } catch (prefError: any) {
      // MercadoPago rechazó el token del split: el dueño quitó el permiso.
      const mpStatus = prefError?.status ?? prefError?.statusCode ?? prefError?.cause?.status
      if (oauthValid && (mpStatus === 401 || mpStatus === 403)) {
        await markSplitRevoked(tenant._id, account.accountId, 'cobro').catch(() => undefined)
      }
      if (retry) {
        // Reintento en el flujo de emergencia: la orden se queda en
        // awaiting_payment a propósito. No hay rollback, no hay cancelación.
        console.warn(
          `[create-preference] retry sin rollback: orden ${order.orderNumber} sigue en ` +
          `${order.status} — el cliente puede elegir otro método. Motivo: ${prefError?.message ?? prefError}`
        )
      } else if (order.status === 'awaiting_payment') {
        order.status = 'cancelled'
        order.statusTimestamps.cancelledAt = new Date()
        order.cancelledBy = 'client'
        if (order.payment?.status === 'pending') order.payment.status = 'cancelled'
        try {
          await revertRewardRedemptions(order, tenant)
          await order.save()
          console.warn(
            `[create-preference] rollback: orden ${order.orderNumber} cancelada — falló la preferencia MP`
          )
        } catch (rollbackErr) {
          console.error('[create-preference] rollback falló:', rollbackErr)
        }
      }
      throw prefError
    }

    // Guardar el preference ID (mpAccountId ya se guardó antes de preference.create)
    order.payment.mercadopagoId = result.id || null
    await order.save()

    return NextResponse.json({
      preferenceId: result.id,
      initPoint: result.init_point,
      sandboxInitPoint: result.sandbox_init_point,
      splitEnabled: !!marketplaceFee,
      platformFeeARS: marketplaceFee ?? 0,
    })
  } catch (error: any) {
    console.error('[create-preference] error:', error)
    return NextResponse.json({
      error: error?.message || String(error),
      detail: error?.cause ? String(error.cause) : undefined,
    }, { status: 500 })
  }
}