import mongoose from 'mongoose'
import { isBillingHoldActive, STORE_UNAVAILABLE_MESSAGE } from '@/lib/billing/hold'
import { isMethodAllowedForRapiboy, rapiboyAllowedMethods, rapiboyMethodsMessage } from '@/lib/rapiboy/payment-methods'
import { stripForCustomer, stripRapiboyPrivate } from '@/lib/rapiboy/visibility'
import { channelPrice } from '@takeasygo/business/browser'
import { SAAS_ORDERS_ONLY } from '@/lib/order-visibility'
import { isOptionSoldOut, soldOutKeysFor } from '@/lib/menu/sold-out-options'
import { connectDB } from '@/lib/mongoose'
import { menuItemNamesOf, unavailableItemMessage } from '@/lib/orders/unavailable-item'
import Order from '@/models/Order'
import Tenant from '@/models/Tenant'
import Location from '@/models/Location'
import Menu from '@/models/Menu'
import Promotion from '@/models/Promotion'
import CorporateAccount from '@/models/CorporateAccount'
import LoyaltyMember from '@/models/LoyaltyMember'
import User from '@/models/User'
import { generateOrderNumber } from '@/lib/orderNumber'
import { nextPerLocationNumber } from '@/lib/perLocationNumber'
import { NextRequest, NextResponse } from 'next/server'
import { requireAuth, getSessionUser } from '@/lib/apiAuth'
import { enforceLocationScope, logScopeAllowed } from '@/lib/location-scope'
import { getStrictLocationIdMode, isFlagEnabled, FLAGS } from '@/lib/feature-flags'
import { createOrderSchema } from '@/lib/schemas'
import { encrypt, safeDecrypt, hashPhone } from '@/lib/crypto'
import { upsertConsumerFromOrder } from '@/lib/consumer'
import crypto from 'crypto'
import { canAccess, LOYALTY_MEMBER_LIMIT } from '@/lib/plans'
import type { Plan } from '@/lib/plans'
import { resolveHalfPriceCustomizations } from '@takeasygo/business'
import { halfPricingOf } from '@/lib/menu/half-pricing'
import Combo from '@/models/Combo'
import { DEFAULT_TIMEZONE as COMBO_DEFAULT_TIMEZONE } from '@/lib/restaurant-time'
import { buildOnlineComboLines, ComboOrderError } from '@/lib/combos/online-lines'
import { channelMismatchMessage, isOfferedInMode, promotionChannels } from '@/lib/sales-channels'
import { resolveMaxRewardsPerOrder } from '@/lib/cart-items'
import { describePromoDays, describePromoHours, isPromoActiveToday, isPromoScheduledNow } from '@/lib/promo-schedule'
import { applyPercent, resolveMenuDiscount, type MenuDiscountMatch } from '@/lib/menu-discounts'
import { getBaseUrl } from '@/lib/site-url'
import { getIdentitySession } from '@/lib/tenant-access'
import { redeemBenefitOnline, BenefitError } from '@/lib/network/engine'
import { validateScheduledPickupTime } from '@/lib/scheduled-orders'
import { isServiceOpen } from '@/lib/availability'
import { isTenantPubliclyOperational } from '@/lib/tenant-gates'
import { validateCheckoutRewards } from '@/lib/loyalty'
import StoreItem from '@/models/StoreItem'
import StoreRedemption from '@/models/StoreRedemption'
import QrPromo from '@/models/QrPromo'
import ClubDiscount from '@/models/ClubDiscount'
import { getDeviceIdIfExists } from '@/lib/hidden-rewards'
import { sendWhatsApp } from '@/lib/whatsapp'
import { buildOrderWhatsAppMessage } from '@/lib/whatsapp-message'
import { pickAdminWhatsApp, resolveTransferAccountForLocation, withLocationCommercialSettings, isClubDiscountEnabledForLocation } from '@/lib/location-resolvers'
import { corporateHasAccess } from '@/lib/corporateAccess'
import { calculateFinalTotal, rapiboyTakeasygoShare } from '@/lib/pricing'
import { productsListTotal } from '@/lib/commission-base'
import { resolveCashConfig } from '@/lib/cash'
import { sendAdminPushNotification } from '@/lib/push'
import PlatformConfig from '@/models/PlatformConfig'
import { registerImpactEvent } from '@/lib/impact'
import { calculateDeliveryCost } from '@/lib/geocode'
import { addressFingerprint, signDeliveryQuote, verifyDeliveryQuote } from '@/lib/delivery/quote-token'
import PushSubscription from '@/models/PushSubscription'
import Rating from '@/models/Rating'
import webpush from 'web-push'
import { rateLimit } from '@/lib/rateLimit'
import { notifyCashOrderCreated, syncOrderAfterStatusSet } from '@/lib/order-side-effects'
import { captureCheckoutCompletedFromOrder } from '@/lib/events-server'
import HiddenRewardClaim from '@/models/HiddenRewardClaim'
import { verifyMemberToken } from '@/lib/memberToken'
import { loadTransferLock } from '@/lib/commission-weeks'
import { attachReferralFromRequest } from '@/lib/referrals'
import { getMpAccountForLocation } from '@/lib/mercadopago'
import { MP_PAUSED_CUSTOMER_MESSAGE, canChargeWithMercadoPago, isSplitRequired } from '@/lib/mp-split-guard'
import { catalogLineFields } from '@/lib/catalog/order-line'
import { connectivityState, LOCATION_OFFLINE_MESSAGE } from '@/lib/connectivity'
import { resolveRewardDelivery } from '@/lib/club/reward-delivery'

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

// Gate E: ventana de frescura para el heartbeat del POS por sede.
// Si una sede configuró posLocationGate y ninguna caja POS reportó
// actividad en este lapso, los pedidos online se rechazan (409).
const POS_GATE_WINDOW_MS = 120_000

/**
 * Resuelve customizaciones recursivamente, incluyendo subGroups.
 */
function resolveCustomizations(
  clientCustomizations: any[],
  dbGroups: any[],
  /** Opciones agotadas del plato (categoría ∪ ítem): no se pueden pedir. */
  soldOutKeys?: Set<string>,
): { resolved: any[]; extraPrice: number } {
  let extraPrice = 0
  const resolved: any[] = []

  for (const clientGroup of clientCustomizations) {
    const dbGroup = dbGroups.find((g: any) => g.name === clientGroup.groupName)
    if (!dbGroup) {
      throw new ValidationError(`Grupo de personalización inválido: ${clientGroup.groupName}`)
    }

    const rule: string = dbGroup.priceRule ?? 'sum'
    const resolvedOptions: any[] = []
    const groupSelectedOpts: any[] = []

    for (const clientOption of clientGroup.selectedOptions ?? []) {
      const dbOption = dbGroup.options.find((o: any) => o.name === clientOption.name)
      if (!dbOption) {
        throw new ValidationError(`Opción inválida "${clientOption.name}" en grupo "${dbGroup.name}"`)
      }
      if (soldOutKeys?.size && isOptionSoldOut(dbOption, soldOutKeys)) {
        throw new ValidationError(`«${dbOption.name}» se agotó. Elegí otra opción en «${dbGroup.name}».`)
      }
      groupSelectedOpts.push(dbOption)

      const resolvedOption: any = {
        name: dbOption.name,
        extraPrice: dbOption.extraPrice || 0,
      }

      // Resolver subGroups recursivamente (cada subGroup tiene su propio priceRule)
      if (dbOption.subGroups?.length > 0 && Array.isArray(clientOption.subGroups)) {
        const subResult = resolveCustomizations(clientOption.subGroups, dbOption.subGroups, soldOutKeys)
        if (subResult.resolved.length > 0) {
          resolvedOption.subGroups = subResult.resolved
        }
        extraPrice += subResult.extraPrice
      }

      resolvedOptions.push(resolvedOption)
    }

    // Aplicar priceRule del grupo sobre las opciones directas seleccionadas
    if (groupSelectedOpts.length > 0) {
      const prices = groupSelectedOpts.map(o => o.extraPrice || 0)
      if (rule === 'max') {
        extraPrice += Math.max(...prices)
      } else if (rule === 'average') {
        extraPrice += prices.reduce((a, b) => a + b, 0) / prices.length
      } else {
        extraPrice += prices.reduce((a, b) => a + b, 0)
      }
    }

    resolved.push({ groupName: dbGroup.name, selectedOptions: resolvedOptions })
  }

  return { resolved, extraPrice }
}

class ValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ValidationError'
  }
}

/**
 * Resuelve a qué slot de una promoción pertenece una línea de carrito.
 * 1) Por _slotName exacto; 2) inferencia por itemIds/categoryIds del slot.
 * Devuelve null si no se puede identificar.
 */
function resolvePromoSlot(promotion: any, clientAny: any, itemId: string | undefined, menu: any): any {
  if (!promotion?.slots?.length) return null
  let slot: any = null
  const slotName = clientAny?._slotName
  if (slotName) {
    slot = promotion.slots.find((s: any) => s.name === slotName)
  }
  if (!slot) {
    const menuCats: any[] = menu?.categories ?? []
    for (const s of promotion.slots) {
      if (s.itemIds?.length > 0) {
        if (itemId && s.itemIds.some((id: any) => (id?.toString?.() || id) === itemId)) {
          slot = s
          break
        }
      } else if (s.categoryIds?.length > 0) {
        for (const cat of menuCats) {
          const catId = cat._id?.toString?.() || cat._id
          if (s.categoryIds.some((id: any) => (id?.toString?.() || id) === catId)) {
            const allItems = [
              ...(cat.items ?? []),
              ...(cat.subcategories ?? []).flatMap((sub: any) => sub.items ?? []),
            ]
            if (allItems.some((i: any) => (i._id?.toString?.() || i._id) === itemId)) {
              slot = s
              break
            }
          }
        }
        if (slot) break
      }
    }
    if (slot) {
      console.warn(`[orders] Promo item missing _slotName — inferred "${slot.name}" for "${clientAny?._itemName || ''}" in promo "${promotion.title}"`)
    }
  }
  return slot
}

/** true si el item pertenece al slot (itemIds > categoryIds > sin restricción). */
function slotItemBelongs(slot: any, itemId: string | undefined, menu: any): boolean {
  if (slot.itemIds?.length > 0) {
    return !!itemId && slot.itemIds.some((id: any) => (id?.toString?.() || id) === itemId)
  }
  if (slot.categoryIds?.length > 0) {
    const menuCats: any[] = menu?.categories ?? []
    for (const cat of menuCats) {
      const catId = cat._id?.toString?.() || cat._id
      if (slot.categoryIds.some((id: any) => (id?.toString?.() || id) === catId)) {
        const allItems = [
          ...(cat.items ?? []),
          ...(cat.subcategories ?? []).flatMap((s: any) => s.items ?? []),
        ]
        if (allItems.some((i: any) => (i._id?.toString?.() || i._id) === itemId)) return true
      }
    }
    return false
  }
  // Slot sin itemIds/categoryIds: sin restricción de pertenencia
  return true
}

interface PromoSlotContext {
  slotMode: string
  validationGroups: any[]
  validationVariants: any[]
  /** itemId → variantes habilitadas (aplica itemOverrides.disabledVariantNames) */
  variantsByItem: Map<string, any[]>
  /** itemId → datos del item del menú (nombre, categoría, precio) */
  itemsById: Map<string, any>
  /** Items del slot en formato para resolveHalfPriceCustomizations */
  slotItemsList: any[]
}

/**
 * Construye el contexto de validación de un slot: modo de personalización,
 * grupos de customización válidos (override del promo + slot + categoría +
 * item, podados por itemOverrides) y variantes válidas por item.
 */
function buildSlotValidationContext(promotion: any, slot: any, itemId: string | undefined, menu: any): PromoSlotContext {
  const overrideGroups = promotion.overrideCustomizationGroups ?? []
  const slotMode: string = (slot as any).customizationMode
    ?? ((slot as any).allowCustomization === false ? 'none' : (slot as any).allowCustomization === true ? 'full' : null)
    ?? (promotion.allowCustomization === false ? 'none' : 'full')

  const slotOverrideGroups = slot.overrideCustomizationGroups ?? []
  let validationGroups: any[] = [...overrideGroups, ...slotOverrideGroups]
  const validationVariants: any[] = []
  const variantsByItem = new Map<string, any[]>()
  const itemsById = new Map<string, any>()
  const menuCats: any[] = menu?.categories ?? []
  const seenItemIds = new Set<string>()

  const trackItem = (item: any, categoryName: string) => {
    const mid = item._id?.toString?.() || item._id
    if (seenItemIds.has(mid)) return
    seenItemIds.add(mid)
    validationGroups.unshift(...(item.customizationGroups ?? []))
    let itemVariants = item.variants ?? []
    if (itemVariants.length > 0) {
      const ov = (slot.itemOverrides ?? []).find(
        (o: any) => (o.itemId?.toString?.() || o.itemId) === mid
      )
      const disabledNames = ov?.disabledVariantNames ?? []
      if (disabledNames.length > 0) {
        itemVariants = itemVariants.filter((v: any) => !disabledNames.includes(v.name))
      }
      variantsByItem.set(mid, itemVariants)
      validationVariants.push(...itemVariants)
    }
    itemsById.set(mid, {
      _id: mid,
      name: item.name,
      price: item.price,
      variants: itemVariants,
      customizationGroups: item.customizationGroups ?? [],
      categoryName,
    })
  }

  // Items desde slot.categoryIds (hereda grupos de la categoría)
  if (Array.isArray(slot.categoryIds)) {
    for (const cat of menuCats) {
      const catId = cat._id?.toString?.() || cat._id
      if (slot.categoryIds.some((id: any) => (id?.toString?.() || id) === catId)) {
        validationGroups.unshift(...(cat.customizationGroups ?? []))
        for (const item of cat.items ?? []) trackItem(item, cat.name)
        for (const sub of cat.subcategories ?? []) {
          for (const item of sub.items ?? []) trackItem(item, sub.name)
        }
      }
    }
  }

  // Items desde slot.itemIds
  if (Array.isArray(slot.itemIds)) {
    for (const cat of menuCats) {
      for (const item of cat.items ?? []) {
        const mid = item._id?.toString?.() || item._id
        if (slot.itemIds.some((id: any) => (id?.toString?.() || id) === mid)) {
          trackItem(item, cat.name)
        }
      }
      for (const sub of cat.subcategories ?? []) {
        for (const item of sub.items ?? []) {
          const mid = item._id?.toString?.() || item._id
          if (slot.itemIds.some((id: any) => (id?.toString?.() || id) === mid)) {
            trackItem(item, sub.name)
          }
        }
      }
    }
  }

  // Podar grupos/opciones deshabilitadas por itemOverrides del item de la línea
  if (Array.isArray(slot.itemOverrides) && slot.itemOverrides.length > 0 && itemId) {
    const ov = slot.itemOverrides.find((o: any) => (o.itemId?.toString?.() || o.itemId) === itemId)
    if (ov) {
      const disabledGids = (ov.disabledGroupIds ?? []).map((g: any) => g?.toString?.() || g)
      const disabledOids = ov.disabledOptionIds ?? []
      if (disabledGids.length > 0 || disabledOids.length > 0) {
        validationGroups = validationGroups
          .filter((g: any) => !disabledGids.includes(g._id?.toString?.()))
          .map((g: any) => {
            if (disabledOids.length === 0) return g
            return {
              ...g,
              options: (g.options ?? []).filter(
                (o: any) => !disabledOids.includes(o._id?.toString?.() || o.name)
              ),
            }
          })
      }
    }
  }

  return {
    slotMode,
    validationGroups,
    validationVariants,
    variantsByItem,
    itemsById,
    slotItemsList: [...itemsById.values()],
  }
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ tenant: string }> }
) {
  try {
    const { tenant: tenantSlug } = await params
    await connectDB()
    const locationId = request.nextUrl.searchParams.get('locationId')
    if (locationId && !mongoose.isValidObjectId(locationId)) {
      return NextResponse.json({ error: 'locationId inválido' }, { status: 400 })
    }

    const tenant = await Tenant.findOne({ slug: tenantSlug, status: { $in: ['active', 'paused'] } })
    if (!tenant) return NextResponse.json({ error: 'Tenant no encontrado' }, { status: 404 })

    const authError = await requireAuth(request, tenant._id.toString())
    if (authError) return authError

    // 19/11: el panel de pedidos del SaaS no lista las ventas del POS (se operan en el POS).
    const filter: Record<string, any> = { tenantId: tenant._id, deletedAt: null, status: { $nin: ['cancelled', 'open'] }, ...SAAS_ORDERS_ONLY }
    if (locationId) filter.locationId = locationId

    const sessionUser = await getSessionUser(request)

    // Oleada 1 (flag de 3 valores off|log|enforce): aislamiento estricto por sede.
    //   - locationId ajeno al scope del usuario => 403 (enforce) / log (log)
    //   - admin con sedes asignadas => listado restringido a sus sedes (solo enforce)
    const scopeMode = getStrictLocationIdMode(tenant as any)
    if (scopeMode !== 'off') {
      const scopeError = enforceLocationScope(sessionUser, locationId)
      if (scopeError) {
        if (scopeMode === 'enforce') return scopeError
        logScopeAllowed({ route: 'GET /orders', tenant: tenantSlug, locationId, userId: sessionUser?.id, role: sessionUser?.role })
      }
      const scopedAdminLocs = sessionUser?.role === 'admin' ? sessionUser.assignedLocations ?? [] : []
      if (scopeMode === 'enforce' && scopedAdminLocs.length > 0 && !locationId) {
        filter.locationId = { $in: scopedAdminLocs }
      }
    }

    // Restrict by assignedLocations for non-admin users
    if (sessionUser && sessionUser.role !== 'admin' && sessionUser.role !== 'superadmin') {
      const locs = sessionUser.assignedLocations ?? []
      if (locs.length > 0) {
        filter.locationId = { $in: locs }
      } else {
        // User has no locations assigned — force empty result
        filter._id = { $in: [] }
      }
    }

    const rawOrders = await Order.find(filter).sort({ createdAt: -1 }).limit(50).lean()
    const orders = rawOrders.map((raw: any) => stripRapiboyPrivate(raw)).map((o: any) => ({
      ...o,
      customer: {
        ...o.customer,
        name:  safeDecrypt(o.customer.name),
        phone: safeDecrypt(o.customer.phone),
        email: safeDecrypt(o.customer.email),
      },
    }))

    // Piggyback recent ratings for admin toast notifications (zero extra fetch)
    const recentRatings = await Rating.find({ tenantId: tenant._id })
      .sort({ createdAt: -1 })
      .limit(5)
      .select('orderId stars comment createdAt')
      .lean()

    // Enrich with order number
    const ratingOrderIds = recentRatings.map(r => r.orderId)
    const ratingOrders = await Order.find({ _id: { $in: ratingOrderIds } })
      .select('_id orderNumber')
      .lean()
    const ratingOrderMap = new Map(ratingOrders.map(o => [o._id.toString(), o]))

    const enrichedRatings = recentRatings.map(r => ({
      _id: r._id.toString(),
      stars: r.stars,
      comment: r.comment,
      createdAt: r.createdAt.toISOString(),
      orderNumber: ratingOrderMap.get(r.orderId.toString())?.orderNumber ?? '—',
    }))

    return NextResponse.json({ orders, recentRatings: enrichedRatings })
  } catch (error) {
    return NextResponse.json({ error: 'Error al obtener las órdenes' }, { status: 500 })
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ tenant: string }> }
) {
  let clubRedemptionIncremented = false
  let clubUsageIncremented = false
  // Red de beneficios: canje online confirmado (se devuelve si el pedido falla).
  let networkRedemption: { benefitId: string; ledgerId: string; title: string; discountCents: number } | null = null
  let networkRollbackOrder: { tenantId: unknown; orderNumber: string } | null = null
  let activeQrPromo: any = null
  let activeClubMember: any = null
  let tenantId: any = null
  try {
    const { tenant: tenantSlug } = await params
    await connectDB()

    // Gate centralizado — única fuente de verdad de "¿este tenant puede operar
    // públicamente?". Va antes del maintenanceMode para que un tenant no aprobado
    // jamás reciba una respuesta distinta de 404.
    const tenant = await Tenant.findOne({ slug: tenantSlug })
    if (!tenant || !isTenantPubliclyOperational(tenant)) {
      return NextResponse.json(
        { error: 'Tenant no encontrado', code: 'TENANT_NOT_OPERATIONAL' },
        { status: 404 }
      )
    }
    // Cobro automático, etapa 3: tienda pausada por falta de pago → sin pedidos
    // nuevos (mensaje neutro para el cliente; el POS va por su propia ruta).
    if (isBillingHoldActive(tenant as any)) {
      return NextResponse.json({ error: STORE_UNAVAILABLE_MESSAGE, code: 'STORE_UNAVAILABLE' }, { status: 423 })
    }

    // Regla de cobro de la mitad y mitad del comercio (la más cara, promedio o suma de medias).
    const halfPricing = halfPricingOf(tenant as { halfAndHalf?: { pricing?: string } })

    const platformCfg = await PlatformConfig.findById('platform').lean() as any
    if (platformCfg?.maintenanceMode) {
      return NextResponse.json(
        { error: 'Sistema en mantenimiento. Intentá nuevamente en unos minutos.', code: 'MAINTENANCE' },
        { status: 503 }
      )
    }

    const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
    const { success: orderRateOk } = await rateLimit(`order-create:${tenantSlug}:${ip}`, 10, 60_000)
    if (!orderRateOk) {
      return NextResponse.json(
        { error: 'Demasiados pedidos. Esperá un momento e intentá de nuevo.' },
        { status: 429 }
      )
    }

    // Resolver la QrPromo activa para calcular el descuento correcto
    const rawBody = await request.json()
    const parsed = createOrderSchema.safeParse(rawBody)
    if (!parsed.success) {
      console.error('[orders] Zod validation error:', parsed.error.flatten().fieldErrors)
      return NextResponse.json(
        { error: 'Datos inválidos', details: parsed.error.flatten().fieldErrors },
        { status: 400 }
      )
    }
    const body = parsed.data
    tenantId = tenant._id

    // ── Transferencias apagadas por deuda de comisiones (> $15.000) ──────
    // Mismo dato que el catálogo del checkout (lib/commission-weeks): aunque
    // alguien arme el pedido a mano, no entra una transferencia. Va antes de
    // cualquier efecto (cupones, club, stock). Se habilita sola al pagar.
    // ── MercadoPago pausado por el candado del split (lib/mp-split-guard) ──
    // Con candado y sin split vigente en la cuenta de la sede, no se cobra
    // con MercadoPago (nunca sin comisión). Antes de cualquier efecto.
    // (Solo si el pedido elige MercadoPago explícitamente: los pedidos
    // empresa diferidos no mandan medio. Igual create-preference lo vuelve a
    // controlar antes de cobrar.)
    if (body.paymentMethod === 'mercadopago' && isSplitRequired(tenant)) {
      const loc = body.locationId && mongoose.Types.ObjectId.isValid(String(body.locationId))
        ? await Location.findOne({ _id: body.locationId, tenantId: tenant._id }).select('settings.mpAccountId').lean<{ settings?: { mpAccountId?: string | null } }>()
        : null
      if (!canChargeWithMercadoPago(tenant, getMpAccountForLocation(tenant, loc?.settings?.mpAccountId ?? null))) {
        return NextResponse.json({ error: MP_PAUSED_CUSTOMER_MESSAGE, code: 'MP_PAUSED' }, { status: 409 })
      }
    }

    if ((body.paymentMethod || 'mercadopago') === 'transfer') {
      const lock = await loadTransferLock(tenant._id, tenant.timezone || undefined)
      if (lock.locked) {
        return NextResponse.json(
          { error: 'Este comercio no está recibiendo pagos por transferencia en este momento. Elegí MercadoPago u otro medio de pago.', code: 'TRANSFER_UNAVAILABLE' },
          { status: 409 }
        )
      }
    }

    // ── Member Token: validar token de miembro del club (header x-member-token) ──
    const memberTokenHeader = request.headers.get('x-member-token')
    if (memberTokenHeader) {
      const tokenResult = await verifyMemberToken(memberTokenHeader)
      if (tokenResult.valid) {
        const p = tokenResult.payload
        // Validar que el token pertenece a este tenant
        if (p.tenantId === tenantId.toString()) {
          const member = await LoyaltyMember.findOne({
            _id: p.memberId,
            tenantId: tenantId,
            status: 'active',
          }).lean()
          if (member) {
            // Validar que el phoneHash del token coincida con el phone del form
            const formPhoneHash = body.customer.phone ? hashPhone(body.customer.phone) : null
            if (formPhoneHash && formPhoneHash === p.phoneHash) {
              // Validar tokenVersion (revocación)
              if ((member as any).tokenVersion === p.version) {
                activeClubMember = member
              } else {
                console.warn('[orders] Member token version mismatch:', { memberId: p.memberId, expected: (member as any).tokenVersion, got: p.version })
              }
            } else {
              console.warn('[orders] Member token phoneHash mismatch:', { memberId: p.memberId })
            }
          }
        }
      }
    }

    function addSchedulingFilter(query: any) {
      const now = new Date()
      query.isEnabled = true
      query.$and = [
        { $or: [{ scheduledStart: null }, { scheduledStart: { $lte: now } }] },
        { $or: [{ scheduledEnd: null }, { scheduledEnd: { $gte: now } }] },
      ]
      return query
    }

    // Acota promos del tenant a la sede del pedido. locationId null (explícito)
    // o campo ausente = la promo aplica en todas las sedes.
    function locationScopeFilter(locationId: any): Record<string, any> | null {
      if (locationId === undefined || locationId === null) return null
      const raw = String(locationId)
      if (!mongoose.Types.ObjectId.isValid(raw)) return null
      const oid = new mongoose.Types.ObjectId(raw)
      return { $or: [{ locationId: oid }, { locationId: null }, { locationId: { $exists: false } }] }
    }

    // Resolver QrPromo activa: 1) por slug, 2) por source, 3) última habilitada
    // Incluye promos scope:'tenant' (acotadas a la sede del pedido) y scope:'global'
    const orderLocScope = locationScopeFilter(body.locationId)
    if (body.qrPromoApplied && !activeQrPromo) {
      if (body.promoSlug) {
        activeQrPromo = await QrPromo.findOne(addSchedulingFilter({
          $or: [
            { scope: 'tenant', tenantId, ...(orderLocScope ?? {}) },
            { scope: 'global', $or: [{ targetTenants: tenantId }, { targetTenants: { $size: 0 } }], ...(orderLocScope ?? {}) },
          ],
          slug: body.promoSlug.toLowerCase().trim(),
        })).sort({ createdAt: -1 }).lean()
      }

      if (!activeQrPromo && body.source) {
        activeQrPromo = await QrPromo.findOne(addSchedulingFilter({
          scope: 'tenant', tenantId, ...(orderLocScope ?? {}), sourceTriggers: body.source,
        })).sort({ createdAt: -1 }).lean()
        if (!activeQrPromo) {
          activeQrPromo = await QrPromo.findOne(addSchedulingFilter({
            scope: 'global',
            $or: [{ targetTenants: tenantId }, { targetTenants: { $size: 0 } }],
            ...(orderLocScope ?? {}),
            sourceTriggers: body.source,
          })).sort({ createdAt: -1 }).lean()
        }
      }

      if (!activeQrPromo) {
        activeQrPromo = await QrPromo.findOne(addSchedulingFilter({
          scope: 'tenant', tenantId, ...(orderLocScope ?? {}),
        })).sort({ createdAt: -1 }).lean()
        if (!activeQrPromo) {
          activeQrPromo = await QrPromo.findOne(addSchedulingFilter({
            scope: 'global',
            $or: [{ targetTenants: tenantId }, { targetTenants: { $size: 0 } }],
            ...(orderLocScope ?? {}),
          })).sort({ createdAt: -1 }).lean()
        }
      }
    }

    // ── Day-of-week check for resolved QrPromo ─────────────────────────
    if (activeQrPromo && !isPromoActiveToday((activeQrPromo as any).activeDays)) {
      activeQrPromo = null
    }

    // Resolver promoCode de superadmin (scope: 'global', lookup por code)
    // Se resuelve antes que qrPromoApplied para que el código tenga prioridad
    if (body.promoCode && !activeQrPromo) {
      const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
      const { success } = await rateLimit(`promocode:${ip}`, 10, 60_000)
      if (!success) {
        return NextResponse.json({ error: 'Demasiados intentos. Esperá un minuto.' }, { status: 429 })
      }

      const now = new Date()
      const promoByCode = await QrPromo.findOne({
        code: body.promoCode.toLowerCase().trim(),
        isEnabled: true,
        scope: 'global',
        $and: [
          { $or: [{ scheduledStart: null }, { scheduledStart: { $lte: now } }] },
          { $or: [{ scheduledEnd: null }, { scheduledEnd: { $gte: now } }] },
          { $or: [{ targetTenants: { $size: 0 } }, { targetTenants: tenantId }] },
          ...(orderLocScope ? [orderLocScope] : []),
        ],
      }).lean()

      if (!promoByCode) {
        return NextResponse.json({ error: 'Código inválido' }, { status: 400 })
      }

      // Atomic check-and-increment: evita TOCTOU en maxUses
      if (promoByCode.maxUses != null) {
        const updated = await QrPromo.findOneAndUpdate(
          { _id: promoByCode._id, $expr: { $lt: ['$usedCount', '$maxUses'] } },
          { $inc: { usedCount: 1 } },
          { new: true }
        )
        if (!updated) {
          return NextResponse.json({ error: 'Código agotado' }, { status: 400 })
        }
        // Usar el doc actualizado para el resto del flujo
        promoByCode.usedCount = updated.usedCount
      }

      activeQrPromo = promoByCode
    }

    const joinClub = body.joinClub === true

    // F5: Email obligatorio si se une al club (unifica identidad phone+email)
    if (joinClub && !body.customer.email?.trim()) {
      return NextResponse.json(
        { error: 'El email es obligatorio para unirse al club de fidelización' },
        { status: 400 }
      )
    }

    if (!body.locationId || !mongoose.isValidObjectId(body.locationId)) {
      return NextResponse.json({ error: 'Location no encontrada' }, { status: 404 })
    }

    const location = await Location.findOne({
      _id: body.locationId,
      tenantId: tenant._id,
      isActive: true,
    })
    if (!location) {
      return NextResponse.json({ error: 'Location no encontrada' }, { status: 404 })
    }

    // Oleada 1 (flag de 3 valores off|log|enforce): un operador con scope de sede
    // (ej. token POS de L1) no puede crear pedidos en otra sede. El checkout
    // público no tiene sesión (scopeUser null) y no se ve afectado.
    const scopeMode = getStrictLocationIdMode(tenant as any)
    if (scopeMode !== 'off') {
      const scopeUser = await getSessionUser(request)
      if (scopeUser) {
        const scopeError = enforceLocationScope(scopeUser, body.locationId)
        if (scopeError) {
          if (scopeMode === 'enforce') return scopeError
          logScopeAllowed({ route: 'POST /orders', tenant: tenantSlug, locationId: body.locationId, userId: scopeUser.id, role: scopeUser.role })
        }
      }
    }

    if (location.status === 'paused') {
      return NextResponse.json(
        { error: 'Este local está pausado temporalmente y no acepta pedidos.', code: 'LOCATION_PAUSED' },
        { status: 409 }
      )
    }

    // ── Gate E (server-side) ────────────────────────────────────────────────
    // 1. acceptsOrders real: configuración explícita del admin. Rechaza con
    //    409 ORDERS_CLOSED cuando la sede no está recibiendo pedidos.
    // 2. posLocationGate (opt-in, scoped solo al tenant en activación):
    //    si ninguna caja POS de la sede reportó heartbeat en los últimos 120s,
    //    rechaza con 409 NO_POS_ACTIVE.
    if (location.settings?.acceptsOrders === false) {
      return NextResponse.json(
        { error: 'Este local no está aceptando pedidos en este momento.', code: 'ORDERS_CLOSED' },
        { status: 409 }
      )
    }
    // Pausa automática sin conexión (28/11/2026): nadie del local dio señal
    // (POS / panel) en la ventana configurada → no se toman pedidos inmediatos
    // que nadie vería. Los programados para más tarde siguen entrando.
    if (body.orderTiming !== 'scheduled' && connectivityState(location as any).paused) {
      return NextResponse.json({ error: LOCATION_OFFLINE_MESSAGE, code: 'LOCATION_OFFLINE' }, { status: 409 })
    }
    if ((tenant as any).features?.posLocationGate === true) {
      const lastSeen = (location as any).pos?.lastSeenAt
      const posFresh = lastSeen && Date.now() - new Date(lastSeen).getTime() < POS_GATE_WINDOW_MS
      if (!posFresh) {
        return NextResponse.json(
          { error: 'No hay una caja POS activa en esta sede en este momento.', code: 'NO_POS_ACTIVE' },
          { status: 409 }
        )
      }
    }

    // Validar horario de atención para pedidos inmediatos
    if (body.orderTiming !== 'scheduled' && (body.mode === 'takeaway' || body.mode === 'delivery')) {
      const modeKey = body.mode === 'delivery' ? 'delivery' : 'takeaway'
      const slots = (location.serviceHours as any)?.[modeKey] as { days: number[]; open: string; close: string }[] | undefined
      if (slots && slots.length > 0 && !isServiceOpen(slots, location.timezone)) {
        return NextResponse.json(
          { error: `El local no está recibiendo pedidos de ${modeKey} en este momento. Revisá los horarios de atención.` },
          { status: 400 }
        )
      }
    }

    // Bloquear si el cliente tiene un pedido activo (identificado por phoneHash)
    if (body.customer.phone) {
      const ph = hashPhone(body.customer.phone)
      const activeOrder = await Order.findOne({
        tenantId: tenant._id,
        deletedAt: null,
        'customer.phoneHash': ph,
        status: { $in: ['awaiting_payment', 'pending', 'confirmed', 'preparing', 'ready'] },
      }).select('orderNumber status').lean() as any

      if (activeOrder) {
        return NextResponse.json(
          {
            error: 'Tenés un pedido activo. Retirá tu pedido antes de hacer uno nuevo.',
            activeOrderNumber: activeOrder.orderNumber,
            code: 'ACTIVE_ORDER_EXISTS',
          },
          { status: 409 }
        )
      }
    }

    const isBusinessOrder = body.mode === 'business'
    const isDeliveryOrder = body.mode === 'delivery'

    // Validar que delivery esté habilitado para esta sede y plan
    if (isDeliveryOrder) {
      if (!canAccess(tenant.plan as Plan, 'delivery')) {
        return NextResponse.json({ error: 'Delivery no disponible en tu plan actual.' }, { status: 403 })
      }
      const loc = await Location.findOne({ _id: body.locationId, tenantId: tenant._id, isActive: true }).lean() as any
      if (!loc || !loc.deliveryConfig?.enabled) {
        return NextResponse.json({ error: 'El delivery no está habilitado para esta sede.' }, { status: 400 })
      }
      if (!body.deliveryAddress) {
        return NextResponse.json({ error: 'Se requiere dirección de entrega para pedidos delivery.' }, { status: 400 })
      }
    }

    // Validar CorporateAccount para pedidos business
    if (isBusinessOrder) {
      if (!body.corporateAccountId) {
        return NextResponse.json({ error: 'Falta cuenta corporativa' }, { status: 400 })
      }
      const corpAccount = await CorporateAccount.findOne({
        _id: body.corporateAccountId,
        status: 'active',
      })
      if (!corpAccount || !corporateHasAccess(corpAccount, tenant._id)) {
        return NextResponse.json({ error: 'Cuenta corporativa inválida o suspendida' }, { status: 403 })
      }
    }

    // Buscar el menú real en la DB — los precios se toman de aquí, nunca del cliente
    const menu = await Menu.findOne({
      tenantId: tenant._id,
      locationId: body.locationId,
      isActive: true,
    })
    if (!menu) {
      return NextResponse.json({ error: 'Menú no encontrado para esta sede' }, { status: 404 })
    }

    // Construir un mapa de lookup: menuItemId (string) → { item, categoryName }
    const isTakeawayOrDelivery = body.mode === 'takeaway' || body.mode === 'delivery'
    const menuItemMap = new Map<string, any>()
    for (const category of menu.categories) {
      if (!category.isAvailable) continue
      if (isBusinessOrder && !category.isBusinessAvailable) continue
      for (const item of category.items) {
        let available = item.isAvailable
        if (isTakeawayOrDelivery) {
          available = available && item.isTakeawayAvailable !== false
        }
        if (isBusinessOrder) {
          available = available && item.isBusinessAvailable
        }
        if (available && item._id) {
          menuItemMap.set(item._id.toString(), { 
            ...item.toObject(), 
            categoryName: category.name,
            categoryId: category._id,
            categoryCustomizationGroups: category.customizationGroups || [],
            soldOutKeys: soldOutKeysFor(category.soldOutOptionIds, item.soldOutOptionIds),
            printRole: category.printRole || 'kitchen',
          })
        }
      }
      for (const subcategory of category.subcategories || []) {
        for (const item of subcategory.items) {
          let available = item.isAvailable
          if (isTakeawayOrDelivery) {
            available = available && item.isTakeawayAvailable !== false
          }
          if (isBusinessOrder) {
            available = available && item.isBusinessAvailable
          }
          if (available && item._id) {
            menuItemMap.set(item._id.toString(), {
              ...item.toObject(),
              categoryName: subcategory.name,
              categoryId: category._id,
              subcategoryId: subcategory._id,
              categoryCustomizationGroups: [
                ...(category.customizationGroups || []),
                ...(subcategory.customizationGroups || []),
                ...(item.customizationGroups || []),
              ],
              soldOutKeys: soldOutKeysFor(category.soldOutOptionIds, item.soldOutOptionIds),
              printRole: subcategory.printRole || category.printRole || 'kitchen',
            })
          }
        }
      }
    }

    // Nombres de TODOS los platos (también pausados): para avisar cuál no está sin mostrar el id.
    const allItemNames = menuItemNamesOf(menu)

    // Validar pedido programado si corresponde
    let scheduledPickupAt: Date | null = null
    let scheduledStatus: 'pending_schedule' | 'active' | null = null

    if (body.orderTiming === 'scheduled' && body.scheduledPickupAt) {
      scheduledPickupAt = new Date(body.scheduledPickupAt)

      const menuItemAvailability = body.items.map((clientItem: any) => {
        const menuItem = menuItemMap.get(clientItem.menuItemId?.toString())
        return menuItem
          ? { availabilityMode: menuItem.availabilityMode, availabilitySchedule: menuItem.availabilitySchedule }
          : { availabilityMode: 'always' as const, availabilitySchedule: undefined }
      })

      const validation = await validateScheduledPickupTime(body.locationId, scheduledPickupAt, menuItemAvailability, body.mode as any, location.timezone)
      if (!validation.valid) {
        return NextResponse.json({ error: validation.error }, { status: 400 })
      }

      scheduledStatus = 'pending_schedule'
    }

    // ── Promociones: prefetch + precio único por bundle ─────────────────────
    // Las líneas legacy de promo (una por unidad, sin _bundle) se agrupan por
    // promotionId: se valida requiredQuantity por slot y se reparte
    // promotion.price UNA sola vez por bundle entre las unidades (el total
    // nunca vuelve a ser cantidad_de_unidades × promotion.price).
    const promotionsById = new Map<string, any>()
    const promoLinesByPromo = new Map<string, any[]>()
    const promoLegacyAlloc = new Map<any, Array<{ price: number; quantity: number }>>()
    for (const item of body.items) {
      if (item.type !== 'promotion' || !item.promotionId) continue
      const group = promoLinesByPromo.get(item.promotionId)
      if (group) group.push(item)
      else promoLinesByPromo.set(item.promotionId, [item])
    }
    if (promoLinesByPromo.size > 0) {
      const foundPromos = await Promotion.find({
        _id: { $in: [...promoLinesByPromo.keys()] },
        tenantId: tenant._id,
        isActive: true,
      }).lean()
      for (const p of foundPromos) promotionsById.set(p._id.toString(), p)

      // 20/11/2026: canal de la promo (delivery / para retirar / salón). El
      // checkout ya lo avisa; esto cubre carritos viejos o armados a mano.
      for (const p of foundPromos) {
        const channels = promotionChannels(p)
        if (!isOfferedInMode(channels, body.mode ?? 'takeaway')) {
          return NextResponse.json(
            {
              error: `${channelMismatchMessage('promo', (p as any).title, channels)} Cambiá la modalidad o quitala del pedido.`,
              code: 'OFFER_CHANNEL',
              promotionId: String(p._id),
              channels,
            },
            { status: 400 }
          )
        }
      }

      for (const [promoId, lines] of promoLinesByPromo) {
        const promotion = promotionsById.get(String(promoId))
        if (!promotion) continue // el loop de items devuelve el 400
        if (!promotion.slots?.length) continue // promo sin slots: 1 línea = 1 combo, precio ya correcto

        const hasBundleLine = lines.some((l: any) => Array.isArray((l as any)._bundle))
        if (hasBundleLine) {
          if (lines.length > 1) {
            return NextResponse.json(
              { error: `No se puede mezclar el combo de "${promotion.title}" con ítems sueltos de la misma promoción. Eliminá la línea y volvé a agregarla.` },
              { status: 400 }
            )
          }
          continue // el bundle se valida y factura en el loop de items
        }

        // Contar unidades por slot (inferencia de slot igual que en el loop)
        const slotUnits = new Map<string, number>()
        for (const line of lines) {
          const lineAny = line as any
          const slot = resolvePromoSlot(promotion, lineAny, lineAny.menuItemId?.toString(), menu)
          if (!slot) {
            return NextResponse.json(
              { error: `No se pudo identificar el ítem "${lineAny._itemName || ''}" en la promoción "${promotion.title}". Probá eliminarlo y agregarlo nuevamente.` },
              { status: 400 }
            )
          }
          slotUnits.set(slot.name, (slotUnits.get(slot.name) ?? 0) + line.quantity)
        }

        // requiredQuantity por slot → cantidad de bundles
        let bundles: number | null = null
        for (const slot of promotion.slots) {
          const req = slot.requiredQuantity ?? 1
          const units = slotUnits.get(slot.name) ?? 0
          if (units === 0 || units % req !== 0) {
            return NextResponse.json(
              { error: `La promoción "${promotion.title}" está incompleta en "${slot.name}": necesita múltiplos de ${req} ítem(s) y recibió ${units}. Eliminá la línea y volvé a armar el combo.` },
              { status: 400 }
            )
          }
          const slotBundles = units / req
          if (bundles === null) bundles = slotBundles
          else if (bundles !== slotBundles) {
            return NextResponse.json(
              { error: `La promoción "${promotion.title}" tiene cantidades inconsistentes entre pasos. Eliminá la línea y volvé a armar el combo.` },
              { status: 400 }
            )
          }
        }

        // Repartir bundles × promotion.price entre las unidades del grupo
        const totalUnits = lines.reduce((sum, l) => sum + l.quantity, 0)
        const total = (bundles as number) * promotion.price
        const baseUnit = Math.floor(total / totalUnits)
        let remainder = total - baseUnit * totalUnits
        for (const line of lines) {
          const withExtra = Math.min(remainder, line.quantity)
          remainder -= withExtra
          const parts: Array<{ price: number; quantity: number }> = []
          if (withExtra > 0) parts.push({ price: baseUnit + 1, quantity: withExtra })
          const rest = line.quantity - withExtra
          if (rest > 0) parts.push({ price: baseUnit, quantity: rest })
          promoLegacyAlloc.set(line, parts)
        }
      }
    }

    // ── 21/11/2026: descuento % de carta (promos type 'discount') ──────────
    // Vigentes en la sede, en fecha/día/horario de la sede y en el canal del
    // pedido. El % va sobre el precio del plato o variante (no los agregados).
    const orderTz = (location as any)?.timezone || (tenant as any)?.timezone
    const menuDiscountPromos = (await Promotion.find({
      tenantId: tenant._id,
      type: 'discount',
      isActive: true,
      ...(orderLocScope ?? {}),
    }).select('title type channels activeDays activeTimeStart activeTimeEnd scheduledStart scheduledEnd discountTargets stackable').lean())
      .filter((p: any) => isPromoScheduledNow(p, orderTz) && isOfferedInMode(promotionChannels(p), body.mode ?? 'takeaway'))

    // Validar cada item del pedido y calcular precios desde la DB
    const comboIds = body.items.filter((i: any) => i.type === 'combo').map((i: any) => i.comboId)
    const combosById = new Map<string, any>()
    if (comboIds.length > 0) {
      const combos = await Combo.find({
        _id: { $in: comboIds },
        tenantId: (tenant as any)._id,
        $or: [{ locationId: null }, { locationId: body.locationId }],
      }).lean()
      for (const combo of combos) combosById.set(String((combo as any)._id), combo)
    }

    const resolvedItems: any[] = []
    for (const clientItem of body.items) {
      // La línea de premio que el cliente trae en el carrito (Opción 2) es solo
      // informativa: la canónica se arma más abajo desde `rewardItems`, ya
      // validados contra la DB. Si se procesara acá daría 400 por falta de
      // menuItemId y duplicaría la línea $0.
      if (clientItem.type === 'reward') continue
      if (clientItem.type === 'combo') {
        try {
          resolvedItems.push(
            ...buildOnlineComboLines({
              combo: combosById.get(String(clientItem.comboId)),
              units: (clientItem as any)._comboUnits ?? [],
              quantity: clientItem.quantity,
              mode: body.mode ?? 'takeaway',
              menuItemMap,
              timezone: (location as any)?.timezone || COMBO_DEFAULT_TIMEZONE,
              addedFrom: clientItem.addedFrom ?? null,
              resolveCustomizations,
            })
          )
        } catch (err) {
          if (err instanceof ComboOrderError) return NextResponse.json({ error: err.message }, { status: 400 })
          throw err
        }
        continue
      }
      const itemType = clientItem.type === 'promotion' ? 'promotion' : 'menuItem'

      if (itemType === 'promotion') {
        const promotion = promotionsById.get(String(clientItem.promotionId))
        if (!promotion) {
          return NextResponse.json(
            { error: unavailableItemMessage(null, (clientItem as { name?: string }).name, 'promotion'), unavailablePromotionId: String(clientItem.promotionId ?? '') },
            { status: 400 }
          )
        }

        // Fechas + días + horario en la hora de la sede
        if (!isPromoScheduledNow(promotion as any, (location as any)?.timezone || (tenant as any)?.timezone)) {
          const p = promotion as any
          return NextResponse.json(
            {
              error: `La promoción "${promotion.title}" no está disponible en este momento: vale ${describePromoDays(p.activeDays)}, ${describePromoHours(p.activeTimeStart, p.activeTimeEnd)}. Quitala del pedido para continuar.`,
              code: 'PROMO_OUT_OF_SCHEDULE',
              promotionId: String(p._id),
            },
            { status: 400 }
          )
        }

        // Security guard: only 'sale' promotions can be purchased
        if (promotion.type !== 'sale') {
          return NextResponse.json(
            { error: `La promoción "${promotion.title}" es de tipo "${promotion.type}" y no puede agregarse al carrito.` },
            { status: 400 }
          )
        }

        const quantity = clientItem.quantity
        const price = promotion.price
        const clientAny = clientItem as any

        // ── Validación de slots / customizaciones ─────────────────────────
        const resolvedCustomizations: any[] = []
        let resolvedSelectedVariant: any = null

        let validationGroups: any[] = [...(promotion.overrideCustomizationGroups ?? [])]
        let validationVariants: any[] = []
        let slotMode: string = 'full'
        let slot: any = null
        let slotCtx: PromoSlotContext | null = null

        // ── Bundle nuevo: 1 línea de carrito = 1 combo entero ─────────────
        // Se valida cada unidad contra sus slots y se cobra promotion.price
        // UNA sola vez por bundle, repartido por unidad (extraPrice congelado
        // en 0: dentro de una promo el precio es promotion.price, siempre).
        if (Array.isArray(clientAny._bundle)) {
          if (!promotion.slots?.length) {
            return NextResponse.json(
              { error: `La promoción "${promotion.title}" no admite selección de ítems` },
              { status: 400 }
            )
          }
          const slotByName = new Map<string, any>()
          for (const s of promotion.slots) slotByName.set(s.name, s)
          const seenBundleSlots = new Set<string>()
          for (const entry of clientAny._bundle) {
            if (seenBundleSlots.has(entry.slotName)) {
              return NextResponse.json(
                { error: `Slot duplicado "${entry.slotName}" en la promoción "${promotion.title}"` },
                { status: 400 }
              )
            }
            if (!slotByName.has(entry.slotName)) {
              return NextResponse.json(
                { error: `Slot "${entry.slotName}" ya no existe en la promoción "${promotion.title}". Eliminá la línea y volvé a agregarla.` },
                { status: 400 }
              )
            }
            seenBundleSlots.add(entry.slotName)
          }
          // La selección puede venir como UN combo (el carrito sube la
          // cantidad de una línea idéntica: «2 promos iguales») o con las
          // unidades de todos los combos. Bug 26/10: con cantidad 2 y la
          // selección de 1 combo se rechazaba («solo deja agregar 1»).
          const perCombo = promotion.slots.every((s: any) => {
            const entry = clientAny._bundle.find((e: any) => e.slotName === s.name)
            return (entry?.units?.length ?? 0) === (s.requiredQuantity ?? 1)
          })
          const repeat = perCombo ? quantity : 1
          for (const s of promotion.slots) {
            const expected = (s.requiredQuantity ?? 1) * (perCombo ? 1 : quantity)
            const entry = clientAny._bundle.find((e: any) => e.slotName === s.name)
            const received = entry?.units?.length ?? 0
            if (received !== expected) {
              return NextResponse.json(
                { error: `La promoción "${promotion.title}" requiere ${s.requiredQuantity ?? 1} ítem(s) por unidad en "${s.name}" — recibidos ${received}, esperados ${expected}` },
                { status: 400 }
              )
            }
          }

          const comboUnits: any[] = clientAny._bundle.flatMap((entry: any) =>
            (entry.units ?? []).map((u: any) => ({ ...u, _slotName: entry.slotName }))
          )
          const allUnits: any[] = Array.from({ length: repeat }, () => comboUnits).flat()
          // Agregados con precio: se cobran aparte salvo que la promo los incluya.
          const chargeExtras = (promotion as any).chargeCustomizationExtras !== false
          const totalUnits = allUnits.length
          const totalBundle = quantity * promotion.price
          const baseUnit = Math.floor(totalBundle / totalUnits)
          let remainder = totalBundle - baseUnit * totalUnits

          for (const unit of allUnits) {
            const unitSlot = slotByName.get(unit._slotName)!
            const unitItemId = unit.menuItemId?.toString()
            if (!slotItemBelongs(unitSlot, unitItemId, menu)) {
              return NextResponse.json(
                { error: `Ítem "${unit.itemName || unitItemId}" no pertenece al slot "${unit._slotName}"` },
                { status: 400 }
              )
            }
            const ctx = buildSlotValidationContext(promotion, unitSlot, unitItemId, menu)
            const itemInfo = ctx.itemsById.get(unitItemId ?? '')
            if (!itemInfo) {
              return NextResponse.json(
                { error: `Ítem "${unit.itemName || unitItemId}" no está disponible en el menú` },
                { status: 400 }
              )
            }

            // Customizaciones (solo modo 'full'): se validan para la cocina
            // pero NO alteran el precio — dentro de la promo el precio final
            // es promotion.price por bundle.
            const resolvedUnitCustomizations: any[] = []
            let unitExtra = 0
            if (ctx.slotMode === 'full' && Array.isArray(unit.customizations) && unit.customizations.length > 0) {
              let halfResult: ReturnType<typeof resolveHalfPriceCustomizations> = null
              try {
                halfResult = resolveHalfPriceCustomizations(unit.customizations, ctx.slotItemsList, halfPricing)
              } catch (err: any) {
                return NextResponse.json({ error: err.message }, { status: 400 })
              }
              if (halfResult) {
                resolvedUnitCustomizations.push(...halfResult.resolved)
              } else if (ctx.validationGroups.length > 0) {
                try {
                  const result = resolveCustomizations(unit.customizations, ctx.validationGroups)
                  resolvedUnitCustomizations.push(...result.resolved)
                  // Precio del agregado según la carta (nunca el que manda el cliente).
                  if (chargeExtras) unitExtra = Math.round(result.extraPrice)
                } catch (err: any) {
                  if (err.name === 'ValidationError') {
                    return NextResponse.json({ error: err.message }, { status: 400 })
                  }
                  throw err
                }
              } else {
                resolvedUnitCustomizations.push(...unit.customizations)
              }
            }

            // Variante: requerida solo si el propio item del unit tiene variantes
            const unitVariants = ctx.variantsByItem.get(unitItemId ?? '') ?? []
            let resolvedUnitVariant: any = null
            if (unitVariants.length > 0) {
              if (!unit.selectedVariant) {
                return NextResponse.json(
                  { error: `La promoción "${promotion.title}" requiere seleccionar una variante para "${itemInfo?.name || unit.itemName || ''}"` },
                  { status: 400 }
                )
              }
              const dbVariant = unitVariants.find((v: any) => v.name === unit.selectedVariant.name)
              if (!dbVariant) {
                return NextResponse.json(
                  { error: `Variante inválida "${unit.selectedVariant.name}" para la promoción "${promotion.title}"` },
                  { status: 400 }
                )
              }
              resolvedUnitVariant = { name: dbVariant.name, price: dbVariant.price }
            }

            const unitPrice = baseUnit + (remainder > 0 ? 1 : 0)
            if (remainder > 0) remainder--

            const unitName = itemInfo?.name || unit.itemName || ''
            resolvedItems.push({
              menuItemId: itemInfo?._id ?? unitItemId ?? null,
              promotionId: promotion._id.toString(),
              itemType: 'promotion',
              categoryName: itemInfo?.categoryName || '',
              name: unitName ? `${promotion.title} - ${unitName}` : promotion.title,
              description: (promotion as any).description || (promotion as any).shortDescription || '',
              shortDescription: (promotion as any).shortDescription || '',
              basePrice: unitPrice,
              extraPrice: unitExtra,
              price: unitPrice + unitExtra,
              quantity: 1,
              subtotal: unitPrice + unitExtra,
              customizations: resolvedUnitCustomizations,
              selectedVariant: resolvedUnitVariant,
              printRole: 'kitchen',
              addedFrom: clientItem.addedFrom ?? null,
              promotionTitle: promotion.title,
              slotName: unit._slotName,
              hasCategoryDiscount: false,
            })
          }
          continue
        }

        if (promotion.slots?.length > 0) {
          const itemName = clientAny._itemName
          const itemId = clientItem.menuItemId?.toString()

          // Resolver slot (_slotName exacto o inferencia por itemIds/categoryIds)
          slot = resolvePromoSlot(promotion, clientAny, itemId, menu)
          if (!slot) {
            return NextResponse.json(
              { error: `No se pudo identificar el ítem "${itemName}" en la promoción "${promotion.title}". Probá eliminarlo y agregarlo nuevamente.` },
              { status: 400 }
            )
          }

          // Validate item belongs to slot
          if (!slotItemBelongs(slot, itemId, menu)) {
            return NextResponse.json(
              { error: `Ítem "${itemName}" no pertenece al slot "${slot.name}"` },
              { status: 400 }
            )
          }

          // Contexto de validación: modo, grupos y variantes habilitadas
          const ctx = buildSlotValidationContext(promotion, slot, itemId, menu)
          slotMode = ctx.slotMode
          validationGroups = ctx.validationGroups
          validationVariants = ctx.validationVariants
          slotCtx = ctx

        }

        // Validate customizations (only for 'full' mode)
        // Precio congelado: dentro de una promo el precio final siempre es
        // promotion.price (una vez por bundle). Las customizaciones se validan
        // y guardan para la cocina, pero no suman extraPrice ni cambian price.
        if (slotMode === 'full' && Array.isArray(clientItem.customizations) && clientItem.customizations.length > 0) {
          // Check for half-price "mitad y mitad" first
          const slotItems = slotCtx?.slotItemsList ?? (slot?.resolvedItems ?? [])
          let halfResult: ReturnType<typeof resolveHalfPriceCustomizations> = null
          try {
            halfResult = resolveHalfPriceCustomizations(clientItem.customizations, slotItems, halfPricing)
          } catch (err: any) {
            return NextResponse.json({ error: err.message }, { status: 400 })
          }
          if (halfResult) {
            resolvedCustomizations.push(...halfResult.resolved)
          } else if (validationGroups.length > 0) {
            try {
              const result = resolveCustomizations(clientItem.customizations, validationGroups)
              resolvedCustomizations.push(...result.resolved)
            } catch (err: any) {
              if (err.name === 'ValidationError') {
                return NextResponse.json({ error: err.message }, { status: 400 })
              }
              throw err
            }
          } else {
            resolvedCustomizations.push(...clientItem.customizations)
          }
        }

        // Validate variant — always, regardless of slotMode
        if (validationVariants.length > 0) {
          const selectedVariant = clientItem.selectedVariant
          if (!selectedVariant) {
            return NextResponse.json(
              { error: `La promoción "${promotion.title}" requiere seleccionar una variante` },
              { status: 400 }
            )
          }
          const dbVariant = validationVariants.find(
            (v: any) => v.name === selectedVariant.name
          )
          if (!dbVariant) {
            return NextResponse.json(
              { error: `Variante inválida "${selectedVariant.name}" para la promoción "${promotion.title}"` },
              { status: 400 }
            )
          }
          resolvedSelectedVariant = { name: dbVariant.name, price: dbVariant.price }
        }

        const promoItemName = clientAny._itemName
          ? `${promotion.title} - ${clientAny._itemName}`
          : promotion.title

        const promoLine = {
          menuItemId: null,
          promotionId: promotion._id.toString(),
          itemType: 'promotion',
          categoryName: clientAny._itemCategoryName || '',
          name: promoItemName,
          description: (promotion as any).description || (promotion as any).shortDescription || '',
          shortDescription: (promotion as any).shortDescription || '',
          customizations: resolvedCustomizations,
          selectedVariant: resolvedSelectedVariant,
          printRole: 'kitchen',
          addedFrom: clientItem.addedFrom ?? null,
          promotionTitle: clientAny._promotionTitle || promotion.title,
          slotName: clientAny._slotName || slot?.name || null,
          hasCategoryDiscount: false,
        }

        const alloc = promoLegacyAlloc.get(clientItem)
        if (alloc) {
          // Legacy por unidad: el pre-proceso ya repartió promotion.price entre
          // las unidades del bundle — cada línea recibe su parte (sin extraPrice)
          for (const part of alloc) {
            resolvedItems.push({
              ...promoLine,
              basePrice: part.price,
              extraPrice: 0,
              price: part.price,
              quantity: part.quantity,
              subtotal: part.price * part.quantity,
            })
          }
        } else {
          // Promo sin slots: 1 línea = 1 combo a promotion.price
          resolvedItems.push({
            ...promoLine,
            basePrice: price,
            extraPrice: 0,
            price,
            quantity,
            subtotal: price * quantity,
          })
        }
      } else {
        if (!clientItem.menuItemId) {
          return NextResponse.json(
            { error: 'Item inválido: falta menuItemId' },
            { status: 400 }
          )
        }
        const menuItem = menuItemMap.get(clientItem.menuItemId.toString())
        if (!menuItem) {
          return NextResponse.json(
            { error: unavailableItemMessage(allItemNames.get(clientItem.menuItemId.toString()), (clientItem as { name?: string }).name), unavailableMenuItemId: clientItem.menuItemId.toString() },
            { status: 400 }
          )
        }

        const quantity = clientItem.quantity  // ya validado como number.int().min(1) por Zod

          // ── Precio base: si el item tiene variantes, el precio viene de la variante seleccionada ──
          let basePrice: number
          let resolvedSelectedVariant: any = null
          let dbVariant: any = null

          const hasVariants = (menuItem.variants ?? []).length > 0

          if (hasVariants) {
            const selectedVariant = clientItem.selectedVariant
            if (!selectedVariant) {
              return NextResponse.json(
                { error: `El item "${menuItem.name}" requiere seleccionar una variante` },
                { status: 400 }
              )
            }
            // Multi-rubro: una variante del catálogo se identifica por su id
            // (estable aunque cambie el nombre); el resto, por nombre como siempre.
            dbVariant = (selectedVariant.variantId
              ? menuItem.variants.find((v: any) => v.variantId && String(v.variantId) === String(selectedVariant.variantId))
              : null) ?? menuItem.variants.find(
              (v: any) => v.name === selectedVariant.name
            )
            if (!dbVariant) {
              return NextResponse.json(
                { error: `Variante inválida "${selectedVariant.name}" para "${menuItem.name}"` },
                { status: 400 }
              )
            }
            // 23/11/2026: precio de salón en 0 con precio para llevar → vale ese
            // (antes un plato así se cobraba $0 en salón). lib: menu-price.
            basePrice = channelPrice(dbVariant, body.mode)

            resolvedSelectedVariant = {
              name: dbVariant.name,
              price: dbVariant.price,
              ...(dbVariant.takeawayPrice != null ? { takeawayPrice: dbVariant.takeawayPrice } : {}),
              ...(dbVariant.businessPrice != null ? { businessPrice: dbVariant.businessPrice } : {}),
              ...(dbVariant.variantId ? { variantId: String(dbVariant.variantId) } : {}),
            }
          } else {
            // Precio base depende del modo (takeaway/delivery vs dine-in vs business)
            basePrice = channelPrice(menuItem, body.mode)
        }
          
        let extraPrice = 0
        const resolvedCustomizations: any[] = []

        if (Array.isArray(clientItem.customizations) && clientItem.customizations.length > 0) {
          try {
            // Check for half-price "mitad y mitad" customizations first
            const allMenuItems = [...menuItemMap.values()]
            const halfResult = resolveHalfPriceCustomizations(clientItem.customizations, allMenuItems, halfPricing)
            if (halfResult) {
              resolvedCustomizations.push(...halfResult.resolved)
              extraPrice += halfResult.extraPrice
              // Override basePrice: mitad y mitad uses MAX of Grande prices, not basePrice
              basePrice = 0
            } else {
              // Normal customization flow
              const allCustomizationGroups = [
                ...(menuItem.categoryCustomizationGroups || []),
                ...(menuItem.customizationGroups || []),
                ...(dbVariant?.customizationGroups || []),
              ]
              const result = resolveCustomizations(clientItem.customizations, allCustomizationGroups, new Set<string>(menuItem.soldOutKeys ?? []))
              resolvedCustomizations.push(...result.resolved)
              extraPrice += result.extraPrice
            }
          } catch (err: any) {
            if (err.name === 'ValidationError' || err instanceof Error) {
              return NextResponse.json({ error: err.message }, { status: 400 })
            }
            throw err
          }
        }

        // ── Descuento % de carta: solo sobre el plato/variante (los agregados
        // suman su precio normal). Mitad y mitad (basePrice 0) no participa.
        let menuDiscount: (MenuDiscountMatch & { listBasePrice: number }) | null = null
        if (basePrice > 0 && menuDiscountPromos.length > 0) {
          const match = resolveMenuDiscount(menuDiscountPromos, {
            categoryId: menuItem.categoryId,
            subcategoryId: menuItem.subcategoryId,
            itemId: menuItem._id,
            variantName: resolvedSelectedVariant?.name ?? null,
          })
          if (match) {
            menuDiscount = { ...match, listBasePrice: basePrice }
            basePrice = applyPercent(basePrice, match.percent)
          }
        }
        // El carrito mostró un descuento que ya no vale o que hoy es menor
        // (terminó el horario, se bajó el %, se pausó): mejor avisar que cobrar
        // MÁS de lo que vio el cliente. Si ahora le toca uno igual o mejor, se aplica.
        const claimedDiscount = (clientItem as any).menuDiscountPromotionId as string | undefined
        const claimedPercent = Number((clientItem as any).menuDiscountPercent ?? 0)
        if (claimedDiscount && (!menuDiscount || menuDiscount.percent < claimedPercent)) {
          return NextResponse.json(
            {
              error: `Cambió el precio de "${menuItem.name}": el descuento que tenía en tu carrito ya no está vigente. Quitalo y volvé a agregarlo para ver el precio actual.`,
              code: 'MENU_DISCOUNT_CHANGED',
              menuItemId: String(menuItem._id),
            },
            { status: 409 }
          )
        }

        const price = basePrice + extraPrice
        const subtotal = price * quantity

        resolvedItems.push({
          menuItemId: menuItem._id,
          promotionId: null,
          itemType: 'menuItem',
          categoryName: menuItem.categoryName || '',
          categoryId: menuItem.categoryId || null,
          // 21/11/2026: el descuento del Club «por subcategoría» nunca aplicaba
          // porque la línea no traía su subcategoría.
          subcategoryId: menuItem.subcategoryId || null,
          name: menuItem.name,
          description: menuItem.description || '',
          basePrice,
          extraPrice,
          price,
          quantity,
          subtotal,
          customizations: resolvedCustomizations,
          selectedVariant: resolvedSelectedVariant,
          // Multi-rubro: producto y variante del catálogo comercial (solo ítems proyectados).
          ...catalogLineFields(menuItem, resolvedSelectedVariant),
          printRole: menuItem.printRole || 'kitchen',
          addedFrom: clientItem.addedFrom ?? null,
          // Descuento de carta no acumulable: el QR (y Mercado Pago) no lo vuelven a rebajar.
          hasCategoryDiscount: !!menuDiscount && !menuDiscount.stackable,
          ...(menuDiscount ? {
            menuDiscount: {
              promotionId: menuDiscount.promotionId,
              title: menuDiscount.title,
              percent: menuDiscount.percent,
              stackable: menuDiscount.stackable,
              listBasePrice: menuDiscount.listBasePrice,
            },
          } : {}),
        })
      }
    }

    // Total calculado 100% en el servidor
    const subtotal = resolvedItems.reduce((sum, item) => sum + item.subtotal, 0)
    // 21/11/2026: un plato con descuento de carta NO acumulable queda afuera
    // de Club, cupón QR, premio escondido y descuento por efectivo.
    const blocksOtherDiscounts = (item: any) => !!item.menuDiscount && !item.menuDiscount.stackable
    const stackableSubtotal = resolvedItems
      .filter(item => !blocksOtherDiscounts(item))
      .reduce((sum, item) => sum + item.subtotal, 0)
    const paymentMethod = body.paymentMethod || 'mercadopago'

    // ── Red de beneficios: validación temprana del beneficio elegido ──────
    // Antes de cualquier descuento con efectos (cupos, reservas): si el
    // beneficio no es del cliente, de este comercio o ya no está vigente, se
    // rechaza acá sin dejar nada a medias. El monto se calcula más abajo.
    const networkUserId = body.networkBenefitId ? ((await getIdentitySession())?.user?.id ?? null) : null
    if (body.networkBenefitId) {
      try {
        await redeemBenefitOnline({ tenantId: String(tenant._id), userId: networkUserId, benefitId: body.networkBenefitId, purchaseTotalCents: Math.max(1, stackableSubtotal), saleRef: '', dryRun: true })
      } catch (err) {
        if (!(err instanceof BenefitError)) throw err
        if (err.code !== 'min_purchase') {
          return NextResponse.json({ error: err.message, code: `network_${err.code}` }, { status: err.status })
        }
      }
    }

    let discountAmount = 0
    let clubDiscountApplied = false
    let qrPromoApplied = false

    // ── Descuento propio del restaurante para pago en efectivo ──────────
    // Se aplica antes de QR promo e Hidden Rewards, sobre el subtotal.
    // Solo si el método de pago es cash y la sede (o el tenant por fallback) tiene descuento.
    let cashDiscount = 0
    const cashConfig = resolveCashConfig((tenant as any)?.cash, (location as any)?.settings?.cash)
    if (paymentMethod === 'cash' && cashConfig.discountPercent > 0) {
      cashDiscount = Math.floor(stackableSubtotal * (cashConfig.discountPercent / 100))
      discountAmount += cashDiscount
    }

    // Validar maxUsesPerConsumer si se usó un código promocional
    if (activeQrPromo?.code && body.customer.phone) {
      const consumerUses = await Order.countDocuments({
        promoSlug: activeQrPromo.slug,
        'customer.phoneHash': hashPhone(body.customer.phone),
        status: { $ne: 'cancelled' },
        'payment.status': { $ne: 'cancelled' },
      })
      if (consumerUses >= (activeQrPromo.maxUsesPerConsumer ?? 1)) {
        // Devolver el uso atómico si ya se incrementó
        if (body.promoCode && activeQrPromo.maxUses != null) {
          await QrPromo.updateOne({ _id: activeQrPromo._id }, { $inc: { usedCount: -1 } }).catch(() => {})
        }
        return NextResponse.json({ error: 'Ya usaste este código' }, { status: 400 })
      }
    }

    // ── CLUB DISCOUNT: validación completa para promos memberOnly ──────────
    // Orden: token → member status → cooldown → maxUsesPerConsumer → scope → maxRedemptions (atómico)
    if (activeQrPromo?.memberOnly && (activeQrPromo.discountPercentage || 0) > 0) {
      // 1. Requerir miembro activo del club (token validado en Fase 1)
      if (!activeClubMember) {
        return NextResponse.json({ error: 'Se requiere ser miembro del club para usar esta promo' }, { status: 403 })
      }

      // 2. Validar cooldown: horas desde createdAt del miembro
      const hoursSinceJoin = (Date.now() - new Date(activeClubMember.createdAt).getTime()) / (1000 * 60 * 60)
      const cooldownHours = activeQrPromo.cooldownHours ?? 24
      if (hoursSinceJoin < cooldownHours) {
        const hoursRemaining = Math.ceil(cooldownHours - hoursSinceJoin)
        return NextResponse.json({
          error: `Descuento disponible en ${hoursRemaining} hora${hoursRemaining !== 1 ? 's' : ''}`,
          code: 'COOLDOWN_ACTIVE',
          hoursRemaining,
        }, { status: 400 })
      }

      // 3. Validar maxUsesPerConsumer (forzado para promos club, sin importar si tiene code)
      if (body.customer.phone) {
        const memberUses = await Order.countDocuments({
          promoSlug: activeQrPromo.slug,
          'customer.phoneHash': hashPhone(body.customer.phone),
          status: { $ne: 'cancelled' },
          'payment.status': { $ne: 'cancelled' },
        })
        if (memberUses >= (activeQrPromo.maxUsesPerConsumer ?? 1)) {
          return NextResponse.json({ error: 'Ya usaste esta promo de club' }, { status: 400 })
        }
      }

      // 4. Validar scope: ¿hay items elegibles en el carrito?
      let eligibleSubtotal = 0
      if (activeQrPromo.clubScope === 'all') {
        eligibleSubtotal = resolvedItems
          .filter(item => !['promotion', 'combo'].includes(item.itemType) && !blocksOtherDiscounts(item))
          .reduce((sum, item) => sum + item.subtotal, 0)
      } else if (activeQrPromo.clubScope === 'category' && activeQrPromo.clubScopeCategoryIds?.length) {
        const eligibleCategoryIds = new Set(activeQrPromo.clubScopeCategoryIds.map(id => id.toString()))
        eligibleSubtotal = resolvedItems
          .filter(item => !['promotion', 'combo'].includes(item.itemType) && !blocksOtherDiscounts(item) && item.categoryId && eligibleCategoryIds.has(item.categoryId.toString()))
          .reduce((sum, item) => sum + item.subtotal, 0)
      } else if (activeQrPromo.clubScope === 'item' && activeQrPromo.clubScopeItemIds?.length) {
        const eligibleItemIds = new Set(activeQrPromo.clubScopeItemIds.map(id => id.toString()))
        eligibleSubtotal = resolvedItems
          .filter(item => !['promotion', 'combo'].includes(item.itemType) && !blocksOtherDiscounts(item) && item.menuItemId && eligibleItemIds.has(item.menuItemId.toString()))
          .reduce((sum, item) => sum + item.subtotal, 0)
      }

      if (eligibleSubtotal <= 0) {
        return NextResponse.json({
          error: 'Tu carrito no tiene productos elegibles para esta promo',
          code: 'NO_ELIGIBLE_ITEMS',
        }, { status: 400 })
      }

      // 5. Validar maxRedemptions (atómico: findOneAndUpdate con $lt)
      if ((activeQrPromo.maxRedemptions ?? 0) > 0) {
        const updated = await QrPromo.findOneAndUpdate(
          { _id: activeQrPromo._id, $expr: { $lt: ['$usedCount', '$maxRedemptions'] } },
          { $inc: { usedCount: 1 } },
          { new: true },
        )
        if (!updated) {
          return NextResponse.json({ error: 'Promo agotada' }, { status: 400 })
        }
        clubRedemptionIncremented = true
      }

      // 6. Calcular descuento sobre subtotal elegible
      discountAmount = Math.floor(eligibleSubtotal * (activeQrPromo.discountPercentage / 100))
      qrPromoApplied = true
    }

    // ── CLUB DISCOUNT: descuento en carta para miembros ───────────────────────
    // Se aplica SOLO si no hubo descuento QrPromo club. Validación: phone + token JWT.
    // Override por sede: la sede puede desactivar el descuento del club.
    if (!qrPromoApplied && activeClubMember && isClubDiscountEnabledForLocation(location.settings)) {
      const clubDiscount = await ClubDiscount.findOne({ tenantId, active: true }).lean()
      if (clubDiscount) {
        // Day-of-week + schedule check
        if (isPromoScheduledNow(clubDiscount as any)) {
          // 1. Cooldown: horas desde createdAt del miembro
          const hoursSinceJoin = (Date.now() - new Date(activeClubMember.createdAt).getTime()) / (1000 * 60 * 60)
          if (hoursSinceJoin < (clubDiscount.cooldownHours ?? 24)) {
            // Cooldown activo — no aplica descuento
          } else {
            // 2. maxUsesPerConsumer: incremento atómico via ClubDiscountUsage
            clubUsageIncremented = false
            if ((clubDiscount.maxUsesPerConsumer ?? 0) > 0) {
              const ClubDiscountUsage = (await import('@/models/ClubDiscountUsage')).default
              const updated = await ClubDiscountUsage.findOneAndUpdate(
                { tenantId, phoneHash: activeClubMember.phoneHash },
                { $inc: { usedCount: 1 } },
                { upsert: true, new: true },
              )
              clubUsageIncremented = true
              if (updated.usedCount > clubDiscount.maxUsesPerConsumer) {
                // Límite excedido — revertir incremento
                await ClubDiscountUsage.updateOne(
                  { tenantId, phoneHash: activeClubMember.phoneHash },
                  { $inc: { usedCount: -1 } },
                )
                clubUsageIncremented = false
                // No aplica descuento
              } else {
                // Dentro del límite — continuar con descuento
              }
            }

            // 3. Determinar items elegibles según scope
            let eligibleSubtotal = 0
            if (clubDiscount.scope === 'all') {
              eligibleSubtotal = resolvedItems
                .filter(item => !['promotion', 'combo'].includes(item.itemType) && !blocksOtherDiscounts(item))
                .reduce((sum, item) => sum + item.subtotal, 0)
            } else if (clubDiscount.scope === 'category' && clubDiscount.categoryIds?.length) {
              const eligibleIds = new Set(clubDiscount.categoryIds.map(id => id.toString()))
              eligibleSubtotal = resolvedItems
                .filter(item => !['promotion', 'combo'].includes(item.itemType) && !blocksOtherDiscounts(item) && item.categoryId && eligibleIds.has(item.categoryId.toString()))
                .reduce((sum, item) => sum + item.subtotal, 0)
            } else if (clubDiscount.scope === 'subcategory' && clubDiscount.subcategoryIds?.length) {
              const eligibleIds = new Set(clubDiscount.subcategoryIds.map(id => id.toString()))
              eligibleSubtotal = resolvedItems
                .filter(item => !['promotion', 'combo'].includes(item.itemType) && !blocksOtherDiscounts(item) && item.subcategoryId && eligibleIds.has(item.subcategoryId.toString()))
                .reduce((sum, item) => sum + item.subtotal, 0)
            } else if (clubDiscount.scope === 'item' && clubDiscount.itemIds?.length) {
              const eligibleIds = new Set(clubDiscount.itemIds.map(id => id.toString()))
              eligibleSubtotal = resolvedItems
                .filter(item => !['promotion', 'combo'].includes(item.itemType) && !blocksOtherDiscounts(item) && item.menuItemId && eligibleIds.has(item.menuItemId.toString()))
                .reduce((sum, item) => sum + item.subtotal, 0)
            }

            if (eligibleSubtotal > 0) {
              // 4. Validar maxRedemptions (atómico)
              if ((clubDiscount.maxRedemptions ?? 0) > 0) {
                const updated = await ClubDiscount.findOneAndUpdate(
                  { _id: clubDiscount._id, $expr: { $lt: ['$usedCount', '$maxRedemptions'] } },
                  { $inc: { usedCount: 1 } },
                  { new: true },
                )
                if (!updated) {
                  // Promo agotada — no aplica descuento
                } else {
                  discountAmount = Math.floor(eligibleSubtotal * (clubDiscount.discountPercent / 100))
                  clubDiscountApplied = true
                }
              } else {
                // Sin tope — aplicar directo
                discountAmount = Math.floor(eligibleSubtotal * (clubDiscount.discountPercent / 100))
                clubDiscountApplied = true
              }
            }
          }
        }
      }
    }

    if (paymentMethod !== 'cash' && activeQrPromo && (activeQrPromo.discountPercentage || 0) > 0) {
      const qrEligibleSubtotal = resolvedItems
        .filter(item => !['promotion', 'combo'].includes(item.itemType) && !blocksOtherDiscounts(item))
        .reduce((sum, item) => sum + item.subtotal, 0)
      discountAmount = Math.floor(qrEligibleSubtotal * (activeQrPromo.discountPercentage / 100))
      qrPromoApplied = true
    }

    // --- HIDDEN REWARD: verificar claims pendientes para ítems del carrito ---
    // Mutuamente exclusivo con QrPromo: si hay promo activa, el hidden reward queda pendiente para la próxima compra
    let hiddenRewardDiscount = 0
    const hiddenRewardClaimIds: mongoose.Types.ObjectId[] = []

    // Mapa de maxClaims por menuItemId (ya tenemos menu en scope desde la línea 405)
    const maxClaimsByMenuItemId = new Map<string, number>()
    for (const category of menu.categories || []) {
      for (const item of category.items || []) {
        if (item._id && item.hiddenReward?.enabled && (item.hiddenReward.maxClaims ?? 0) > 0) {
          maxClaimsByMenuItemId.set(item._id.toString(), item.hiddenReward.maxClaims)
        }
        for (const sub of category.subcategories || []) {
          for (const item of sub.items || []) {
            if (item._id && item.hiddenReward?.enabled && (item.hiddenReward.maxClaims ?? 0) > 0) {
              maxClaimsByMenuItemId.set(item._id.toString(), item.hiddenReward.maxClaims)
            }
          }
        }
      }
    }

    if (paymentMethod !== 'cash' && !qrPromoApplied && body.customer.phone) {
      const pHash = hashPhone(body.customer.phone)
      const menuItemIds = resolvedItems
        .filter(item => item.itemType === 'menuItem')
        .map(item => item.menuItemId)

      // ── Transición reserva → pendiente (link phone al crear pedido) ────────
      // Si el dispositivo tiene una reserva activa para algún ítem del carrito,
      // la transiciona a 'pendiente' vinculando el teléfono.
      const deviceId = await getDeviceIdIfExists()
      if (deviceId && menuItemIds.length > 0) {
        const reservaClaims = await HiddenRewardClaim.find({
          tenantId: tenant._id,
          menuItemId: { $in: menuItemIds },
          locationId: location._id,
          deviceId,
          status: 'reserva',
          reservationExpiresAt: { $gt: new Date() },
        }).lean()

        for (const rc of reservaClaims) {
          await HiddenRewardClaim.findOneAndUpdate(
            { _id: rc._id, status: 'reserva' },
            {
              $set: {
                status: 'pendiente',
                customerPhoneHash: pHash,
                phoneLinkedAt: new Date(),
              },
            }
          )
        }
      }

      // Query $in (no N+1) — ahora incluye los recién transicionados
      const pendingClaims = await HiddenRewardClaim.find({
        tenantId: tenant._id,
        customerPhoneHash: pHash,
        menuItemId: { $in: menuItemIds },
        locationId: location._id,
        status: 'pendiente',
        expiresAt: { $gt: new Date() },
      }).lean()

      // Mapa para acceso rápido
      const claimsByMenuItemId = new Map<string, any>()
      for (const claim of pendingClaims) {
        claimsByMenuItemId.set(claim.menuItemId.toString(), claim)
      }

      // Para cada item del carrito que tiene claim, reservar atómicamente
      for (const item of resolvedItems) {
        if (item.itemType !== 'menuItem') continue
        if (blocksOtherDiscounts(item)) continue
        const claim = claimsByMenuItemId.get(item.menuItemId?.toString())
        if (!claim) continue

        // Stock: consumido + reservado < maxClaims para este ítem
        const itemKey = item.menuItemId?.toString()
        const maxC = maxClaimsByMenuItemId.get(itemKey || '')
        if (maxC !== undefined) {
          const occupied = await HiddenRewardClaim.countDocuments({
            tenantId: tenant._id,
            menuItemId: item.menuItemId,
            locationId: location._id,
            status: { $in: ['consumido', 'reservado'] },
          })
          if (occupied >= maxC) continue
        }

        // Reservar atómicamente: pendiente → reservado (solo uno gana la carrera)
        const reserved = await HiddenRewardClaim.findOneAndUpdate(
          {
            _id: claim._id,
            status: 'pendiente',
            expiresAt: { $gt: new Date() },
          },
          {
            $set: {
              status: 'reservado',
              reservedOrderId: null, // se setea después de crear el pedido
            },
          },
          { new: true }
        )

        if (!reserved) {
          // Otro pedido ganó la carrera — rechazar este (B2)
          // Liberar los claims que ya se habían reservado en esta transacción
          if (hiddenRewardClaimIds.length > 0) {
            await HiddenRewardClaim.updateMany(
              { _id: { $in: hiddenRewardClaimIds }, status: 'reservado' },
              { $set: { status: 'pendiente', reservedOrderId: null } }
            )
          }
          return NextResponse.json(
            { error: 'Esta recompensa ya se usó en otro pedido. Reintentá.' },
            { status: 409 }
          )
        }

        const itemDiscount = Math.floor(item.subtotal * (claim.discountPercentage / 100))
        hiddenRewardDiscount += itemDiscount
        hiddenRewardClaimIds.push(reserved._id)
      }
    }
    discountAmount += hiddenRewardDiscount

    // ── Red de beneficios: descuento sobre lo que queda a pagar en productos ─
    // Se aplica después de los demás descuentos (nunca deja el total negativo)
    // y no toca platos con descuento de carta no acumulable. Sin envío.
    let networkBenefitPreview: { baseCents: number; discountCents: number } | null = null
    let networkBenefitWarning: string | null = null
    if (body.networkBenefitId) {
      const baseCents = Math.max(0, Math.min(stackableSubtotal, subtotal - discountAmount))
      try {
        const p = await redeemBenefitOnline({ tenantId: String(tenant._id), userId: networkUserId, benefitId: body.networkBenefitId, purchaseTotalCents: baseCents, saleRef: '', dryRun: true })
        networkBenefitPreview = { baseCents, discountCents: p.discountCents }
        discountAmount += p.discountCents
      } catch (err) {
        if (!(err instanceof BenefitError)) throw err
        networkBenefitWarning = err.message // p. ej. no llega a la compra mínima después de otros descuentos
      }
    }

    // ── Upsert LoyaltyMember: solo si hay claims reales de hidden rewards ─
    // Auto-enrolamiento al Club como gancho de adquisición.
    // Reusa el patrón de loyalty/register/route.ts.
    if (!qrPromoApplied && body.customer.phone && hiddenRewardClaimIds.length > 0) {
      const pHash = hashPhone(body.customer.phone)
      const existingMember = await LoyaltyMember.findOne({
        tenantId: tenant._id,
        phoneHash: pHash,
        status: 'active',
      }).select('_id').lean()
      if (!existingMember) {
        const welcomePoints = (tenant as any).pointsConfig?.welcomePoints ?? 0
        const created = await LoyaltyMember.create({
          tenantId: tenant._id,
          phone: body.customer.phone,
          phoneHash: pHash,
          name: body.customer.name || 'Cliente',
          email: body.customer.email || '',
          source: 'hidden_reward',
          status: 'active',
          joinedAt: new Date(),
          'loyalty.points': welcomePoints,
        }).catch((err) => {
          console.error('[HiddenRewards] LoyaltyMember upsert failed:', err)
          return null
        })
        // Programa de referidos: si llegó con el link de un miembro (cookie), se vincula.
        if (created) {
          await attachReferralFromRequest(request, {
            tenantSlug,
            tenantId: tenant._id,
            inviteeMemberId: created._id,
            bodyCode: (rawBody as { referralCode?: unknown } | null)?.referralCode,
          })
        }
      }
    }

    // --- VALIDACIÓN DE ÍTEMS DE PREMIO (CANJE CON PUNTOS) ---
    const resolvedRewards: any[] = []
    let rewardAdvanceApplied = false
    let rewardAdvanceAmount = 0
    // Los StoreRedemption se crean RECIÉN cuando existe la orden: así cada
    // canje nace vinculado a su orderId y no quedan canjes huérfanos si la
    // creación de la orden falla a mitad de camino.
    const pendingCheckoutRedemptions: any[] = []
    let checkoutRewardMemberId: any = null
    if (body.rewardItems && body.rewardItems.length > 0) {
      if (!body.customer.phone) {
        return NextResponse.json(
          { error: 'Se requiere número de teléfono para canjear puntos' },
          { status: 400 }
        )
      }

      if (!tenant.store?.enabled || !tenant.store?.enableCheckoutRedemption) {
        return NextResponse.json(
          { error: 'El canje en checkout no está habilitado' },
          { status: 400 }
        )
      }

      // Tope de premios por pedido (configurable por tenant, default 1, tope 5)
      const maxRewardsPerOrder = resolveMaxRewardsPerOrder(tenant.store)
      if (body.rewardItems.length > maxRewardsPerOrder) {
        return NextResponse.json(
          {
            error: `Podés canjear hasta ${maxRewardsPerOrder} ${
              maxRewardsPerOrder === 1 ? 'premio' : 'premios'
            } por pedido.`,
          },
          { status: 400 }
        )
      }

      const pHash = hashPhone(body.customer.phone)
      const member = await LoyaltyMember.findOne({
        tenantId: tenant._id,
        phoneHash: pHash,
        status: 'active',
      }).select('loyalty sosConfig').lean()

      if (!member) {
        return NextResponse.json(
          { error: 'No sos miembro del club. Unite primero para canjear puntos.' },
          { status: 400 }
        )
      }
      checkoutRewardMemberId = member._id

      const validation = await validateCheckoutRewards(
        member,
        body.rewardItems.map((r: any) => r.storeItemId),
        body.loyaltyPointsRequired ?? 0,
        tenant,
        body.locationId
      )

      if (!validation.valid) {
        return NextResponse.json({ error: validation.error }, { status: 400 })
      }

      const projectedBalance = (member.loyalty?.points ?? 0) - body.loyaltyPointsRequired
      rewardAdvanceApplied = projectedBalance < 0
      rewardAdvanceAmount = rewardAdvanceApplied ? Math.abs(projectedBalance) : 0

      // Resolver datos completos de los ítems de premio
      // 10/12/2026: qué entrega cada premio en la carta de ESTA sede. Si el
      // producto no está disponible, el canje no entra (antes de tocar stock).
      const rewardMenu = (menu as any).toObject?.() ?? menu
      const rewardStoreItems: any[] = []
      for (const reward of validation.resolved) {
        const storeItem = await StoreItem.findById(reward.storeItemId).lean() as any
        if (!storeItem) continue
        const delivery = resolveRewardDelivery(storeItem.delivers, rewardMenu)
        if (delivery.kind === 'missing' || (delivery.kind === 'item' && !delivery.available)) {
          return NextResponse.json(
            { error: `El premio «${storeItem.name}» no está disponible hoy en esta sede.` },
            { status: 409 }
          )
        }
        rewardStoreItems.push({ reward, storeItem, delivery })
      }
      for (const { reward, storeItem, delivery } of rewardStoreItems) {
        // Descontar stock si es limitado
        if (typeof storeItem.stock === 'number' && storeItem.stock > 0) {
          await StoreItem.updateOne(
            { _id: storeItem._id, stock: { $gt: 0 } },
            { $inc: { stock: -1, totalRedemptions: 1 } }
          )
        }

        resolvedRewards.push(reward)

        // Dejar preparado el canje: se crea después, con el orderId real.
        pendingCheckoutRedemptions.push({
          storeItemId: storeItem._id,
          pointsUsed: storeItem.pointsCost,
          cashValue: storeItem.cashValue ?? null,
        })

        // Agregar como item del pedido a $0. Con producto de la carta, la línea
        // lo lleva: la cocina ve qué preparar y el inventario lo descuenta.
        const deliversItem = delivery.kind === 'item' ? delivery : null
        resolvedItems.push({
          menuItemId: deliversItem ? new mongoose.Types.ObjectId(deliversItem.menuItemId) : null,
          promotionId: null,
          storeItemId: storeItem._id,
          itemType: 'reward',
          categoryName: deliversItem?.categoryName ?? '',
          name: deliversItem ? deliversItem.name : storeItem.name,
          description: (storeItem as any).description || '',
          basePrice: 0,
          extraPrice: 0,
          price: 0,
          quantity: deliversItem?.quantity ?? 1,
          subtotal: 0,
          customizations: [],
          ...(deliversItem?.variant
            ? { selectedVariant: { name: deliversItem.variant.name, price: 0, ...(deliversItem.variant.variantId ? { variantId: deliversItem.variant.variantId } : {}) } }
            : {}),
          promotionTitle: `Canje: ${storeItem.name}`,
          printRole: deliversItem?.printRole ?? 'kitchen',
          addedFrom: null,
          hasCategoryDiscount: false,
        })
      }
    }

    // El carrito pudo mandar solo líneas de premio (type 'reward'), que se
    // descartan arriba: si además no hubo rewardItems validados, no queda nada.
    if (resolvedItems.length === 0) {
      return NextResponse.json({ error: 'El pedido no contiene ítems válidos' }, { status: 400 })
    }

    // ── Delivery: recalcular costo desde la DB 🔒 ─────────────────────────
    let deliveryCostCalc = 0
    let deliveryDistance = 0
    let deliveryRangeApplied = null as { fromKm: number; toKm: number; price: number } | null
    let deliveryAddressData = null as {
      street: string; number: string; apt?: string; city: string; coordinates: { lat: number; lng: number }
    } | null
    let rapiboyCheckoutData = null as {
      checkoutCost: number
      checkoutQuoteTimestamp: Date
      transferBuffer: number
      environment: 'production' | 'uat'
      /** Comisión de envío de TakeasyGO (centavos) y su % */
      platformFee: number
      platformFeePercent: number
    } | null

    if (isDeliveryOrder && body.deliveryAddress) {
      // Cotización de Rapiboy firmada que vio el cliente (30/11/2026): si está
      // vigente y es de esta sede y dirección, se cobra ESA (no se re-cotiza).
      const signedQuote = verifyDeliveryQuote(body.deliveryQuoteToken, {
        tenantId: tenant._id.toString(),
        locationId: String(body.locationId),
        address: body.deliveryAddress,
      })
      const rapiboyStillOn = signedQuote
        ? (await Location.findById(body.locationId).select('rapiboyConfig.enabled').lean() as any)?.rapiboyConfig?.enabled === true
        : false
      const deliveryResult = signedQuote && rapiboyStillOn
        ? {
            withinRange: true,
            distance: signedQuote.distance,
            cost: signedQuote.cost,
            range: null,
            maxRangeKm: 0,
            coordinates: { lat: signedQuote.lat, lng: signedQuote.lng },
            provider: 'rapiboy' as const,
            rapiboyCost: signedQuote.rapiboyCost,
            rapiboyBuffer: signedQuote.buffer,
            error: undefined as string | undefined,
          }
        : await calculateDeliveryCost(
            tenant._id.toString(),
            body.locationId,
            body.deliveryAddress,
          )
      if (!deliveryResult.withinRange || !deliveryResult.coordinates) {
        return NextResponse.json({
          error: deliveryResult.error || 'La dirección está fuera del área de cobertura.',
        }, { status: 400 })
      }
      // Sin cotización firmada vigente se re-cotizó: si el envío cambió
      // respecto de lo que vio el cliente, no se cobra otro importe sin avisar.
      if (!signedQuote && typeof body.deliveryCost === 'number' && body.deliveryCost > 0
        && deliveryResult.cost > 0 && deliveryResult.cost !== body.deliveryCost) {
        let newQuoteToken: string | undefined
        if (deliveryResult.provider === 'rapiboy' && deliveryResult.rapiboyCost) {
          newQuoteToken = signDeliveryQuote({
            tenantId: tenant._id.toString(),
            locationId: String(body.locationId),
            addr: addressFingerprint(body.deliveryAddress),
            lat: deliveryResult.coordinates.lat,
            lng: deliveryResult.coordinates.lng,
            distance: deliveryResult.distance,
            cost: deliveryResult.cost,
            rapiboyCost: deliveryResult.rapiboyCost,
            buffer: deliveryResult.rapiboyBuffer ?? 0,
          })
        }
        const changedLoc = deliveryResult.provider === 'rapiboy'
          ? await Location.findById(body.locationId).select('rapiboyConfig.allowTransfer').lean() as any
          : null
        return NextResponse.json({
          errorCode: 'DELIVERY_PRICE_CHANGED',
          error: 'El costo de envío se actualizó. Revisá el nuevo total y confirmá de nuevo.',
          deliveryQuote: {
            cost: deliveryResult.cost,
            distance: deliveryResult.distance,
            quoteToken: newQuoteToken ?? null,
            allowedMethods: changedLoc ? rapiboyAllowedMethods(changedLoc.rapiboyConfig) : null,
          },
        }, { status: 422 })
      }
      deliveryCostCalc = deliveryResult.cost
      deliveryDistance = deliveryResult.distance
      deliveryRangeApplied = deliveryResult.range
      deliveryAddressData = {
        street: body.deliveryAddress.street,
        number: body.deliveryAddress.number,
        apt: body.deliveryAddress.apt,
        city: body.deliveryAddress.city,
        coordinates: deliveryResult.coordinates,
      }

      // ── Medios de pago con Rapiboy (30/11/2026): Mercado Pago siempre;
      // transferencia solo si el superadmin la habilitó; nunca efectivo.
      if (deliveryResult.provider === 'rapiboy') {
        const locMethods = await Location.findById(body.locationId).select('rapiboyConfig.allowTransfer').lean() as any
        if (!isMethodAllowedForRapiboy(paymentMethod, locMethods?.rapiboyConfig)) {
          return NextResponse.json({
            errorCode: 'PAYMENT_METHOD_NOT_ALLOWED_FOR_DELIVERY',
            error: rapiboyMethodsMessage(locMethods?.rapiboyConfig),
            allowedMethods: rapiboyAllowedMethods(locMethods?.rapiboyConfig),
          }, { status: 400 })
        }
      }

      // ── Rapiboy (30/11/2026): el envío ya trae margen + colchón y es el
      // mismo en todos los medios de pago. Qué parte es de TakeasyGO lo
      // decide lib/pricing rapiboyTakeasygoShare según el medio.
      if (deliveryResult.provider === 'rapiboy' && deliveryResult.rapiboyCost) {
        const loc = await Location.findById(body.locationId).select('rapiboyConfig').lean() as any
        const buffer = deliveryResult.rapiboyBuffer ?? 0
        rapiboyCheckoutData = {
          checkoutCost: deliveryResult.rapiboyCost,
          checkoutQuoteTimestamp: new Date(),
          transferBuffer: buffer,
          environment: loc?.rapiboyConfig?.environment === 'production' ? 'production' : 'uat',
          platformFee: rapiboyTakeasygoShare(paymentMethod, {
            chargedToCustomer: deliveryResult.cost,
            rapiboyCost: deliveryResult.rapiboyCost,
            buffer,
          }),
          platformFeePercent: loc?.rapiboyConfig?.margen ?? 0,
        }
      }
    }

    const total = Math.max(0, subtotal - discountAmount) + deliveryCostCalc

    const encryptedCustomer = {
      name:  encrypt(body.customer.name),
      phone: body.customer.phone ? encrypt(body.customer.phone) : '',
      email: body.customer.email ? encrypt(body.customer.email) : '',
      phoneHash: body.customer.phone ? hashPhone(body.customer.phone) : null,
    }

    const pickupLocation = body.customer?.pickupLocation
      ? { lat: body.customer.pickupLocation.lat, lng: body.customer.pickupLocation.lng }
      : null

    // ── Crear LoyaltyMember ANTES de la orden (B8: evitar race condition con webhook) ──
    // Si joinClub está activo, creamos el miembro primero para que el webhook de MP
    // encuentre el member cuando intente acreditar puntos.

    // Bloquear joinClub si el email es companyAdminEmail (Business handoff v2 §4)
    const isCompanyAdminEmail = body.customer.email ? await CorporateAccount.findOne({
      status: 'active',
      companyAdminEmail: body.customer.email.toLowerCase().trim(),
    }).lean() : null
    const isCompanyAdminInThisTenant = isCompanyAdminEmail && corporateHasAccess(isCompanyAdminEmail, tenant._id)

    const canJoinClub = joinClub && body.customer.phone && canAccess(tenant.plan, 'loyaltyClub') && tenant.loyalty?.enabled && !isCompanyAdminInThisTenant

    if (canJoinClub) {
      const pHash = hashPhone(body.customer.phone)
      const existing = await LoyaltyMember.findOne({ tenantId: tenant._id, phoneHash: pHash }).lean()
      if (!existing) {
        const limit = LOYALTY_MEMBER_LIMIT[tenant.plan as Plan]
        if (limit === null || await LoyaltyMember.countDocuments({ tenantId: tenant._id, status: 'active' }) < limit) {
          let userId: mongoose.Types.ObjectId | null = null
          const session = await getIdentitySession()
          if (session?.user?.email) {
            const user = await User.findOne({ email: session.user.email }).select('_id').lean()
            if (user) userId = user._id
          }

          const welcomePoints = (tenant as any).pointsConfig?.welcomePoints ?? 0
          const member = new LoyaltyMember({
            tenantId:  tenant._id,
            locationId: body.locationId,
            ...(userId ? { userId } : {}),
            name:      body.customer.name,
            phone:     body.customer.phone,
            email:     body.customer.email || '',
            phoneHash: pHash,
            status:    'active',
            source:    'checkout',
            joinedAt:  new Date(),
            'loyalty.points': welcomePoints,
            ...(body.customer.birthDate ? { birthDate: new Date(body.customer.birthDate) } : {}),
          })
          await member.save()
          // Programa de referidos: si llegó con el link de un miembro (cookie), se vincula.
          await attachReferralFromRequest(request, {
            tenantSlug,
            tenantId: tenant._id,
            inviteeMemberId: member._id,
            bodyCode: (rawBody as { referralCode?: unknown } | null)?.referralCode,
          })
        }
      }
    } else {
      // SI NO ESTÁ UNIÉNDOSE (porque ya es miembro o no quiere),
      // pero está autenticado, intentamos vincular su userId al miembro existente por email o phone.
      const session = await getIdentitySession()
      if (session?.user?.email) {
        const user = await User.findOne({ email: session.user.email }).select('_id').lean()
        if (user) {
          const linkQuery: any = {
            tenantId: tenant._id,
            userId: null,
            $or: [{ email: session.user.email.toLowerCase().trim() }],
          }
          if (body.customer.phone) {
            linkQuery.$or.push({ phoneHash: hashPhone(body.customer.phone) })
          }
          await LoyaltyMember.updateOne(linkQuery, { $set: { userId: user._id } }).catch(() => {})
        }
      }
    }

    const isDeferredBusiness = isBusinessOrder && body.paymentModeSnapshot === 'deferred'

    // ── Determinar status inicial según método de pago ──────────────
    let initialStatus: string
    if (isDeferredBusiness) {
      initialStatus = 'confirmed'
    } else if (paymentMethod === 'cash') {
      initialStatus = 'confirmed'
    } else if (paymentMethod === 'transfer') {
      initialStatus = 'awaiting_payment'
    } else {
      initialStatus = 'awaiting_payment'
    }

    // ── Calcular pricing dinámico ────────────────────────────────────
    // deliveryCostCalc: en transferencia el envío entra en la base de la
    // comisión (igual que MP); el recargo propio del comercio es solo sobre
    // productos. La comisión de envío de TakeasyGO (Rapiboy) se suma a la
    // comisión del pedido en todos los medios.
    const platformConfig = await PlatformConfig.findById('platform').select('platformFees').lean() as any
    // Recargos con override por sede (sede propia > tenant).
    const pricingTenant = withLocationCommercialSettings(tenant.toObject ? tenant.toObject() : tenant, location.settings)
    // 20/11/2026 — REGLA: la comisión de TakeasyGO va sobre el precio de
    // LISTA de los productos. Ninguna promo, combo, cupón, Club, descuento por
    // efectivo o premio con puntos la baja (lib/commission-base).
    const commissionListTotal = productsListTotal(resolvedItems, {
      mode: body.mode,
      menuItems: menuItemMap,
      promotions: promotionsById,
      rewardValues: new Map(pendingCheckoutRedemptions.map((r: any) => [String(r.storeItemId), Number(r.cashValue) || 0])),
    })
    const pricing = calculateFinalTotal(total, paymentMethod as any, pricingTenant, platformConfig || {}, undefined, body.mode, deliveryCostCalc, rapiboyCheckoutData?.platformFee ?? 0, commissionListTotal)

    // ── orderNumber: perLocation (flag ON + prefijos completos) o legacy ──
    let orderNumber: string
    const { allLocationsHavePrefix } = await import('@/lib/perLocationNumber')
    const numberingReady = isFlagEnabled(tenant, FLAGS.NUMBERING_PER_LOCATION)
      && await allLocationsHavePrefix(tenant._id)
    if (numberingReady) {
      const locDoc = await Location.findById(body.locationId).select('name prefix').lean() as { name: string; prefix?: string } | null
      orderNumber = await nextPerLocationNumber({
        tenantId: tenant._id,
        locationId: body.locationId,
        type: 'order',
        location: { name: locDoc?.name ?? 'LOC', prefix: locDoc?.prefix },
      })
    } else {
      orderNumber = generateOrderNumber(tenantSlug)
    }

    // ── Cuenta de transferencia efectiva para esta sede ────────────────
    // Se resuelve UNA vez: el snapshot viaja a la orden (tracking/mensajes
    // futuros no cambian si después se reasigna o borra la cuenta) y el
    // mismo valor se usa en el mensaje de WhatsApp de esta creación.
    const resolvedTransferAccount = resolveTransferAccountForLocation(
      tenant,
      location.settings?.transferAccountId
    )

    // ── Red de beneficios: canje confirmado (atómico: un solo uso) ─────────
    if (body.networkBenefitId && networkBenefitPreview) {
      try {
        const r = await redeemBenefitOnline({ tenantId: String(tenant._id), userId: networkUserId, benefitId: body.networkBenefitId, purchaseTotalCents: networkBenefitPreview.baseCents, saleRef: orderNumber })
        networkRedemption = { benefitId: r.benefitId, ledgerId: r.ledgerId!, title: r.title, discountCents: r.discountCents }
        networkRollbackOrder = { tenantId: tenant._id, orderNumber }
      } catch (err) {
        if (!(err instanceof BenefitError)) throw err
        // Se usó en otro pedido o la campaña se agotó en este instante.
        if (hiddenRewardClaimIds.length > 0) {
          await HiddenRewardClaim.updateMany(
            { _id: { $in: hiddenRewardClaimIds }, status: 'reservado' },
            { $set: { status: 'pendiente', reservedOrderId: null } }
          )
        }
        return NextResponse.json({ error: `${err.message}. Revisá tu pedido y volvé a intentar.`, code: `network_${err.code}` }, { status: 409 })
      }
    }

    const order = await Order.create({
      tenantId: tenant._id,
      locationId: body.locationId,
      orderNumber,
      status: initialStatus,
      orderMode: body.mode,
      items: resolvedItems,
      rewardItems: resolvedRewards,
      rewardAdvanceApplied,
      rewardAdvanceAmount,
      subtotal,
      discountAmount,
      qrPromoApplied,
      ...(qrPromoApplied && activeQrPromo?._id ? { qrPromoId: String(activeQrPromo._id) } : {}),
      clubDiscountApplied,
      total: pricing.finalTotal,
      customer: {
        ...encryptedCustomer,
        ...(pickupLocation && { pickupLocation }),
      },
      // Efectivo: el cliente aún no pagó — se cobra contra entrega.
      // pending → approved recién en delivered (junto con la venta en caja).
      'payment.status': 'pending',
      'payment.method': paymentMethod,
      'payment.baseTotal': pricing.baseTotal,
      'payment.surchargePercent': pricing.surchargePercent,
      'payment.surchargeAmount': pricing.surchargeAmount,
      'payment.platformFeeAmount': pricing.platformFeeAmount,
      // Desglose de quién paga la comisión (transferencia delivery): cliente vs comercio.
      'payment.platformFeeCustomerAmount': pricing.platformFeeCustomerAmount ?? null,
      'payment.merchantSurchargeAmount': pricing.merchantSurchargeAmount ?? null,
      'payment.deliveryPlatformFeeAmount': pricing.deliveryPlatformFeeAmount,
      'payment.commissionListTotal': commissionListTotal,
      'payment.commissionListGapAmount': pricing.commissionListGapAmount,
      'payment.transferAccount': resolvedTransferAccount,
      notes: body.notes || '',
      trackingToken: crypto.randomUUID(),
      trackingTokenUsedAt: null,
      clientToken: body.clientToken ?? null,
      orderTiming: body.orderTiming,
      scheduledPickupAt,
      scheduledStatus,
      source: body.source ?? null,
      promoSlug: activeQrPromo?.slug ?? body.promoSlug ?? null,
      promoCode: activeQrPromo?.code ?? null,
      promoCreatedBy: activeQrPromo?.createdBy ?? null,
      ...(hiddenRewardClaimIds.length > 0 ? { hiddenRewardClaims: hiddenRewardClaimIds } : {}),
      ...(networkRedemption ? { networkBenefit: networkRedemption } : {}),
      ...(isDeferredBusiness ? { statusTimestamps: { confirmedAt: new Date() } } : {}),
      ...(isBusinessOrder && body.corporateAccountId ? {
        corporateAccountId: body.corporateAccountId,
        paymentModeSnapshot: body.paymentModeSnapshot ?? null,
      } : {}),
      ...(isDeliveryOrder && deliveryAddressData ? {
        deliveryAddress: deliveryAddressData,
        deliveryCost: deliveryCostCalc,
        deliveryDistance,
        deliveryRangeApplied,
        ...(rapiboyCheckoutData ? {
          deliveryProvider: {
            type: 'rapiboy' as const,
            rapiboy: {
              tripId: '',
              trackingId: '',
              trackingUrl: '',
              driverName: '',
              quotedCost: rapiboyCheckoutData.checkoutCost,
              chargedToCustomer: deliveryCostCalc,
              margin: rapiboyCheckoutData.platformFee,
              platformFeePercent: rapiboyCheckoutData.platformFeePercent,
              environment: rapiboyCheckoutData.environment,
              checkoutCost: rapiboyCheckoutData.checkoutCost,
              checkoutQuoteTimestamp: rapiboyCheckoutData.checkoutQuoteTimestamp,
              transferBuffer: rapiboyCheckoutData.transferBuffer,
              quoteStatus: 'none' as const,
              pendingQuoteCost: 0,
              pendingQuoteTimestamp: null,
            },
          },
        } : {}),
      } : {}),
    })

    // ── Vincular reservedOrderId a los claims reservados ──────────────────────
    if (hiddenRewardClaimIds.length > 0) {
      await HiddenRewardClaim.updateMany(
        { _id: { $in: hiddenRewardClaimIds }, status: 'reservado' },
        { $set: { reservedOrderId: order._id } }
      )
    }

    // ── Crear los canjes de checkout vinculados a la orden ────────────────────
    // source: 'checkout' → no expiran (se cierran al entregar el pedido) y se
    // revierten junto con la orden si el pago falla o se cancela.
    if (pendingCheckoutRedemptions.length > 0 && checkoutRewardMemberId) {
      try {
        // create() por registro (no insertMany): el hook pre('validate') genera
        // el redemptionCode único y fija expiresAt = null para source checkout.
        await Promise.all(
          pendingCheckoutRedemptions.map((r) =>
            StoreRedemption.create({
              tenantId: tenant._id,
              memberId: checkoutRewardMemberId,
              storeItemId: r.storeItemId,
              pointsUsed: r.pointsUsed,
              cashValue: r.cashValue,
              status: 'pending',
              source: 'checkout',
              orderId: order._id,
              locationId: body.locationId ?? null,
            })
          )
        )
      } catch (redemptionErr) {
        // El pedido ya existe; un fallo acá no debe romper la respuesta.
        // Queda el fallback de tracking/reconcile para el descuento de puntos.
        console.error('[orders] StoreRedemption checkout create failed:', redemptionErr)
      }
    }

    // Register impact event (never fails the order)
    try {
      if (encryptedCustomer.phoneHash) {
        const locationDoc = await Location.findById(body.locationId).select('name').lean() as any
        const cuisineTypes = resolvedItems.map((i: any) => i.categoryName).filter(Boolean)
        const sessionUser = await getIdentitySession()
        let userId: mongoose.Types.ObjectId | null = null
        if (sessionUser?.user?.email) {
          const u = await User.findOne({ email: sessionUser.user.email }).select('_id').lean() as any
          if (u) userId = u._id
        }
        await registerImpactEvent({
          userId,
          tenantId: tenant._id,
          locationId: new mongoose.Types.ObjectId(body.locationId),
          orderId: order._id as mongoose.Types.ObjectId,
          phoneHash: encryptedCustomer.phoneHash,
          orderTotal: total,
          businessName: locationDoc?.name ?? tenant.name,
          cuisineTypes: [...new Set(cuisineTypes)] as string[],
          // nearbyPurchases: solo delivery con dirección geocodificada
          // Takeaway/dine-in: nearbyPurchases queda en 0 (pendiente Phase 2)
          ...(isDeliveryOrder && deliveryAddressData?.coordinates ? {
            userLocation: deliveryAddressData.coordinates,
          } : {}),
        })
      }
    } catch (e) {
      console.error('[impact] register error:', e)
    }

    // Sync consumer registry (never fails the order)
    if (body.customer?.name || body.customer?.phone || body.customer?.email) {
      try {
        await upsertConsumerFromOrder({
          name: body.customer.name,
          email: body.customer.email || '',
          phone: body.customer.phone || '',
          phoneHash: hashPhone(body.customer.phone || ''),
          tenantId: tenant._id,
          total,
          createdAt: order.createdAt,
          isCorporate: isBusinessOrder && !!body.corporateAccountId,
          corporateAccountId: body.corporateAccountId ?? null,
          source: 'checkout',
        })
      } catch (e) {
        console.error('[consumer] upsert error:', e)
      }
    }

    // Auto-backfill: vincular suscripción push al phoneHash del cliente
    if (body.clientToken && encryptedCustomer.phoneHash) {
      PushSubscription.updateOne(
        { clientToken: body.clientToken },
        { $set: { phoneHash: encryptedCustomer.phoneHash, tenantId: tenant._id } }
      ).catch(() => {})
    }

    const customerName = body.customer?.name?.trim() || 'Cliente'

    // WhatsApp admin: destino y flags con override por sede (hereda el global).
    const waTarget = pickAdminWhatsApp(tenant, location.settings)
    if (waTarget.phone && waTarget.notifyOnOrder) {
      const baseUrl = getBaseUrl(request)
      const trackingUrl = `${baseUrl}/${tenantSlug}/tracking/${order.orderNumber}`
      const waMessage = buildOrderWhatsAppMessage(
        {
          orderNumber: order.orderNumber,
          orderMode: order.orderMode,
          items: resolvedItems,
          total: pricing.finalTotal,
          customer: { name: customerName },
          notes: order.notes,
          payment: { method: paymentMethod },
          deliveryAddress: isDeliveryOrder && deliveryAddressData ? {
            street: deliveryAddressData.street,
            number: deliveryAddressData.number,
            apt: deliveryAddressData.apt,
            city: deliveryAddressData.city,
          } : undefined,
          orderTiming: body.orderTiming,
          scheduledPickupAt: scheduledPickupAt?.toISOString(),
        },
        {
          name: tenant.name,
          transfer: resolvedTransferAccount
            ? { alias: resolvedTransferAccount.alias, cbu: resolvedTransferAccount.cbu }
            : undefined,
        },
        trackingUrl
      )
      sendWhatsApp(waTarget.phone, waMessage)
        .catch(e => console.error('[whapi] order notification error:', e))
    }

    // ── Push a admins SOLO para transferencias ─────────────────────────
    // El cajero necesita ver el pedido en la columna "Transferencias" mientras
    // espera el comprobante, así que se notifica al crearse. Los pagos online
    // (MP/KR) NO suenan aquí: quedan ocultos hasta que el webhook confirma.
    if (paymentMethod === 'transfer') {
      setImmediate(async () => {
        try {
          await sendAdminPushNotification(
            tenant._id.toString(),
            tenant.plan ?? 'trial',
            tenant.name,
            tenantSlug,
            order.orderNumber,
            pricing.finalTotal,
            customerName,
            order.locationId?.toString()
          )
        } catch (err) {
          console.error('[orders] Admin push error:', (err as Error)?.message)
        }
      })
    }

    // ── Pago en efectivo: push al admin (avisar que llegó el pedido) ─────────
    // El pedido entra en confirmed con payment pending. La venta en caja se
    // registra al ENTREGAR (registerCashSaleOnDelivery), no acá — así un
    // pedido cancelado antes de entregar nunca deja venta fantasma.
    if (paymentMethod === 'cash') {
      await notifyCashOrderCreated({ order, tenant, tenantSlug, customerName })
    }

    // ── Bridge al POS + print jobs, según status ───────────────────────
    await syncOrderAfterStatusSet({
      order,
      tenant,
        items: resolvedItems,
        locationId: body.locationId,
      })

    // ── checkout_completed para órdenes creadas YA confirmadas ────────
    // (efectivo / business deferred). Criterio único en lib/events-server.ts:
    // la orden NACE en 'confirmed' → previousStatus undefined (no hay estado
    // previo). Dedup atómico por orderId: si otra ruta (status/verify/webhook)
    // emite después, no duplica.
    if (initialStatus === 'confirmed') {
      captureCheckoutCompletedFromOrder(order, tenant._id, undefined).catch(err =>
        console.error('[orders] checkout_completed event error:', err)
      )
    }

    networkRollbackOrder = null // el pedido existe: el beneficio ya es parte de él
    return NextResponse.json({ order: stripForCustomer(order), ...(networkBenefitWarning ? { networkBenefitWarning } : {}) }, { status: 201 })
  } catch (error) {
    // Red de beneficios: el pedido no se creó → el cliente recupera su beneficio.
    if (networkRedemption && networkRollbackOrder) {
      const { restoreOnlineRedemption } = await import('@/lib/network/engine')
      await restoreOnlineRedemption({ ...networkRollbackOrder, networkBenefit: networkRedemption })
    }
    // Rollback club redemption if usedCount was incremented but something failed after
    if (clubRedemptionIncremented && activeQrPromo?._id) {
      QrPromo.updateOne({ _id: activeQrPromo._id }, { $inc: { usedCount: -1 } }).catch(() => {})
    }
    if (clubUsageIncremented && activeClubMember?.phoneHash) {
      const ClubDiscountUsage = (await import('@/models/ClubDiscountUsage')).default
      ClubDiscountUsage.updateOne(
        { tenantId, phoneHash: activeClubMember.phoneHash },
        { $inc: { usedCount: -1 } },
      ).catch(() => {})
    }
    console.error('[orders] Error inesperado:', error instanceof Error ? { name: error.name, message: error.message, stack: error.stack?.split('\n').slice(0, 4).join('\n') } : error)
    return NextResponse.json({ error: 'Error al crear la orden' }, { status: 500 })
  }
}
