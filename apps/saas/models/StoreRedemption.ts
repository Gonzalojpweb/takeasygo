import mongoose, { Schema, Document } from 'mongoose'
import crypto from 'crypto'

export type StoreRedemptionStatus = 'pending' | 'claimed' | 'expired' | 'cancelled'

/**
 * De dónde sale el canje:
 * - 'standalone': el miembro canjea desde la billetera/tienda. Se descuentan
 *   puntos al crear, expira en `redemptionExpiryHours` y se reclama con código.
 * - 'checkout': el premio viaja con el pedido (línea $0 en `Order.items`).
 *   Los puntos se descuentan al aprobar el pago y el canje NO expira: se cierra
 *   al entregar el pedido. Si el pedido se cancela, se revierte junto con él.
 * - 'pos': canje hecho en el local desde el POS (10/12/2026). Los puntos se
 *   descuentan al cargar la línea «CANJE» y el canje nace entregado
 *   (claimed). Si la línea se quita o la venta se anula, vuelven.
 */
export type StoreRedemptionSource = 'checkout' | 'standalone' | 'pos'

/**
 * Canje sin compra (standalone), 10/12/2026: en qué punto está la entrega.
 *  · saved    → canjeado en la app, el cliente todavía no llegó al local.
 *  · arrived  → el cliente marcó «Ya estoy en el local»: sale el ticket en
 *               caja, el aviso por WhatsApp (si está activo) y aparece en la
 *               bandeja «Canjes» del POS.
 * Después de validar, el canje pasa a status 'claimed' con orderId (la venta
 * a $0 que imprime la comanda y descuenta inventario); «preparando» y
 * «entregado» salen del estado de esa venta.
 */
export type RedemptionStage = 'saved' | 'arrived'

export interface IRedemptionFulfillment {
  stage: RedemptionStage
  arrivedAt?: Date | null
  /** Aviso por WhatsApp a la sede (null = no se mandó o se agrupó en otro). */
  notifiedAt?: Date | null
  /** Ticket de canje encolado en la impresora de caja. */
  ticketQueuedAt?: Date | null
  /** Quién validó la entrega (userId del POS o 'auto'). */
  acceptedBy?: string | null
  /** Cómo se validó: QR dinámico, código fijo (legacy) o automático al llegar. */
  acceptedVia?: 'qr' | 'code' | 'auto' | null
  acceptedAt?: Date | null
}

export interface IStoreRedemption extends Document {
  tenantId: mongoose.Types.ObjectId
  memberId: mongoose.Types.ObjectId
  storeItemId: mongoose.Types.ObjectId

  // Información del canje
  /** Puntos usados en el canje. Not cents — stored as points. */
  pointsUsed: number
  /** Valor en centavos del artículo canjeado. @storedAs cents */
  cashValue?: number

  // Estado
  status: StoreRedemptionStatus

  // Validación
  redemptionCode: string  // Código único para validar en el local

  // Origen y vínculo con el pedido (canje checkout)
  source: StoreRedemptionSource
  /** Pedido del que forma parte el premio. null = canje standalone. */
  orderId?: mongoose.Types.ObjectId | null
  /** Premio del programa de referidos (pointsUsed 0). null = canje normal. */
  referralId?: mongoose.Types.ObjectId | null

  // Metadata
  locationId?: mongoose.Types.ObjectId  // Dónde se reclamó (o sede del pedido)
  claimedAt?: Date
  expiresAt?: Date | null

  /** Canje sin compra: etapa de la entrega (ver RedemptionStage). */
  fulfillment?: IRedemptionFulfillment | null
  /** Secreto del QR dinámico (cifrado). Nunca sale del servidor. */
  qrSecretEnc?: string | null
  /** Último paso del QR aceptado (un código no se usa dos veces). */
  qrLastStep?: number | null

  createdAt: Date
  updatedAt: Date
}

const StoreRedemptionSchema = new Schema<IStoreRedemption>(
  {
    tenantId: {
      type: Schema.Types.ObjectId,
      ref: 'Tenant',
      required: true,
      index: true,
    },

    memberId: {
      type: Schema.Types.ObjectId,
      ref: 'LoyaltyMember',
      required: true,
      index: true,
    },

    storeItemId: {
      type: Schema.Types.ObjectId,
      ref: 'StoreItem',
      required: true,
      index: true,
    },

    pointsUsed: {
      type: Number,
      required: [true, 'Los puntos usados son obligatorios'],
      // 0 solo para premios del programa de referidos (no cuestan puntos).
      min: [0, 'Los puntos usados no pueden ser negativos'],
    },

    cashValue: {
      type: Number,
      min: [0, 'El valor en cash no puede ser negativo'],
      default: null,
    },

    status: {
      type: String,
      enum: ['pending', 'claimed', 'expired', 'cancelled'],
      default: 'pending',
      index: true,
    },

    redemptionCode: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },

    source: {
      type: String,
      enum: ['checkout', 'standalone', 'pos'],
      default: 'standalone',
      index: true,
    },

    /** Pedido del que forma parte el premio (solo source: 'checkout'). */
    orderId: {
      type: Schema.Types.ObjectId,
      ref: 'Order',
      default: null,
      index: true,
    },

    locationId: {
      type: Schema.Types.ObjectId,
      ref: 'Location',
      default: null,
    },

    /** Premio del programa de referidos (lib/referrals). */
    referralId: {
      type: Schema.Types.ObjectId,
      ref: 'Referral',
      default: null,
    },

    claimedAt: {
      type: Date,
      default: null,
    },

    expiresAt: {
      type: Date,
      default: null,
    },

    fulfillment: {
      type: new Schema(
        {
          stage: { type: String, enum: ['saved', 'arrived'], default: 'saved' },
          arrivedAt: { type: Date, default: null },
          notifiedAt: { type: Date, default: null },
          ticketQueuedAt: { type: Date, default: null },
          acceptedBy: { type: String, default: null },
          acceptedVia: { type: String, enum: ['qr', 'code', 'auto', null], default: null },
          acceptedAt: { type: Date, default: null },
        },
        { _id: false }
      ),
      default: null,
    },

    qrSecretEnc: { type: String, default: null, select: false },
    qrLastStep: { type: Number, default: null },
  },
  {
    timestamps: true,
  }
)

// Índices compuestos
StoreRedemptionSchema.index({ tenantId: 1, memberId: 1, status: 1 })
StoreRedemptionSchema.index({ tenantId: 1, redemptionCode: 1 })
StoreRedemptionSchema.index({ memberId: 1, status: 1, createdAt: -1 })
StoreRedemptionSchema.index({ expiresAt: 1, status: 1 })
// Canjes que viajan con un pedido: lookup por orden y conteo por fuente
StoreRedemptionSchema.index({ tenantId: 1, orderId: 1, status: 1 })
StoreRedemptionSchema.index({ tenantId: 1, source: 1, status: 1 })
// Bandeja «Canjes» del POS: pendientes de la sede por etapa
StoreRedemptionSchema.index({ tenantId: 1, locationId: 1, status: 1, 'fulfillment.stage': 1 })

// Helper para generar código de redención único
function generateRedemptionCode(): string {
  // Formato: TGO-XXXX-XXXX (ej: TGO-A3F7-K9M2)
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
  const segment = () => Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join('')
  return `TGO-${segment()}-${segment()}`
}

// Middleware pre-validate: generar redemptionCode único
StoreRedemptionSchema.pre('validate', async function () {
  if (!this.redemptionCode) {
    let code = generateRedemptionCode()
    let attempts = 0
    const maxAttempts = 10

    while (attempts < maxAttempts) {
      const exists = await (this.constructor as any).findOne({ redemptionCode: code }).lean()
      if (!exists) break
      code = generateRedemptionCode()
      attempts++
    }

    this.redemptionCode = code
  }
})

// Middleware pre-validate: calcular expiresAt si no existe
StoreRedemptionSchema.pre('validate', function () {
  // El canje que viaja con el pedido NO vence: vive mientras el pedido esté
  // pendiente y se cierra al entregarlo. Ponerle un plazo fijo generaba
  // canjes "vencidos" con puntos ya descontados cuando el pago tardaba.
  if (this.source === 'checkout' || this.source === 'pos') {
    this.expiresAt = null
    return
  }
  if (!this.expiresAt && this.status === 'pending') {
    // Por defecto, expira en 24 horas (puede ser configurado por tenant)
    this.expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000)
  }
})

const StoreRedemption =
  mongoose.models.StoreRedemption ||
  mongoose.model<IStoreRedemption>('StoreRedemption', StoreRedemptionSchema)

export default StoreRedemption
