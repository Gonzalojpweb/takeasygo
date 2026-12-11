import mongoose from 'mongoose'
import LoyaltyMember from '@/models/LoyaltyMember'
import Order from '@/models/Order'
import StoreItem from '@/models/StoreItem'
import StoreRedemption from '@/models/StoreRedemption'
import Tenant from '@/models/Tenant'
import { hashPhone } from '@/lib/crypto'
import { canAccess } from '@/lib/plans'
import { resolveMaxRewardsPerOrder } from '@/lib/cart-items'
import { evaluateRewardRedemption, isPendingAdvanceBlocking } from '@takeasygo/business'
import { PosError } from '@/lib/pos-online/errors'
import { loadLocationMenu, resolveRewardDelivery, type MenuLike, type ResolvedRewardDelivery } from './reward-delivery'
import { parseRedemptionCredential, redemptionRef, verifyRedemptionDynamicCode } from './redemption-code'
import { safeDecrypt } from '@/lib/crypto'

// ============================================================================
// Canjes del Club en el POS (10/12/2026)
// ============================================================================
// Un canje en el local es una línea «CANJE» a $0 dentro de una venta del POS
// (mesa o mostrador). Viaja en el alta de la ronda (POST /pos/orders) como
// cualquier plato, con `reward`:
//   · { storeItemId }        → canje nuevo con puntos del socio (`clubPhone`).
//                              Descuenta puntos y cupo; el canje nace entregado.
//   · { redemptionId, code } → canje hecho antes en la app (con código): se
//                              entrega en esta venta (pending → claimed).
// La línea lleva el producto de la carta que entrega el premio, así la cocina
// recibe la comanda «CANJE DEL CLUB» y el inventario lo descuenta.
// Lo autorizan encargado y admin; el cajero con PIN de encargado (lo pide la
// ruta). Necesita internet. Si la línea se quita o la venta se anula, el canje
// se revierte: puntos y cupo vuelven; el canje con código vuelve a pendiente.
// ============================================================================

export interface PosRewardInput {
  storeItemId?: string
  redemptionId?: string
  code?: string
}

interface CtxLike {
  tenantId: string
  locationId: string
}

interface DraftLine {
  menuItemId: mongoose.Types.ObjectId | null
  itemType: string
  name: string
  quantity: number
  basePrice: number
  extraPrice: number
  price: number
  subtotal: number
  categoryName: string
  printRole?: 'kitchen' | 'bar' | 'both'
  storeItemId?: mongoose.Types.ObjectId | null
  redemptionId?: mongoose.Types.ObjectId | null
  selectedVariant?: { name: string; price: number; variantId?: string } | null
  promotionTitle?: string | null
  customizations?: unknown[]
}

interface StoreItemLean {
  _id: mongoose.Types.ObjectId
  name: string
  pointsCost: number
  cashValue?: number | null
  stock?: number | null
  maxPerMember?: number | null
  tierRequirement?: string
  linkedMenuItemIds?: mongoose.Types.ObjectId[]
  minItemPurchases?: number
  delivers?: { menuItemId?: unknown; menuItemName?: string | null; variantName?: string | null; quantity?: number } | null
}

interface MemberLean {
  _id: mongoose.Types.ObjectId
  name: string
  phoneHash?: string
  status?: string
  loyalty?: { points?: number; tier?: string }
  sosConfig?: { hasPendingSos?: boolean; sosUsed?: number }
}

const TIER_ORDER: Record<string, number> = { none: 0, bronze: 1, silver: 2, gold: 3 }

/** Nombre y cantidad con los que viaja la línea «CANJE» (el POS los copia tal cual). */
export function rewardLineShape(storeItem: Pick<StoreItemLean, 'name'>, delivery: ResolvedRewardDelivery | null): { name: string; quantity: number; productId: string } {
  if (!delivery) return { name: storeItem.name, quantity: 1, productId: '' }
  const name = delivery.variant ? `${delivery.name} (${delivery.variant.name})` : delivery.name
  return { name, quantity: delivery.quantity, productId: delivery.menuItemId }
}

function memberFilter(ctx: CtxLike, phoneHash: string) {
  return {
    tenantId: new mongoose.Types.ObjectId(ctx.tenantId),
    phoneHash,
    status: 'active',
    $or: [{ locationId: new mongoose.Types.ObjectId(ctx.locationId) }, { locationId: null }, { locationId: { $exists: false } }],
  }
}

function locationScope(ctx: CtxLike) {
  return { $or: [{ locationId: new mongoose.Types.ObjectId(ctx.locationId) }, { locationId: null }, { locationId: { $exists: false } }] }
}

/** Configuración del canje del comercio para el POS. null = el Club no permite canjes. */
export async function posRewardConfig(tenantId: string): Promise<{ maxPerOrder: number } | null> {
  const tenant = await Tenant.findById(tenantId).select('plan store').lean<{ plan?: string; store?: { enabled?: boolean; maxRewardsPerOrder?: number | null } }>()
  if (!tenant || !tenant.store?.enabled || !canAccess(tenant.plan as never, 'store')) return null
  return { maxPerOrder: resolveMaxRewardsPerOrder(tenant.store) }
}

/** Premios que el socio puede canjear HOY en la sede (lista del POS). */
export async function posRewardCatalog(ctx: CtxLike, member: { _id: mongoose.Types.ObjectId; loyalty?: { points?: number; tier?: string } }) {
  const config = await posRewardConfig(ctx.tenantId)
  if (!config) return { enabled: false, maxPerOrder: 0, rewards: [] as PosRewardOption[] }
  const [items, menu] = await Promise.all([
    StoreItem.find({ tenantId: new mongoose.Types.ObjectId(ctx.tenantId), isActive: true, ...locationScope(ctx) })
      .sort({ sortOrder: 1, pointsCost: 1 })
      .select('name pointsCost stock tierRequirement delivers imageUrl')
      .lean<Array<StoreItemLean & { imageUrl?: string }>>(),
    loadLocationMenu(ctx.tenantId, ctx.locationId),
  ])
  const tier = TIER_ORDER[member.loyalty?.tier ?? 'none'] ?? 0
  const rewards: PosRewardOption[] = []
  for (const item of items) {
    if (typeof item.stock === 'number' && item.stock <= 0) continue
    const delivery = resolveRewardDelivery(item.delivers, menu)
    if (delivery.kind === 'missing' || (delivery.kind === 'item' && !delivery.available)) continue
    const shape = rewardLineShape(item, delivery.kind === 'item' ? delivery : null)
    const required = TIER_ORDER[item.tierRequirement ?? 'none'] ?? 0
    rewards.push({
      storeItemId: String(item._id),
      name: item.name,
      pointsCost: item.pointsCost,
      imageUrl: item.imageUrl ?? null,
      line: shape,
      affordable: (member.loyalty?.points ?? 0) >= item.pointsCost,
      tierOk: tier >= required,
    })
  }
  return { enabled: true, maxPerOrder: config.maxPerOrder, rewards }
}

export interface PosRewardOption {
  storeItemId: string
  name: string
  pointsCost: number
  imageUrl: string | null
  /** Línea tal como tiene que viajar en la ronda (nombre, cantidad, producto). */
  line: { name: string; quantity: number; productId: string }
  affordable: boolean
  tierOk: boolean
}

/** Línea «CANJE» de un canje con código (lista del POS). */
export async function codeRedemptionLine(ctx: CtxLike, storeItemId: unknown, menu?: MenuLike | null) {
  const item = await StoreItem.findOne({ _id: storeItemId, tenantId: ctx.tenantId }).select('name delivers').lean<StoreItemLean>()
  if (!item) return null
  const delivery = resolveRewardDelivery(item.delivers, menu === undefined ? await loadLocationMenu(ctx.tenantId, ctx.locationId) : menu)
  return {
    available: delivery.kind === 'none' || (delivery.kind === 'item' && delivery.available),
    line: rewardLineShape(item, delivery.kind === 'item' ? delivery : null),
  }
}

/** Lee `reward` de una línea del POS (forma estricta). null = no es canje. */
export function readRewardInput(raw: unknown): PosRewardInput | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'object') throw PosError.validation('Canje inválido')
  const r = raw as Record<string, unknown>
  const storeItemId = typeof r.storeItemId === 'string' ? r.storeItemId : undefined
  const redemptionId = typeof r.redemptionId === 'string' ? r.redemptionId : undefined
  const code = typeof r.code === 'string' ? r.code.trim().slice(0, 40) : undefined
  if (storeItemId && mongoose.isValidObjectId(storeItemId)) return { storeItemId }
  if (redemptionId && mongoose.isValidObjectId(redemptionId) && code) return { redemptionId, code }
  throw PosError.validation('Canje inválido: falta el premio o el código')
}

function assertLineMatches(line: DraftLine, expected: { name: string; quantity: number }) {
  if (line.name !== expected.name || line.quantity !== expected.quantity) {
    throw PosError.conflict('El premio cambió en la carta: quitá el canje y cargalo de nuevo')
  }
}

function fillRewardLine(line: DraftLine, storeItem: StoreItemLean, delivery: ResolvedRewardDelivery | null, redemptionId: mongoose.Types.ObjectId) {
  line.itemType = 'reward'
  line.storeItemId = storeItem._id
  line.redemptionId = redemptionId
  line.menuItemId = delivery ? new mongoose.Types.ObjectId(delivery.menuItemId) : null
  line.basePrice = 0
  line.extraPrice = 0
  line.price = 0
  line.subtotal = 0
  line.customizations = []
  line.categoryName = delivery?.categoryName ?? ''
  line.promotionTitle = `Canje: ${storeItem.name}`
  if (delivery?.variant) {
    line.selectedVariant = { name: delivery.variant.name, price: 0, ...(delivery.variant.variantId ? { variantId: delivery.variant.variantId } : {}) }
  }
  if (delivery?.printRole && !line.printRole) line.printRole = delivery.printRole
}

export interface PreparedPosRewards {
  orderId: mongoose.Types.ObjectId
  /** Deshace los canjes si la venta no se pudo guardar. */
  rollback: () => Promise<void>
  summary: { newRedemptions: number; codeRedemptions: number; pointsUsed: number; memberId: string | null }
}

/**
 * Valida y aplica los canjes de una ronda nueva del POS ANTES de guardarla.
 * Completa las líneas (itemType reward, producto, $0) y fija el _id de la
 * orden para vincular los canjes. Lanza PosError con el motivo para la caja.
 */
export async function preparePosRewards(
  ctx: CtxLike,
  params: {
    lines: DraftLine[]
    inputs: Array<PosRewardInput | null>
    clubPhone?: unknown
    orderId: mongoose.Types.ObjectId
    /** Quién valida (userId del POS). */
    actor?: string | null
    /** Venta creada por el servidor al llegar el cliente (modo automático). */
    auto?: boolean
  }
): Promise<PreparedPosRewards | null> {
  const entries = params.inputs
    .map((input, i) => (input ? { input, line: params.lines[i] } : null))
    .filter((e): e is { input: PosRewardInput; line: DraftLine } => Boolean(e && e.line))
  if (entries.length === 0) return null

  const config = await posRewardConfig(ctx.tenantId)
  if (!config) throw PosError.conflict('El Club de este comercio no tiene canjes habilitados')

  const menu = await loadLocationMenu(ctx.tenantId, ctx.locationId)
  const newOnes = entries.filter((e) => e.input.storeItemId)
  const withCode = entries.filter((e) => e.input.redemptionId)

  if (newOnes.length > config.maxPerOrder) {
    throw PosError.validation(`Se pueden canjear hasta ${config.maxPerOrder} ${config.maxPerOrder === 1 ? 'premio' : 'premios'} por venta`)
  }

  // ── Canjes nuevos con puntos: socio + reglas del premio ─────────────────
  let member: MemberLean | null = null
  const plannedNew: Array<{ line: DraftLine; item: StoreItemLean; delivery: ResolvedRewardDelivery | null }> = []
  let pointsUsed = 0
  if (newOnes.length > 0) {
    const digits = typeof params.clubPhone === 'string' ? params.clubPhone.replace(/\D/g, '') : ''
    if (digits.length < 8 || digits.length > 15) throw PosError.validation('Para canjear puntos cargá el celular del socio')
    member = await LoyaltyMember.findOne(memberFilter(ctx, hashPhone(digits)))
      .select('name phoneHash status loyalty sosConfig')
      .lean<MemberLean>()
    if (!member) throw PosError.notFound('No hay un socio del Club con ese celular')
    if (isPendingAdvanceBlocking(member.sosConfig?.hasPendingSos, member.sosConfig?.sosUsed, true)) {
      throw PosError.conflict('El socio tiene un adelanto de puntos pendiente: tiene que hacer una compra antes de canjear')
    }
    const ids = newOnes.map((e) => e.input.storeItemId as string)
    const items = await StoreItem.find({ _id: { $in: ids }, tenantId: new mongoose.Types.ObjectId(ctx.tenantId), isActive: true, ...locationScope(ctx) })
      .lean<StoreItemLean[]>()
    const byId = new Map(items.map((i) => [String(i._id), i]))
    const countInOrder = new Map<string, number>()
    for (const e of newOnes) {
      const item = byId.get(e.input.storeItemId as string)
      if (!item) throw PosError.conflict('Uno de los premios ya no está disponible en esta sede')
      const delivery = resolveRewardDelivery(item.delivers, menu)
      if (delivery.kind === 'missing' || (delivery.kind === 'item' && !delivery.available)) {
        throw PosError.conflict(`«${item.name}» no está disponible hoy: el producto está pausado o fuera de la carta`)
      }
      const resolved = delivery.kind === 'item' ? delivery : null
      assertLineMatches(e.line, rewardLineShape(item, resolved))
      const required = TIER_ORDER[item.tierRequirement ?? 'none'] ?? 0
      if ((TIER_ORDER[member.loyalty?.tier ?? 'none'] ?? 0) < required) {
        throw PosError.conflict(`«${item.name}» pide un nivel del Club más alto`)
      }
      const already = (countInOrder.get(String(item._id)) ?? 0) + 1
      countInOrder.set(String(item._id), already)
      if (typeof item.stock === 'number' && item.stock < already) throw PosError.conflict(`«${item.name}» no tiene más cupo de canjes`)
      if (item.maxPerMember) {
        const used = await StoreRedemption.countDocuments({ memberId: member._id, storeItemId: item._id, status: { $in: ['pending', 'claimed'] } })
        if (used + already > item.maxPerMember) throw PosError.conflict(`El socio ya usó todos los canjes de «${item.name}»`)
      }
      if ((item.minItemPurchases ?? 0) > 0 && (item.linkedMenuItemIds?.length ?? 0) > 0) {
        const agg = await Order.aggregate([
          { $match: { tenantId: new mongoose.Types.ObjectId(ctx.tenantId), deletedAt: null, 'customer.phoneHash': member.phoneHash, status: { $nin: ['cancelled'] } } },
          { $unwind: '$items' },
          { $match: { 'items.menuItemId': { $in: item.linkedMenuItemIds }, 'items.itemType': 'menuItem' } },
          { $group: { _id: null, total: { $sum: '$items.quantity' } } },
        ])
        if ((agg[0]?.total ?? 0) < (item.minItemPurchases ?? 0)) {
          throw PosError.conflict(`«${item.name}» pide compras previas que el socio todavía no tiene`)
        }
      }
      pointsUsed += item.pointsCost
      plannedNew.push({ line: e.line, item, delivery: resolved })
    }
  }

  // ── Canjes con código (hechos en la app) ────────────────────────────────
  const plannedCode: Array<{ line: DraftLine; redemptionId: mongoose.Types.ObjectId; item: StoreItemLean; delivery: ResolvedRewardDelivery | null; via: 'qr' | 'code' | 'auto'; step: number | null; fulfillment: Record<string, unknown> }> = []
  for (const e of withCode) {
    const redemption = await StoreRedemption.findOne({ _id: e.input.redemptionId, tenantId: ctx.tenantId })
      .select('status redemptionCode expiresAt locationId storeItemId source fulfillment +qrSecretEnc qrLastStep')
      .lean<{ _id: mongoose.Types.ObjectId; status: string; redemptionCode: string; expiresAt?: Date | null; locationId?: mongoose.Types.ObjectId | null; storeItemId: mongoose.Types.ObjectId; source?: string; fulfillment?: Record<string, unknown> | null; qrSecretEnc?: string | null; qrLastStep?: number | null }>()
    if (!redemption || redemption.source === 'checkout' || redemption.source === 'pos') throw PosError.notFound('Canje no encontrado')
    if (redemption.locationId && String(redemption.locationId) !== ctx.locationId) throw PosError.notFound('Este canje es de otra sede')
    if (redemption.status !== 'pending') throw PosError.conflict('Este canje ya se entregó o no está vigente')
    const check = params.auto
      ? { via: 'auto' as const, step: null }
      : checkRedemptionCredential(redemption, String(e.input.code))
    if (!check) throw PosError.validation('El código no coincide o ya cambió: pedile al cliente que muestre el QR de nuevo')
    if (redemption.expiresAt && redemption.expiresAt <= new Date()) throw PosError.conflict('El canje venció: los puntos vuelven al socio')
    const item = await StoreItem.findOne({ _id: redemption.storeItemId, tenantId: ctx.tenantId }).lean<StoreItemLean>()
    if (!item) throw PosError.notFound('El premio de este canje ya no existe')
    const delivery = resolveRewardDelivery(item.delivers, menu)
    if (delivery.kind === 'missing' || (delivery.kind === 'item' && !delivery.available)) {
      throw PosError.conflict(`«${item.name}» no está disponible hoy: el canje queda guardado para otro día`)
    }
    const resolved = delivery.kind === 'item' ? delivery : null
    assertLineMatches(e.line, rewardLineShape(item, resolved))
    plannedCode.push({ line: e.line, redemptionId: redemption._id, item, delivery: resolved, via: check.via, step: check.step, fulfillment: redemption.fulfillment ?? { stage: 'saved' } })
  }

  // ── Puntos del socio (regla compartida con el canje de la app) ──────────
  let microAdvance = 0
  if (member && pointsUsed > 0) {
    const decision = evaluateRewardRedemption({
      mode: 'standalone',
      pointsBalance: member.loyalty?.points ?? 0,
      pointsRequired: pointsUsed,
      advanceLimit: 250,
      hasPendingAdvance: member.sosConfig?.hasPendingSos,
      pendingAdvanceUsed: member.sosConfig?.sosUsed,
    })
    if (!decision.valid) {
      if (decision.reason === 'insufficient') {
        throw PosError.conflict(`Puntos insuficientes: tiene ${member.loyalty?.points ?? 0} y el canje pide ${pointsUsed}`)
      }
      throw PosError.conflict(decision.error ?? 'El socio no puede canjear ahora')
    }
    if (decision.microAdvanceRequired) {
      const tenant = await Tenant.findById(ctx.tenantId).select('loyalty.sosLimit').lean<{ loyalty?: { sosLimit?: number } }>()
      const withLimit = evaluateRewardRedemption({
        mode: 'standalone',
        pointsBalance: member.loyalty?.points ?? 0,
        pointsRequired: pointsUsed,
        advanceLimit: tenant?.loyalty?.sosLimit ?? 250,
      })
      microAdvance = withLimit.valid ? withLimit.microAdvanceAmount : 0
    }
  }

  // ── Escritura atómica: puntos, cupo y canjes ────────────────────────────
  const created: mongoose.Types.ObjectId[] = []
  const claimed: mongoose.Types.ObjectId[] = []
  const session = await mongoose.startSession()
  try {
    await session.withTransaction(async () => {
      created.length = 0
      claimed.length = 0
      if (member && pointsUsed > 0) {
        const res = await LoyaltyMember.updateOne(
          { _id: member._id, 'loyalty.points': { $gte: pointsUsed } },
          {
            $inc: { 'loyalty.points': -pointsUsed, 'store.totalRedemptions': plannedNew.length, 'store.totalPointsSpent': pointsUsed },
            $set: {
              'store.lastRedemptionAt': new Date(),
              ...(microAdvance > 0 ? { 'sosConfig.hasPendingSos': true, 'sosConfig.sosUsed': microAdvance } : {}),
            },
          },
          { session }
        )
        if (res.modifiedCount !== 1) throw PosError.conflict('Los puntos del socio cambiaron: buscalo de nuevo')
      }
      for (const p of plannedNew) {
        if (typeof p.item.stock === 'number') {
          const res = await StoreItem.updateOne({ _id: p.item._id, stock: { $gt: 0 } }, { $inc: { stock: -1, totalRedemptions: 1 } }, { session })
          if (res.modifiedCount !== 1) throw PosError.conflict(`«${p.item.name}» no tiene más cupo de canjes`)
        } else {
          await StoreItem.updateOne({ _id: p.item._id }, { $inc: { totalRedemptions: 1 } }, { session })
        }
        const [doc] = await StoreRedemption.create(
          [{
            tenantId: new mongoose.Types.ObjectId(ctx.tenantId),
            memberId: member!._id,
            storeItemId: p.item._id,
            pointsUsed: p.item.pointsCost,
            cashValue: p.item.cashValue ?? null,
            status: 'claimed',
            source: 'pos',
            orderId: params.orderId,
            locationId: new mongoose.Types.ObjectId(ctx.locationId),
            claimedAt: new Date(),
          }],
          { session }
        )
        created.push(doc._id as mongoose.Types.ObjectId)
        fillRewardLine(p.line, p.item, p.delivery, doc._id as mongoose.Types.ObjectId)
      }
      for (const p of plannedCode) {
        const res = await StoreRedemption.updateOne(
          { _id: p.redemptionId, tenantId: ctx.tenantId, status: 'pending' },
          {
            $set: {
              status: 'claimed',
              claimedAt: new Date(),
              orderId: params.orderId,
              locationId: new mongoose.Types.ObjectId(ctx.locationId),
              // Objeto completo: los canjes viejos tienen fulfillment null.
              fulfillment: { ...p.fulfillment, acceptedBy: params.auto ? 'auto' : (params.actor ?? null), acceptedVia: p.via, acceptedAt: new Date() },
              ...(p.step !== null ? { qrLastStep: p.step } : {}),
            },
          },
          { session }
        )
        if (res.modifiedCount !== 1) throw PosError.conflict('Este canje ya se entregó')
        claimed.push(p.redemptionId)
        fillRewardLine(p.line, p.item, p.delivery, p.redemptionId)
      }
    })
  } finally {
    await session.endSession()
  }

  return {
    orderId: params.orderId,
    summary: { newRedemptions: created.length, codeRedemptions: claimed.length, pointsUsed, memberId: member ? String(member._id) : null },
    rollback: async () => {
      await revertRedemptions(ctx.tenantId, [...created, ...claimed], 'La venta no se pudo guardar')
    },
  }
}

/**
 * Valida lo que escaneó o tipeó la caja contra el canje: QR dinámico
 * (TGOC:<id>:<código>), código manual (REF-123456) o, para canjes viejos, el
 * código fijo TGO-XXXX-XXXX. null = no coincide.
 */
export function checkRedemptionCredential(
  redemption: { _id: unknown; redemptionCode: string; qrSecretEnc?: string | null; qrLastStep?: number | null },
  raw: string
): { via: 'qr' | 'code'; step: number | null } | null {
  const cred = parseRedemptionCredential(raw)
  if (!cred) return null
  if (cred.kind === 'fixed') {
    // Solo canjes viejos (sin QR dinámico): el código fijo se puede reenviar.
    if (redemption.qrSecretEnc) return null
    return cred.redemptionCode === redemption.redemptionCode.toUpperCase() ? { via: 'code', step: null } : null
  }
  if (cred.kind === 'qr' && cred.redemptionId !== String(redemption._id)) return null
  if (cred.kind === 'manual' && cred.ref !== redemptionRef(redemption.redemptionCode)) return null
  if (!redemption.qrSecretEnc) return null
  const step = verifyRedemptionDynamicCode(safeDecrypt(redemption.qrSecretEnc), cred.code, redemption.qrLastStep ?? null)
  return step === null ? null : { via: 'qr', step }
}

/**
 * Revierte canjes del POS. Canje nuevo (source pos): cancelado + puntos y
 * cupo de vuelta. Canje con código: vuelve a pendiente (el socio lo puede
 * retirar otro día). Idempotente: solo toca canjes entregados.
 */
export async function revertRedemptions(tenantId: string, redemptionIds: unknown[], reason: string): Promise<number> {
  const ids = redemptionIds.filter((id) => id && mongoose.isValidObjectId(String(id))).map((id) => new mongoose.Types.ObjectId(String(id)))
  if (ids.length === 0) return 0
  let reverted = 0
  for (const id of ids) {
    const flipped = await StoreRedemption.findOneAndUpdate(
      { _id: id, tenantId: new mongoose.Types.ObjectId(tenantId), status: 'claimed', source: 'pos' },
      { $set: { status: 'cancelled' } },
      { new: true }
    ).lean<{ memberId: mongoose.Types.ObjectId; storeItemId: mongoose.Types.ObjectId; pointsUsed: number }>()
    if (flipped) {
      reverted++
      if (flipped.pointsUsed > 0) {
        await LoyaltyMember.updateOne(
          { _id: flipped.memberId },
          { $inc: { 'loyalty.points': flipped.pointsUsed, 'store.totalRedemptions': -1, 'store.totalPointsSpent': -flipped.pointsUsed } }
        )
      }
      const item = await StoreItem.findById(flipped.storeItemId).select('stock').lean<{ stock?: number | null }>()
      await StoreItem.updateOne(
        { _id: flipped.storeItemId },
        typeof item?.stock === 'number' ? { $inc: { stock: 1, totalRedemptions: -1 } } : { $inc: { totalRedemptions: -1 } }
      )
      continue
    }
    const back = await StoreRedemption.updateOne(
      { _id: id, tenantId: new mongoose.Types.ObjectId(tenantId), status: 'claimed', source: { $in: ['standalone', null] } },
      [{
        $set: {
          status: 'pending',
          claimedAt: null,
          orderId: null,
          fulfillment: { $mergeObjects: [{ $ifNull: ['$fulfillment', { stage: 'saved' }] }, { acceptedBy: null, acceptedVia: null, acceptedAt: null }] },
        },
      }]
    )
    if (back.modifiedCount === 1) reverted++
  }
  if (reverted > 0) console.log(`[club/pos] ${reverted} canje(s) revertido(s): ${reason}`)
  return reverted
}

/** Canjes de las líneas «CANJE» de una lista de líneas (las que se quitaron). */
export function redemptionIdsOf(lines: Array<{ itemType?: string; redemptionId?: unknown }>): unknown[] {
  return lines.filter((l) => l.itemType === 'reward' && l.redemptionId).map((l) => l.redemptionId)
}

/** Revierte todos los canjes del POS de una venta anulada o cancelada. Nunca tira. */
export async function revertPosRewardsForOrder(order: { _id?: unknown; tenantId?: unknown; items?: Array<{ itemType?: string; redemptionId?: unknown }> }, reason: string): Promise<void> {
  try {
    const ids = redemptionIdsOf(order.items ?? [])
    if (ids.length === 0 || !order.tenantId) return
    await revertRedemptions(String(order.tenantId), ids, reason)
  } catch (err) {
    console.error('[club/pos] no se pudieron revertir los canjes de la venta:', err)
  }
}
