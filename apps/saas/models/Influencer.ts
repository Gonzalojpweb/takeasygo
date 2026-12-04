import mongoose, { Schema, Document } from 'mongoose'

// ============================================================================
// Influencer — quien promociona TakeasyGO y trae comercios con su link (04/12/2026)
// ============================================================================
// Todo lo comercial lo define el superadmin por influencer: ventana del link
// (7/15/30 días), % de la implementación que cobra, beneficio informativo para
// el comercio (meses sin licencia) y mensaje de bienvenida.
// ============================================================================

export const INFLUENCER_WINDOWS = [7, 15, 30] as const
export type InfluencerWindow = (typeof INFLUENCER_WINDOWS)[number]

export interface IInfluencer extends Document {
  name: string
  email: string
  phone: string
  /** Código del link: takeasygo.com/r/<code>. Único, minúsculas. */
  code: string
  /** Usuario con rol 'influencer' para entrar a su panel. */
  userId: mongoose.Types.ObjectId | null
  windowDays: InfluencerWindow
  /** % de la implementación cobrada que le corresponde (default 50). */
  commissionPercent: number
  /** Beneficio informativo para el comercio: meses sin licencia (lo aplica el superadmin). */
  freeMonths: number
  /** Mensaje del influencer que ve el comercio al registrarse. */
  welcomeMessage: string
  status: 'active' | 'paused'
  notes: string
  createdBy: string
  createdAt: Date
  updatedAt: Date
}

const InfluencerSchema = new Schema<IInfluencer>(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    email: { type: String, required: true, trim: true, lowercase: true, maxlength: 200 },
    phone: { type: String, default: '', trim: true, maxlength: 30 },
    code: { type: String, required: true, trim: true, lowercase: true, match: /^[a-z0-9-]{3,40}$/ },
    userId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    windowDays: { type: Number, enum: INFLUENCER_WINDOWS, default: 30 },
    commissionPercent: { type: Number, default: 50, min: 0, max: 100 },
    freeMonths: { type: Number, default: 0, min: 0, max: 12 },
    welcomeMessage: { type: String, default: '', maxlength: 300 },
    status: { type: String, enum: ['active', 'paused'], default: 'active' },
    notes: { type: String, default: '', maxlength: 1000 },
    createdBy: { type: String, default: '' },
  },
  { timestamps: true }
)

InfluencerSchema.index({ code: 1 }, { unique: true })
InfluencerSchema.index({ email: 1 })
InfluencerSchema.index({ userId: 1 }, { sparse: true })

if (process.env.NODE_ENV !== 'production') Reflect.deleteProperty(mongoose.models, 'Influencer')
const Influencer = (mongoose.models.Influencer as mongoose.Model<IInfluencer>) || mongoose.model<IInfluencer>('Influencer', InfluencerSchema)
export default Influencer
