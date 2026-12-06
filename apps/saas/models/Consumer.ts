import mongoose, { Schema, Document, Types } from 'mongoose'

export type ConsumerSource =
  | 'checkout'
  | 'qr_scan'
  | 'admin'
  | 'manual_import'
  | 'explore'
  | 'promotion'
  | 'hidden_reward'
  | 'referral'
  | 'corporate_session'
  | 'pos_manual'
  | 'backfill'
  | 'unknown'

export interface IConsumer extends Document {
  name: string
  email: string
  phone: string
  phoneHash: string
  emailHash: string
  tenantIds: Types.ObjectId[]
  totalOrders: number
  /** Total gastado por el consumidor en centavos. @storedAs cents */
  totalSpent: number
  firstOrderAt: Date | null
  lastOrderAt: Date | null
  isLoyaltyMember: boolean
  isCorporate: boolean
  corporateAccountId: Types.ObjectId | null
  source: ConsumerSource
  tags: string[]
  /** Índice ciego para buscar (huellas HMAC, sin datos en claro). lib/search/blind-index. */
  searchTokens?: string[]
  createdAt: Date
  updatedAt: Date
}

const ConsumerSchema = new Schema<IConsumer>(
  {
    name: { type: String, default: '' },
    email: { type: String, default: '' },
    phone: { type: String, default: '' },
    phoneHash: { type: String, default: null },
    emailHash: { type: String },
    tenantIds: [{ type: Schema.Types.ObjectId, ref: 'Tenant' }],
    // 06/12/2026: huellas para buscar por nombre/teléfono/email cifrados.
    searchTokens: { type: [String], default: undefined },
    totalOrders: { type: Number, default: 0 },
    totalSpent: { type: Number, default: 0 },
    firstOrderAt: { type: Date, default: null },
    lastOrderAt: { type: Date, default: null },
    isLoyaltyMember: { type: Boolean, default: false },
    isCorporate: { type: Boolean, default: false },
    corporateAccountId: { type: Schema.Types.ObjectId, default: null },
    source: {
      type: String,
      required: true,
      enum: ['checkout', 'qr_scan', 'admin', 'manual_import', 'explore',
        'promotion', 'hidden_reward', 'referral', 'corporate_session', 'pos_manual',
        'backfill', 'unknown'],
    },
    // 06/12/2026: sin lista vacía por defecto. Con default [] cada alta nueva
    // chocaba con el índice compuesto { tenantIds, tags } («cannot index
    // parallel arrays»: dos listas en un mismo índice) y fallaba: desde el
    // 13/10 no se creaba ningún cliente nuevo en el CRM.
    tags: {
      type: [String],
      default: undefined,
    },
  },
  { timestamps: true }
)

ConsumerSchema.index({ phoneHash: 1 }, { unique: true, sparse: true })
ConsumerSchema.index(
  { emailHash: 1 },
  {
    unique: true,
    partialFilterExpression: { emailHash: { $type: 'string', $gt: '' } },
  }
)
ConsumerSchema.index({ tenantIds: 1 })
ConsumerSchema.index({ lastOrderAt: -1 })
ConsumerSchema.index({ totalSpent: -1 })
ConsumerSchema.index({ tenantIds: 1, source: 1 })
// Búsqueda de clientes por índice ciego (siempre junto al filtro tenantIds).
// Índice simple: Mongo no permite un índice compuesto de dos listas
// (tenantIds y searchTokens son arrays → «cannot index parallel arrays»).
ConsumerSchema.index({ searchTokens: 1 })
// Índice simple (antes { tenantIds, tags }: inválido, ver tags arriba). El
// índice viejo de producción se borra con scripts/customers/fix-consumer-indexes.ts.
ConsumerSchema.index({ tags: 1 })
ConsumerSchema.index({ tenantIds: 1, updatedAt: 1 })

const Consumer =
  mongoose.models.Consumer ||
  mongoose.model<IConsumer>('Consumer', ConsumerSchema)

export default Consumer
