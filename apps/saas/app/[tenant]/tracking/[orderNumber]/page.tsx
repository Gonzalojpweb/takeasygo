import { connectDB } from '@/lib/mongoose'
import Tenant from '@/models/Tenant'
import Order from '@/models/Order'
import Location from '@/models/Location'
import { notFound } from 'next/navigation'
import OrderTracker from '@/components/tracking/OrderTracker'
import LiveTrackingBadge from '@/components/tracking/LiveTrackingBadge'
import TrackingAnalytics from '@/components/tracking/TrackingAnalytics'
import { generateRatingToken } from '@/lib/rating-token'
import { calculatePointsBreakdown } from '@/lib/loyalty'
import { safeDecrypt } from '@/lib/crypto'
import { parseMpReturnOutcome, parseMpStatusDetail } from '@/lib/mp-return'
import { resolveTransferAccountForLocation } from '@/lib/location-resolvers'
import { whatsappOrderLinkEnabled } from '@/lib/whatsapp-order-link'

interface Props {
  params: Promise<{ tenant: string; orderNumber: string }>
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}

export default async function TrackingPage({ params, searchParams }: Props) {
  const { tenant: tenantSlug, orderNumber } = await params
  const resolvedSearchParams = await searchParams

  await connectDB()

  const tenant = await Tenant.findOne({ slug: tenantSlug, isActive: true }).lean() as any
  if (!tenant) notFound()

  const order = await Order.findOne({ orderNumber, tenantId: tenant._id }).lean() as any
  if (!order) notFound()

  const location = order.locationId
    ? await Location.findById(order.locationId).lean() as any
    : null

  const branding = tenant.branding

  // Calcular puntos generados por esta orden (para Momento 03)
  const pointsBreakdown = tenant.loyalty?.enabled && tenant.pointsConfig?.enabled
    ? calculatePointsBreakdown(order.total ?? 0, tenant.pointsConfig)
    : null
  const pointsEarnedFromOrder = pointsBreakdown?.total ?? 0

  // NEXTAUTH_SECRET requerido para el token — si falta en env el token es null en lugar de crashear
  const ratingToken = generateRatingToken(order._id.toString())

  // ─────────────────────────────────────────────────────────────────────────────
  // FASE RECONCILIACIÓN: Acreditar puntos de compra y descontar puntos de canje
  // Corre SIEMPRE que loyalty esté activo (independientemente de wallet)
  // ─────────────────────────────────────────────────────────────────────────────
  let member: any = null
  let loyaltyData: {
    memberId: string
    publicId: string
    points: number
    name: string
    tier: string
  } | null = null

  // Momento 04: detectar Reward Advance usado y consolidado
  const rewardAdvanceApplied = order.rewardAdvanceApplied === true
  let rewardAdvanceConsolidated = false

  // Premios del pedido: nombre/pts/estado para el bloque "Tu premio".
  // SIN redemptionCode (no corresponde mostrarlo en el seguimiento).
  let rewardRedemptions: Array<{
    storeItemId: string
    name: string
    imageUrl: string | null
    pointsUsed: number
    status: string
  }> = []
  if (order.rewardItems?.length > 0) {
    const StoreRedemption = (await import('@/models/StoreRedemption')).default
    const reds = await StoreRedemption.find({ tenantId: tenant._id, orderId: order._id })
      .select('storeItemId pointsUsed status')
      .populate('storeItemId', 'name imageUrl')
      .lean() as Array<{
        storeItemId: { _id?: unknown; name?: string; imageUrl?: string } | unknown
        pointsUsed: number
        status: string
      }>
    rewardRedemptions = reds.map(r => {
      const populated = r.storeItemId as { _id?: unknown; name?: string; imageUrl?: string }
      return {
        storeItemId: populated?._id?.toString() ?? (typeof r.storeItemId === 'object' ? '' : String(r.storeItemId ?? '')),
        name: populated?.name || 'Premio',
        imageUrl: populated?.imageUrl ?? null,
        pointsUsed: r.pointsUsed,
        status: r.status,
      }
    })
  }

  if (tenant.loyalty?.enabled && order.customer?.phoneHash) {
    const LoyaltyMember = (await import('@/models/LoyaltyMember')).default
    member = await LoyaltyMember.findOne({
      tenantId: tenant._id,
      phoneHash: order.customer.phoneHash,
      status: 'active'
    }).select('wallet.publicId name phone loyalty.points').lean() as any

    if (member) {
      const isMpApproved = resolvedSearchParams.status === 'approved' || resolvedSearchParams.collection_status === 'approved'
      const { reconcileMissingPoints, processRewardDeduction } = await import('@/lib/loyalty')

      // 1. Acreditar puntos de compras pendientes
      const reconciliation = await reconcileMissingPoints(member, tenant, isMpApproved ? order._id : undefined)
      rewardAdvanceConsolidated = reconciliation.anyConsolidated

      // 2. Descontar puntos de ítems de canje
      if (order.rewardItems?.length > 0 && !order.rewardDeductionProcessed) {
        await processRewardDeduction(order, tenant, undefined)
        await Order.updateOne(
          { _id: order._id },
          { $set: { rewardDeductionProcessed: true } }
        )
      }
    }
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // FASE WALLET: Datos para botón "Agregar a Wallet" (solo si wallet activo)
  // ─────────────────────────────────────────────────────────────────────────────
  if (member && tenant.wallet?.enabled) {
    const LoyaltyMember = (await import('@/models/LoyaltyMember')).default
    const updatedMember = await LoyaltyMember.findById(member._id).select('loyalty.points wallet.publicId').lean() as any

    loyaltyData = {
      memberId: member._id.toString(),
      publicId: updatedMember.wallet?.publicId || member.wallet?.publicId,
      points: updatedMember.loyalty?.points ?? member.loyalty?.points ?? 0,
      name: member.name,
      tier: member.loyalty?.tier ?? 'none'
    }
  }

  return (
    <div className="min-h-screen" style={{ backgroundColor: branding.backgroundColor, color: branding.textColor }}>

      {/* Header */}
      <header className="border-b px-4 py-4" style={{ borderColor: branding.primaryColor + '20' }}>
        <div className="max-w-md mx-auto flex items-center justify-between">
          {branding.logoUrl
            ? <img src={branding.logoUrl} alt={tenant.name} className="h-8 object-contain" />
            : <span className="font-bold" style={{ color: branding.primaryColor }}>{tenant.name}</span>
          }
          <span className="text-xs opacity-40">#{order.orderNumber}</span>
        </div>
      </header>

      <main className="max-w-md mx-auto px-4 py-8">

        {/* Status + progreso + CTA — todo reactivo con polling */}
        <OrderTracker
          orderId={order._id.toString()}
          tenantSlug={tenantSlug}
          locationId={order.locationId?.toString() ?? ''}
          initialStatus={order.status}
          initialEstimatedReadyAt={order.statusTimestamps?.estimatedReadyAt?.toISOString() ?? null}
          initialCustomerEstimatedReadyAt={order.statusTimestamps?.customerEstimatedReadyAt?.toISOString() ?? null}
          primaryColor={branding.primaryColor}
          backgroundColor={branding.backgroundColor}
          textColor={branding.textColor}
          orderNumber={order.orderNumber}
          ratingToken={ratingToken}
          trackingToken={order.trackingToken ?? null}
          initialOrderTiming={order.orderTiming ?? 'immediate'}
          initialScheduledPickupAt={order.scheduledPickupAt?.toISOString() ?? null}
          initialScheduledStatus={order.scheduledStatus ?? null}
          loyaltyData={loyaltyData}
          loyaltyPointsUsed={order.loyaltyPointsUsed}
          loyaltyDiscountAmount={order.loyaltyDiscountAmount}
          rewardAdvanceApplied={rewardAdvanceApplied}
          rewardAdvanceConsolidated={rewardAdvanceConsolidated}
          tenantName={tenant.name}
          clubName={tenant.loyalty?.clubName || `Club ${tenant.name}`}
          orderMode={order.orderMode}
          deliveryAddress={order.deliveryAddress ? {
            street: order.deliveryAddress.street,
            number: order.deliveryAddress.number,
            apt: order.deliveryAddress.apt ?? '',
            city: order.deliveryAddress.city,
          } : undefined}
          initialPaymentMethod={order.payment?.method}
          initialBaseTotal={order.payment?.baseTotal ?? order.total}
          initialSurchargePercent={order.payment?.surchargePercent}
          initialSurchargeAmount={order.payment?.surchargeAmount}
          initialTransferConfirmed={order.payment?.transferConfirmed}
          initialCustomerName={safeDecrypt(order.customer?.name) || ''}
          initialWhatsAppPhone={whatsappOrderLinkEnabled(tenant.features, order.payment?.method)
            ? (location?.settings?.whatsappPhone || tenant.notifications?.whatsappPhone) ?? null
            : null}
          initialMercadoPagoId={order.payment?.mercadopagoId ?? null}
          initialTransferData={(() => {
            if (order.payment?.method !== 'transfer' || !tenant.transfer?.enabled) return null
            // Primero el snapshot congelado al crear la orden (reasignar o
            // borrar cuentas NO cambia lo que ve el cliente). Órdenes viejas
            // sin snapshot → fallback al resolver actual.
            const snap = order.payment?.transferAccount
            const t = snap ?? resolveTransferAccountForLocation(
              tenant,
              location?.settings?.transferAccountId
            )
            return t ? { alias: t.alias, cbu: t.cbu, cvu: t.cvu } : null
          })()}
          initialReviewUrl={location?.googleBusiness?.reviewUrl ?? null}
          rewardRedemptions={rewardRedemptions}
          orderItems={order.items.map((item: any) => ({
            _id: item._id?.toString() ?? '',
            name: item.name,
            quantity: item.quantity,
            subtotal: item.subtotal,
            menuItemId: item.menuItemId?.toString(),
            type: item.itemType === 'reward' ? 'reward' as const : undefined,
            pointsCost: item.itemType === 'reward'
              ? order.rewardItems?.find(
                  (r: { storeItemId: unknown; pointsCost?: number }) =>
                    String(r.storeItemId) === String(item.storeItemId)
                )?.pointsCost
              : undefined,
          }))}
          orderTotal={order.total}
          orderSubtotal={typeof order.subtotal === 'number' ? order.subtotal : undefined}
          orderDeliveryCost={order.orderMode === 'delivery' ? (order.deliveryCost ?? 0) : 0}
          mpReturnOutcome={parseMpReturnOutcome(resolvedSearchParams)}
          mpStatusDetail={parseMpStatusDetail(resolvedSearchParams) ?? null}
        />

        {/* Live tracking badge */}
        {!['delivered', 'cancelled'].includes(order.status) && (
          <LiveTrackingBadge />
        )}

        {/* Footer del tracking: manejado internamente por OrderTracker (resumen / RedProximityBanner) */}

      </main>

        <TrackingAnalytics
          order={{ _id: order._id.toString(), total: order.total, itemsCount: order.items?.length || 0, orderMode: order.orderMode }}
          orderStatus={order.status}
          paymentMethod={order.payment?.method}
          rewardAdvanceApplied={rewardAdvanceApplied}
          rewardAdvanceConsolidated={rewardAdvanceConsolidated}
        />
    </div>
  )
}
