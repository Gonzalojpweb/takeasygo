import mongoose, { Schema, Document } from 'mongoose'

// ============================================================================
// InfluencerAttribution — qué influencer trajo a cada comercio (04/12/2026)
// ============================================================================
// Una por comercio (índice único): la atribución es del primer link y no se
// cambia sola. Estados:
//   registered → approved → installed       (lo detecta el sistema)
//   expired    (llegó con el link vencido; el superadmin puede reactivarla)
//   rejected   (autorreferido, duplicado o decisión del superadmin, con motivo)
// «installed» = aprobado por el superadmin + conectado a una cuenta REAL de
// Mercado Pago (verificado con MP: una cuenta de prueba no cuenta).
// La comisión se fija al cargar la implementación cobrada: % del influencer,
// en pesos, con su equivalente en dólares al oficial (BNA) de ese día.
// `history` guarda cada cambio (quién, cuándo, qué): nada se pisa en silencio.
// ============================================================================

export type AttributionStatus = 'registered' | 'approved' | 'installed' | 'expired' | 'rejected'
export type AttributionSource = 'link' | 'lead' | 'manual'

export interface IInfluencerAttribution extends Document {
  influencerId: mongoose.Types.ObjectId
  tenantId: mongoose.Types.ObjectId
  source: AttributionSource
  status: AttributionStatus
  clickedAt: Date | null
  windowDays: number
  registeredAt: Date
  approvedAt: Date | null
  installedAt: Date | null
  rejectReason: string
  manual: { by: string; reason: string } | null
  mp: { userId: string | null; real: boolean | null; checkedAt: Date | null; detail: string }
  implementation: { amountCents: number; paidAt: Date | null; recordedBy: string } | null
  commission: {
    percent: number
    amountCents: number
    usdRate: number
    rateSource: 'bna_oficial' | 'respaldo'
    rateDate: Date
    usdCents: number
  } | null
  payout: { status: 'pending' | 'paid'; paidAt: Date | null; method: string; reference: string; paidBy: string } | null
  history: Array<{ at: Date; by: string; action: string; detail: string }>
  createdAt: Date
  updatedAt: Date
}

const AttributionSchema = new Schema<IInfluencerAttribution>(
  {
    influencerId: { type: Schema.Types.ObjectId, ref: 'Influencer', required: true },
    tenantId: { type: Schema.Types.ObjectId, ref: 'Tenant', required: true },
    source: { type: String, enum: ['link', 'lead', 'manual'], required: true },
    status: { type: String, enum: ['registered', 'approved', 'installed', 'expired', 'rejected'], default: 'registered' },
    clickedAt: { type: Date, default: null },
    windowDays: { type: Number, default: 30 },
    registeredAt: { type: Date, default: () => new Date() },
    approvedAt: { type: Date, default: null },
    installedAt: { type: Date, default: null },
    rejectReason: { type: String, default: '', maxlength: 300 },
    manual: { type: new Schema({ by: String, reason: { type: String, maxlength: 300 } }, { _id: false }), default: null },
    mp: {
      type: new Schema({ userId: { type: String, default: null }, real: { type: Boolean, default: null }, checkedAt: { type: Date, default: null }, detail: { type: String, default: '' } }, { _id: false }),
      default: () => ({ userId: null, real: null, checkedAt: null, detail: '' }),
    },
    implementation: { type: new Schema({ amountCents: { type: Number, min: 0 }, paidAt: Date, recordedBy: String }, { _id: false }), default: null },
    commission: {
      type: new Schema({ percent: Number, amountCents: Number, usdRate: Number, rateSource: { type: String, enum: ['bna_oficial', 'respaldo'] }, rateDate: Date, usdCents: Number }, { _id: false }),
      default: null,
    },
    payout: {
      type: new Schema({ status: { type: String, enum: ['pending', 'paid'] }, paidAt: Date, method: { type: String, maxlength: 60 }, reference: { type: String, maxlength: 200 }, paidBy: String }, { _id: false }),
      default: null,
    },
    history: { type: [{ _id: false, at: Date, by: String, action: String, detail: { type: String, maxlength: 300 } }], default: [] },
  },
  { timestamps: true }
)

AttributionSchema.index({ tenantId: 1 }, { unique: true })
AttributionSchema.index({ influencerId: 1, registeredAt: -1 })
AttributionSchema.index({ status: 1 })

if (process.env.NODE_ENV !== 'production') Reflect.deleteProperty(mongoose.models, 'InfluencerAttribution')
const InfluencerAttribution = (mongoose.models.InfluencerAttribution as mongoose.Model<IInfluencerAttribution>) || mongoose.model<IInfluencerAttribution>('InfluencerAttribution', AttributionSchema)
export default InfluencerAttribution
