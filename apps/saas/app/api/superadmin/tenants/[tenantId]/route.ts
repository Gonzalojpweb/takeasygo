import { normalizeVerticalSelection } from '@/lib/verticals'
import { FLAGS } from '@/lib/feature-flags'
import { connectDB } from '@/lib/mongoose'
import Tenant from '@/models/Tenant'
import Location from '@/models/Location'
import User from '@/models/User'
import { NextRequest, NextResponse } from 'next/server'
import { requireSuperAdmin } from '@/lib/apiAuth'
import { getIdentitySession } from '@/lib/tenant-access'
import { tenantSlugError } from '@/lib/reserved-slugs'

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ tenantId: string }> }
) {
  try {
    const authError = await requireSuperAdmin()
    if (authError) return authError

    const { tenantId } = await params
    await connectDB()

    const body = await request.json()

    // 1. Obtener estado anterior para detectar cambios de plan
    const oldTenant = await Tenant.findById(tenantId)
    if (!oldTenant) {
      return NextResponse.json({ error: 'Tenant no encontrado' }, { status: 404 })
    }

    // 2. Extraer campos anidados que no están en el body plano
    const { sosMaxLimit, business, promotionLabels, loyaltyMessaging, commissionPercent, transferCommissionPercent, transferEnabled, features, verticalSelection, ...flatBody } = body

    // 2b. ALLOWLIST: solo campos que el form de edición envía.
    // Nunca aplicar el body completo ({...flatBody}) — un request crafted
    // podría pisar mpAccounts/mercadopago/mpOAuth y robar los cobros.
    const ALLOWED_FLAT_FIELDS = new Set([
      'name', 'slug', 'plan', 'isActive', 'isOperational', 'alwaysVisible',
    ])
    const updateSet: Record<string, any> = {}
    for (const key of Object.keys(flatBody)) {
      if (ALLOWED_FLAT_FIELDS.has(key)) {
        updateSet[key] = flatBody[key]
      } else {
        console.warn(`[superadmin/tenants PUT] Campo no permitido ignorado: ${key}`)
      }
    }
    // Multi-marca PR 5: si el slug cambia, formato + reservados + único.
    // Un slug viejo que hoy figura como reservado se conserva si no se toca.
    if ('slug' in updateSet) {
      const newSlug = typeof updateSet.slug === 'string' ? updateSet.slug.trim().toLowerCase() : updateSet.slug
      if (newSlug === oldTenant.slug) {
        delete updateSet.slug
      } else {
        const slugError = tenantSlugError(newSlug)
        if (slugError) return NextResponse.json({ error: slugError }, { status: 400 })
        const taken = await Tenant.exists({ slug: newSlug, _id: { $ne: oldTenant._id } })
        if (taken) return NextResponse.json({ error: 'El slug ya está en uso' }, { status: 400 })
        updateSet.slug = newSlug
      }
    }
    if (transferEnabled !== undefined) {
      updateSet['transfer.enabled'] = !!transferEnabled
    }
    // Multi-rubro: rubro, plantilla visual y módulos (lib/verticals.ts).
    if (verticalSelection !== undefined && verticalSelection !== null && typeof verticalSelection === 'object') {
      const sel = normalizeVerticalSelection(verticalSelection)
      updateSet.vertical = sel.vertical
      updateSet.storefrontTemplate = sel.storefrontTemplate
      updateSet.moduleOverrides = sel.moduleOverrides
    }
    if (sosMaxLimit !== undefined) {
      updateSet['loyalty.sosMaxLimit'] = Math.max(0, Math.min(5000, parseInt(sosMaxLimit) || 0))
    }
    if (business !== undefined) {
      if (business.enabled === true && !oldTenant.business?.enabled) {
        const session = await getIdentitySession()
        updateSet['business.enabled'] = true
        updateSet['business.activatedAt'] = new Date()
        updateSet['business.activatedBy'] = session?.user?.id ?? null
      } else {
        updateSet['business.enabled'] = business.enabled === true
      }
    }
    if (promotionLabels !== undefined) {
      if (promotionLabels.sale !== undefined) updateSet['promotionLabels.sale'] = promotionLabels.sale
      if (promotionLabels.info !== undefined) updateSet['promotionLabels.info'] = promotionLabels.info
      if (promotionLabels.announcement !== undefined) updateSet['promotionLabels.announcement'] = promotionLabels.announcement
      if (promotionLabels.loyalty !== undefined) updateSet['promotionLabels.loyalty'] = promotionLabels.loyalty
    }
    if (loyaltyMessaging !== undefined) {
      if (loyaltyMessaging.modalSubtitle !== undefined) updateSet['loyaltyMessaging.modalSubtitle'] = loyaltyMessaging.modalSubtitle
      if (loyaltyMessaging.successTitle !== undefined) updateSet['loyaltyMessaging.successTitle'] = loyaltyMessaging.successTitle
      if (loyaltyMessaging.successMessage !== undefined) updateSet['loyaltyMessaging.successMessage'] = loyaltyMessaging.successMessage
      if (loyaltyMessaging.welcomePointsMsg !== undefined) updateSet['loyaltyMessaging.welcomePointsMsg'] = loyaltyMessaging.welcomePointsMsg
    }
    // Comisión propia del comercio: null = usa el global; si no, 0–100.
    const badPercent = (v: unknown) => v !== null && (!Number.isFinite(Number(v)) || Number(v) < 0 || Number(v) > 100)
    if ((commissionPercent !== undefined && badPercent(commissionPercent)) || (transferCommissionPercent !== undefined && badPercent(transferCommissionPercent))) {
      return NextResponse.json({ error: 'La comisión tiene que ser un número entre 0 y 100 (o vacía para usar el global)' }, { status: 400 })
    }
    if (commissionPercent !== undefined) {
      updateSet['mpOAuth.commissionPercent'] = commissionPercent === null ? null : Number(commissionPercent)
    }
    if (transferCommissionPercent !== undefined) {
      updateSet['transfer.commissionPercent'] = transferCommissionPercent === null ? null : Number(transferCommissionPercent)
    }
    if (features?.cashPaymentEnabledBySuperadmin !== undefined) {
      updateSet['features.cashPaymentEnabledBySuperadmin'] = !!features.cashPaymentEnabledBySuperadmin
    }
    // WhatsApp en el seguimiento del pedido, por medio de pago (06/11).
    if (features?.whatsappOrderTransfer !== undefined) {
      updateSet['features.whatsappOrderTransfer'] = !!features.whatsappOrderTransfer
    }
    if (features?.whatsappOrderMercadoPago !== undefined) {
      updateSet['features.whatsappOrderMercadoPago'] = !!features.whatsappOrderMercadoPago
    }
    // Aviso por WhatsApp a la sede cuando un cliente llega a retirar un canje (10/12/2026).
    if (features?.whatsappRedemptionNotify !== undefined) {
      updateSet['features.whatsappRedemptionNotify'] = !!features.whatsappRedemptionNotify
    }
    if (features?.crm !== undefined) {
      updateSet['features.crm.enabled'] = !!features.crm?.enabled
    }
    if (features?.reservations !== undefined) {
      updateSet['features.reservations'] = !!features.reservations
    }
    if (features?.tgoGrowthPushEnabled !== undefined) {
      updateSet['features.tgoGrowthPushEnabled'] = !!features.tgoGrowthPushEnabled
    }
    if (features?.posEnabled !== undefined) {
      updateSet['features.posEnabled'] = !!features.posEnabled
    }
    // Fase 6: «solo POS» exige POS activo (sin POS no tiene sentido).
    if (features?.posOnly !== undefined) {
      updateSet['features.posOnly'] = !!features.posOnly && (features.posEnabled ?? true) !== false
    }

    // Tienda (05/12/2026): interruptor por comercio. Las claves de flags llevan
    // punto ('storefront.tienda'), así que se reemplaza el objeto entero (igual
    // que /api/superadmin/multisede/flags) en vez de $set con ruta.
    // 06/12/2026: también el buscador de la carta (encendido salvo que se apague).
    const sel = verticalSelection && typeof verticalSelection === 'object' ? verticalSelection as { shopEnabled?: unknown; cartaSearch?: unknown } : {}
    const prevFlags = ((oldTenant.toObject() as { flags?: Record<string, unknown> }).flags) ?? {}
    const nextFlags: Record<string, unknown> = { ...prevFlags }
    if (typeof sel.shopEnabled === 'boolean' && (prevFlags[FLAGS.STOREFRONT_SHOP] === true) !== sel.shopEnabled) {
      nextFlags[FLAGS.STOREFRONT_SHOP] = sel.shopEnabled
    }
    if (typeof sel.cartaSearch === 'boolean' && (prevFlags[FLAGS.STOREFRONT_CARTA_SEARCH] !== false) !== sel.cartaSearch) {
      nextFlags[FLAGS.STOREFRONT_CARTA_SEARCH] = sel.cartaSearch
    }
    if (JSON.stringify(nextFlags) !== JSON.stringify(prevFlags)) {
      await Tenant.collection.updateOne({ _id: oldTenant._id }, { $set: { flags: nextFlags } })
    }

    const tenant = await Tenant.findByIdAndUpdate(
      tenantId,
      { $set: updateSet },
      { new: true, runValidators: true }
    )

    // 3. Sincronización lógica de features/modos según el plan
    if (body.plan && oldTenant.plan !== body.plan) {
      const isCommercePlan = ['trial', 'try', 'buy', 'full'].includes(body.plan)
      
      // A. Habilitar Pedidos (Takeaway) si el nuevo plan es comercial
      // Esto asegura que la sidebar no se bloquee por "dine-in only"
      if (isCommercePlan) {
        await Location.updateMany(
          { tenantId: tenant?._id },
          { $addToSet: { 'settings.orderModes': 'takeaway' } }
        )
      }

      // B. Sincronización de features específicas por plan
      const updates: Record<string, any> = {}
      
      // Reservas: habilitar automáticamente para Crecimiento (buy) y Premium (full)
      if (['buy', 'full'].includes(body.plan)) {
        updates['features.reservations'] = true
      } else {
        // Si baja de plan, deshabilitar features que no aplican
        updates['business.enabled'] = false
      }
      
      // Fidelización: habilitar para todos los planes comerciales
      if (isCommercePlan) {
        updates['loyalty.enabled'] = true
      }

      if (Object.keys(updates).length > 0) {
        await Tenant.findByIdAndUpdate(tenantId, { $set: updates })
      }
    }

    return NextResponse.json({ tenant })
  } catch (error) {
    return NextResponse.json({ error: String(error) }, { status: 500 })
  }
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ tenantId: string }> }
) {
  try {
    const authError = await requireSuperAdmin()
    if (authError) return authError

    const { tenantId } = await params
    await connectDB()

    const tenant = await Tenant.findById(tenantId)
    if (!tenant) {
      return NextResponse.json({ error: 'Tenant no encontrado' }, { status: 404 })
    }

    // Cascade: desactivar usuarios del tenant antes de borrarlo para que
    // ninguna cuenta quede "viva" apuntando a un tenant inexistente.
    // Reversible: reactivalos con isActive: true si el delete falla.
    const deactivated = await User.updateMany(
      { tenantId: tenant._id },
      { $set: { isActive: false } }
    )

    await Tenant.findByIdAndDelete(tenantId)

    return NextResponse.json({ ok: true, deactivatedUsers: deactivated.modifiedCount })
  } catch (error) {
    return NextResponse.json({ error: String(error) }, { status: 500 })
  }
}