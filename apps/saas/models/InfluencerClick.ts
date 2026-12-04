import mongoose, { Schema, Document } from 'mongoose'

// Clic en el link de un influencer (04/12/2026). Sin datos personales: solo un
// identificador anónimo del navegador (para contar visitantes únicos).
export interface IInfluencerClick extends Document {
  influencerId: mongoose.Types.ObjectId
  visitorId: string
  /** El navegador ya tenía el link de OTRO influencer vigente (gana el primero). */
  firstTouchKept: boolean
  at: Date
}

const InfluencerClickSchema = new Schema<IInfluencerClick>({
  influencerId: { type: Schema.Types.ObjectId, ref: 'Influencer', required: true },
  visitorId: { type: String, required: true, maxlength: 64 },
  firstTouchKept: { type: Boolean, default: false },
  at: { type: Date, default: () => new Date() },
})

InfluencerClickSchema.index({ influencerId: 1, at: -1 })
InfluencerClickSchema.index({ at: 1 }, { expireAfterSeconds: 400 * 86_400 })

if (process.env.NODE_ENV !== 'production') Reflect.deleteProperty(mongoose.models, 'InfluencerClick')
const InfluencerClick = (mongoose.models.InfluencerClick as mongoose.Model<IInfluencerClick>) || mongoose.model<IInfluencerClick>('InfluencerClick', InfluencerClickSchema)
export default InfluencerClick
