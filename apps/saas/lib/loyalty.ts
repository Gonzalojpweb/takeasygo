import mongoose from 'mongoose'
import LoyaltyMember from '@/models/LoyaltyMember'
import LocationLoyaltyConfig from '@/models/LocationLoyaltyConfig'
import Order from '@/models/Order'
import StoreItem from '@/models/StoreItem'
import StoreRedemption from '@/models/StoreRedemption'
import { syncWalletPoints } from '@/lib/walletService'
import { evaluateRewardRedemption, computeMicroAdvance } from '@takeasygo/business'

/**
 * Get the loyalty points config for a specific location.
 * When perLocation is enabled on the tenant, returns the LocationLoyaltyConfig.
 * Otherwise falls back to tenant.pointsConfig.
 */
export async function getPointsConfigForLocation(
  tenant: any,
  locationId?: mongoose.Types.ObjectId | string | null
): Promise<any> {
  const perLocation = tenant.loyalty?.perLocation === true
  if (!perLocation || !locationId) {
    return tenant.pointsConfig
  }
  const config = await LocationLoyaltyConfig.findOne({ locationId }).lean()
  return config?.pointsConfig || tenant.pointsConfig
}

// 03/12/2026: la cuenta de puntos vive en lib/loyalty-points (pura, sin base
// de datos) para que la carta y el checkout muestren «Ganá hasta X puntos» con
// la MISMA regla que acredita el server. Se re-exporta para no romper imports.
import { calculatePointsBreakdown, calculatePoints } from './loyalty-points'
export { calculatePointsBreakdown, calculatePoints }

export async function validateCheckoutRewards(
  member: any,
  rewardItemIds: string[],
  loyaltyPointsRequired: number,
  tenant: any,
  locationId?: string
): Promise<{ valid: boolean; error?: string; resolved: any[]; microSosRequired?: boolean }> {
  if (!rewardItemIds || rewardItemIds.length === 0) {
    return { valid: true, resolved: [] }
  }
  if (loyaltyPointsRequired <= 0) {
    return { valid: false, error: 'Puntos requeridos inválidos', resolved: [] }
  }

  // Buscar items que estén disponibles en la ubicación especificada o globalmente
  const locationQuery = locationId
    ? { $or: [{ locationId: null }, { locationId: { $exists: false } }, { locationId }] }
    : { $or: [{ locationId: null }, { locationId: { $exists: false } }] }

  const items = await StoreItem.find({
    _id: { $in: rewardItemIds },
    tenantId: tenant._id,
    isActive: true,
    ...locationQuery,
  }).lean()

  if (items.length !== rewardItemIds.length) {
    return { valid: false, error: 'Uno o más ítems de premio no están disponibles', resolved: [] }
  }

  const resolved: any[] = []
  let dbTotalPointsCost = 0

  for (const item of items) {
    dbTotalPointsCost += item.pointsCost
    resolved.push({
      storeItemId: item._id,
      storeItemName: item.name,
      pointsCost: item.pointsCost,
      cashValue: item.cashValue ?? null,
    })
  }

  // Cross-check: lo que el cliente dice que gasta debe coincidir con la DB
  if (dbTotalPointsCost !== loyaltyPointsRequired) {
    return {
      valid: false,
      error: `El costo en puntos no coincide: la DB indica ${dbTotalPointsCost}, el cliente indicó ${loyaltyPointsRequired}.`,
      resolved: [],
    }
  }

  // Decisión de saldo / adelanto / micro-adelanto: regla única compartida en
  // @takeasygo/business (también la usa el canje standalone y el POS).
  const decision = evaluateRewardRedemption({
    mode: 'checkout',
    pointsBalance: member.loyalty?.points ?? 0,
    pointsRequired: loyaltyPointsRequired,
    advanceLimit: tenant.loyalty?.sosLimit ?? 0,
    advanceMaxLimit: tenant.loyalty?.sosMaxLimit ?? 0,
    hasPendingAdvance: member.sosConfig?.hasPendingSos,
  })

  if (!decision.valid) {
    return {
      valid: false,
      error: decision.error ?? 'No podés canjear este premio con tu saldo actual.',
      resolved: [],
    }
  }

  return { valid: true, resolved, microSosRequired: decision.microAdvanceRequired }
}

export async function processRewardDeduction(
  order: any,
  tenant: any,
  session?: mongoose.ClientSession
) {
  if (!order.rewardItems || order.rewardItems.length === 0) return null

  if (order.rewardDeductionProcessed) {
    return null
  }

  const totalPointsCost = order.rewardItems.reduce((sum: number, r: any) => sum + (r.pointsCost || 0), 0)
  if (totalPointsCost <= 0) return null

  const query: any = {
    tenantId: tenant._id,
    phoneHash: order.customer.phoneHash,
    status: 'active',
  }

  // Per-location: scope member lookup by locationId from the order
  const perLocation = tenant.loyalty?.perLocation === true
  if (perLocation && order.locationId) {
    query.locationId = order.locationId
  }

  const member = await LoyaltyMember.findOne(query).session(session || null)
  if (!member) return null

  const currentPoints = member.loyalty?.points ?? 0
  const newBalance = currentPoints - totalPointsCost
  const isAdvance = order.rewardAdvanceApplied === true

  // Micro-SOS: si el saldo queda en exactamente 0 y no se usó SOS explícito,
  // forzar un adelanto pequeño para que el miembro siempre tenga deuda que consolidar
  if (newBalance === 0 && !isAdvance) {
    const microSosAmount = computeMicroAdvance(totalPointsCost, tenant.loyalty?.sosLimit ?? 250)

    member.loyalty.points = -microSosAmount
    member.sosConfig.hasPendingSos = true
    member.sosConfig.sosUsed = microSosAmount
    order.rewardAdvanceApplied = true
    order.rewardAdvanceAmount = microSosAmount
  } else if (isAdvance) {
    member.loyalty.points = newBalance
    member.sosConfig.hasPendingSos = true
    member.sosConfig.sosUsed = (member.sosConfig.sosUsed || 0) + Math.abs(Math.min(0, newBalance))
  } else {
    member.loyalty.points = newBalance
  }

  member.store.totalRedemptions = (member.store.totalRedemptions || 0) + order.rewardItems.length
  member.store.totalPointsSpent = (member.store.totalPointsSpent || 0) + totalPointsCost
  member.store.lastRedemptionAt = new Date()

  await member.save({ session })

  // ─── Atribución TGO APP ─────────────────────────────────────────────
  // Si el miembro usó reward advance y el último contacto fue del superadmin,
  // marcar la orden como generada por TGO. Resetear el campo para que la
  // atribución se "consume" — la próxima vez que canjee sin contacto nuevo,
  // no se hereda una atribución vieja.
  if (isAdvance && member.lastRewardAdvanceAttemptedBy === 'superadmin') {
    await Order.updateOne(
      { _id: order._id },
      { $set: { source: 'tgo-app' } }
    ).session(session || null)
    await LoyaltyMember.updateOne(
      { _id: member._id },
      { $set: { lastRewardAdvanceAttemptedBy: null } }
    ).session(session || null)
  }
  // ──────────────────────────────────────────────────────────────────────

  order.rewardDeductionProcessed = true

  if (member.wallet?.googleObjectId) {
    syncWalletPoints(member._id).catch(() => {})
  }

  return member
}

/**
 * Revert reward redemptions when an order is cancelled or payment fails.
 * - Cancels pending StoreRedemption records (matched by orderId; legacy ones
 *   without orderId fall back to member + storeItemId + creation window)
 * - Restores StoreItem stock
 * - If points were already deducted (rewardDeductionProcessed), restores them
 */
export async function revertRewardRedemptions(order: any, tenant: any, session?: mongoose.ClientSession) {
  // Red de beneficios (03/12/2026): el beneficio canjeado online vuelve al
  // cliente cuando el pedido se cancela o no se paga. Todos los caminos de
  // cancelación pasan por acá. Nunca tira.
  if (order?.networkBenefit?.ledgerId) {
    const { restoreOnlineRedemption } = await import('@/lib/network/engine')
    await restoreOnlineRedemption(order)
  }
  // Canjes del Club hechos en el POS (10/12/2026): viven en las líneas
  // «CANJE» (redemptionId), no en rewardItems. Nunca tira.
  if (Array.isArray(order?.items) && order.items.some((i: any) => i?.itemType === 'reward' && i?.redemptionId)) {
    const { revertPosRewardsForOrder } = await import('@/lib/club/pos-rewards')
    await revertPosRewardsForOrder(order, 'Pedido cancelado')
  }
  if (!order.rewardItems || order.rewardItems.length === 0) return

  const storeItemIds = order.rewardItems.map((r: any) => r.storeItemId).filter(Boolean)

  // 1. Canjes vinculados a esta orden (source: 'checkout'). Es el camino nuevo
  //    y el único correcto: no depende de que exista el miembro.
  if (order._id) {
    const byOrder = await StoreRedemption.updateMany(
      { orderId: order._id, status: 'pending' },
      { $set: { status: 'cancelled' } },
      { session }
    )
    if (byOrder.modifiedCount > 0) {
      console.log(`[Loyalty] Reverted ${byOrder.modifiedCount} StoreRedemptions for order ${order.orderNumber}`)
    }
  }

  // Sin phoneHash no hay miembro: no hay puntos que devolver, pero el stock
  // igual se restaura más abajo.
  if (!order.customer?.phoneHash) return

  const query: any = {
    tenantId: tenant._id,
    phoneHash: order.customer.phoneHash,
    status: 'active',
  }
  const perLocation = tenant.loyalty?.perLocation === true
  if (perLocation && order.locationId) {
    query.locationId = order.locationId
  }
  const member = await LoyaltyMember.findOne(query).session(session || null)
  if (!member) return

  // 2. Canjes LEGACY (creados antes de existir orderId). Se acotan por ventana
  //    de creación para no cancelar un canje standalone independiente del mismo
  //    miembro y del mismo premio.
  if (storeItemIds.length > 0 && order.createdAt) {
    const windowStart = new Date(new Date(order.createdAt).getTime() - 10 * 60 * 1000)
    const redemptionResult = await StoreRedemption.updateMany(
      {
        memberId: member._id,
        storeItemId: { $in: storeItemIds },
        status: 'pending',
        $or: [{ orderId: null }, { orderId: { $exists: false } }],
        createdAt: { $gte: windowStart },
      },
      { $set: { status: 'cancelled' } },
      { session }
    )
    if (redemptionResult.modifiedCount > 0) {
      console.log(`[Loyalty] Reverted ${redemptionResult.modifiedCount} legacy StoreRedemptions for order ${order.orderNumber}`)
    }
  }

  // 3. Restore StoreItem stock (solo si el premio tiene cupo: sumar sobre un
  //    stock null —ilimitado— hacía fallar el $inc).
  for (const reward of order.rewardItems) {
    if (reward.storeItemId) {
      const item = await StoreItem.findById(reward.storeItemId).select('stock').session(session || null).lean() as { stock?: number | null } | null
      await StoreItem.updateOne(
        { _id: reward.storeItemId },
        typeof item?.stock === 'number' ? { $inc: { stock: 1, totalRedemptions: -1 } } : { $inc: { totalRedemptions: -1 } },
        { session }
      )
    }
  }

  // 4. If points were already deducted, restore them
  if (order.rewardDeductionProcessed) {
    const pointsToRestore = order.rewardItems.reduce(
      (sum: number, r: any) => sum + (r.pointsCost || 0), 0
    )
    member.loyalty.points = (member.loyalty.points ?? 0) + pointsToRestore
    member.store.totalRedemptions = Math.max(0, (member.store.totalRedemptions || 0) - order.rewardItems.length)
    member.store.totalPointsSpent = Math.max(0, (member.store.totalPointsSpent || 0) - pointsToRestore)
    await member.save({ session })
    console.log(`[Loyalty] Restored ${pointsToRestore} points to member ${member._id} for cancelled order ${order.orderNumber}`)

    order.rewardDeductionProcessed = false
    await order.save({ session })
  }
}

export async function addPointsFromOrder(order: any, tenant: any, session?: mongoose.ClientSession, forceMemberId?: any) {
  if (order.loyaltyPointsCredited) return null

  const locationId = order.locationId || null
  const pointsConfig = await getPointsConfigForLocation(tenant, locationId)

  // B11: Si no hay phoneHash (usuario solo email), no rendirse — buscar por email
  if (!order.customer?.phoneHash && !forceMemberId) {
    if (!order.customer?.email) return null
    try {
      const { safeDecrypt } = require('@/lib/crypto')
      const emailRaw = safeDecrypt(order.customer.email).toLowerCase().trim()
      if (!emailRaw) return null

      const memberQuery: any = {
        tenantId: tenant._id,
        email: emailRaw,
        status: 'active',
      }
      // Per-location: scope by locationId
      const perLocation = tenant.loyalty?.perLocation === true
      if (perLocation && locationId) {
        memberQuery.locationId = locationId
      }

      const member = await LoyaltyMember.findOne(memberQuery).session(session || null)

      if (!member) return null

      const pointsToAdd = calculatePoints(
        order.items?.filter((i: any) => i.itemType !== 'reward')?.reduce((sum: number, i: any) => sum + (i.subtotal || 0), 0) ?? order.total ?? 0,
        pointsConfig,
      )
      if (pointsToAdd <= 0) return null

      // Atomic claim: set loyaltyPointsCredited=true only if still false.
      // Prevents race condition between webhook, reconcile, and tracking page.
      const claimed = await Order.findOneAndUpdate(
        { _id: order._id, loyaltyPointsCredited: { $ne: true } },
        { $set: { loyaltyPointsCredited: true } },
        { session, returnDocument: 'after' }
      )
      if (!claimed) return null

      await LoyaltyMember.updateOne(
        { _id: member._id },
        {
          $inc: { 'loyalty.points': pointsToAdd, 'cache.totalOrders': 1, 'cache.totalSpent': order.total ?? 0 },
          $set: { 'cache.lastOrderAt': new Date(), 'cache.updatedAt': new Date() },
        },
        { session }
      )

      order.loyaltyPointsCredited = true

      if (member.wallet?.googleObjectId) {
        setImmediate(() => { syncWalletPoints(member._id).catch(() => {}) })
      }

      return { member, breakdown: { basePoints: pointsToAdd, microBonus: 0, total: pointsToAdd }, consolidated: false }
    } catch {
      return null
    }
  }

  if (!order.customer?.phoneHash && !forceMemberId) return null

  // Atomic claim: set loyaltyPointsCredited=true only if still false.
  // Prevents race condition between webhook, reconcile, and tracking page.
  const claimed = await Order.findOneAndUpdate(
    { _id: order._id, loyaltyPointsCredited: { $ne: true } },
    { $set: { loyaltyPointsCredited: true } },
    { session, returnDocument: 'after' }
  )
  if (!claimed) return null

  const saleItemsTotal = order.items
    ?.filter((i: any) => i.itemType !== 'reward')
    ?.reduce((sum: number, i: any) => sum + (i.subtotal || 0), 0) ?? order.total ?? 0

  const breakdown = calculatePointsBreakdown(saleItemsTotal, pointsConfig)
  const pointsToAdd = breakdown.total
  if (pointsToAdd <= 0) return null

  const query: any = {
    tenantId: tenant._id,
    status: 'active',
  }

  // Per-location: scope member lookup by locationId
  const perLocation = tenant.loyalty?.perLocation === true
  if (perLocation && locationId) {
    query.locationId = locationId
  }

  if (forceMemberId) {
    query._id = forceMemberId
  } else {
    const hashes = [order.customer.phoneHash]

    if (order.customer.phone) {
      try {
        const { safeDecrypt } = require('@/lib/crypto')
        const phoneRaw = safeDecrypt(order.customer.phone)
        const digits = phoneRaw.replace(/\D/g, '')

        const hashWithPlus = require('crypto').createHash('sha256').update('+' + digits).digest('hex')
        const hashDigits = require('crypto').createHash('sha256').update(digits).digest('hex')
        const last10 = digits.length >= 10 ? digits.slice(-10) : digits
        const hash10 = require('crypto').createHash('sha256').update(last10).digest('hex')

        if (!hashes.includes(hashWithPlus)) hashes.push(hashWithPlus)
        if (!hashes.includes(hashDigits)) hashes.push(hashDigits)
        if (!hashes.includes(hash10)) hashes.push(hash10)
      } catch (err) {
        console.error('[Loyalty] Error generando variantes de hash para búsqueda', err)
      }
    }

    const orConditions: any[] = [
      { phoneHash: { $in: hashes.filter(Boolean) } }
    ]

    if (order.customer.email) {
      try {
        const { safeDecrypt } = require('@/lib/crypto')
        const emailRaw = safeDecrypt(order.customer.email).toLowerCase().trim()
        if (emailRaw) orConditions.push({ email: emailRaw })
      } catch (err) {
        console.error('[Loyalty] Error desencriptando email para búsqueda de miembro', err)
      }
    }

    query.$or = orConditions
  }

  let member: any = null
  try {
    member = await LoyaltyMember.findOne(query).session(session || null)
  } catch {
    return null
  }

  if (!member) return null

  const hasDebt = member.sosConfig?.hasPendingSos && (member.sosConfig?.sosUsed || 0) > 0

  let consolidated = false

  if (hasDebt) {
    const currentDebt = member.sosConfig.sosUsed
    let remainingPoints = pointsToAdd

    if (currentDebt > 0) {
      if (remainingPoints >= currentDebt) {
        member.sosConfig.sosUsed = 0
        member.sosConfig.hasPendingSos = false
        member.loyalty.points = remainingPoints - currentDebt
        remainingPoints = 0
        consolidated = true
      } else {
        member.sosConfig.sosUsed = currentDebt - remainingPoints
        member.sosConfig.hasPendingSos = true
        member.loyalty.points = 0
        remainingPoints = 0
        consolidated = true
      }
    }

    member.cache.totalOrders = (member.cache.totalOrders || 0) + 1
    member.cache.totalSpent = (member.cache.totalSpent || 0) + (order.total ?? 0)
    member.cache.lastOrderAt = new Date()
    member.cache.updatedAt = new Date()

    await member.save({ session })
  } else {
    try {
      const updated = await LoyaltyMember.findOneAndUpdate(
        { _id: member._id },
        {
          $inc: {
            'cache.totalOrders': 1,
            'cache.totalSpent': order.total ?? 0,
            'loyalty.points': pointsToAdd,
          },
          $set: {
            'cache.lastOrderAt': new Date(),
            'cache.updatedAt': new Date(),
          },
        },
        { session, upsert: false, returnDocument: "after" }
      )
      if (updated) member = updated
    } catch (err) {
      console.error('[Loyalty] Error actualizando miembro:', err)
      return null
    }
  }

  // Auto-liberar hasPendingSos si el saldo cruzó a >= 0 (en caso de que estuviera en deuda
  // y la inyección de puntos lo haya dejado en positivo o cero)
  if (member.sosConfig?.hasPendingSos && member.loyalty?.points >= 0) {
    member.sosConfig.hasPendingSos = false
    member.sosConfig.sosUsed = 0
    consolidated = true
    await member.save({ session })
  }

  if (member && member.wallet?.googleObjectId) {
    setImmediate(async () => {
      try {
        await syncWalletPoints(member._id)
      } catch (err) {
        console.error('[Loyalty] Error sincronizando wallet:', err)
      }
    })
  }

  return { member, breakdown, consolidated }
}

export async function reconcileMissingPoints(member: any, tenant: any, explicitlyApprovedOrderId?: any) {
  if (!tenant.loyalty?.enabled) return { totalReconciled: 0, anyConsolidated: false }

  const hashes = [member.phoneHash]

  if (member.phone) {
    const digits = member.phone.replace(/\D/g, '')
    const crypto = require('crypto')

    const hashPlus = crypto.createHash('sha256').update('+' + digits).digest('hex')
    const hashDigits = crypto.createHash('sha256').update(digits).digest('hex')
    const last10 = digits.length >= 10 ? digits.slice(-10) : digits
    const hash10 = crypto.createHash('sha256').update(last10).digest('hex')

    if (!hashes.includes(hashPlus)) hashes.push(hashPlus)
    if (!hashes.includes(hashDigits)) hashes.push(hashDigits)
    if (!hashes.includes(hash10)) hashes.push(hash10)
  }

  const orConditions: any[] = [
    { 'payment.status': 'approved' },
    { status: { $in: ['confirmed', 'preparing', 'ready', 'delivered'] } }
  ]
  if (explicitlyApprovedOrderId) {
    orConditions.push({ _id: explicitlyApprovedOrderId })
  }

  const query: any = {
    tenantId: tenant._id,
    loyaltyPointsCredited: { $ne: true },
    $or: orConditions,
    $and: [
      {
        $or: [
          { 'customer.phoneHash': { $in: hashes } },
          { email: member.email ? member.email.toLowerCase().trim() : '___never___' }
        ]
      }
    ]
  }

  // Per-location: scope order query by member's locationId
  const perLocation = tenant.loyalty?.perLocation === true
  if (perLocation && member.locationId) {
    query.locationId = member.locationId
  }

  const orders = await Order.find({ ...query, deletedAt: null })

  let totalReconciled = 0
  let anyConsolidated = false
  for (const order of orders) {
    const result = await addPointsFromOrder(order, tenant, undefined, member._id)
    if (result) {
      totalReconciled++
      if (result.consolidated) anyConsolidated = true
    }
  }

  return { totalReconciled, anyConsolidated }
}
