import mongoose, { Schema, Document } from 'mongoose'

// ============================================================================
// QrCharge — cobro con QR presencial de MercadoPago desde el POS (03/12/2026)
// ============================================================================
// Una order de MercadoPago (API de Orders, QR dinámico) por intento de cobro.
// Acotado a tenant + sede. `feeCents` es la comisión de la red de un canje que
// viajó en el split (la liquidación semanal la descuenta como ya cobrada).
// ============================================================================

export type QrChargeStateValue = 'waiting' | 'approved' | 'rejected' | 'canceled' | 'expired' | 'error'

export interface IQrCharge extends Document {
  tenantId: mongoose.Types.ObjectId
  locationId: mongoose.Types.ObjectId
  orderPosId: string
  mpOrderId: string
  amountCents: number
  /** @storedAs cents */
  feeCents: number
  /** Movimiento de la red cuya comisión viajó en el split (o null). */
  ledgerId: string | null
  qrData: string
  state: QrChargeStateValue
  paymentId: string | null
  detail: string
  createdBy: string
  createdAt: Date
  updatedAt: Date
}

const QrChargeSchema = new Schema<IQrCharge>(
  {
    tenantId: { type: Schema.Types.ObjectId, ref: 'Tenant', required: true },
    locationId: { type: Schema.Types.ObjectId, ref: 'Location', required: true },
    orderPosId: { type: String, required: true, maxlength: 100 },
    mpOrderId: { type: String, required: true, maxlength: 120 },
    amountCents: { type: Number, required: true, min: 1 },
    feeCents: { type: Number, default: 0, min: 0 },
    ledgerId: { type: String, default: null },
    qrData: { type: String, required: true, maxlength: 2000 },
    state: { type: String, enum: ['waiting', 'approved', 'rejected', 'canceled', 'expired', 'error'], default: 'waiting' },
    paymentId: { type: String, default: null },
    detail: { type: String, default: '', maxlength: 200 },
    createdBy: { type: String, required: true },
  },
  { timestamps: true }
)

QrChargeSchema.index({ tenantId: 1, mpOrderId: 1 }, { unique: true })
QrChargeSchema.index({ tenantId: 1, orderPosId: 1, createdAt: -1 })
QrChargeSchema.index({ ledgerId: 1, state: 1 })

if (process.env.NODE_ENV !== 'production') {
  Reflect.deleteProperty(mongoose.models, 'QrCharge')
}

const QrCharge =
  (mongoose.models.QrCharge as mongoose.Model<IQrCharge>) ||
  mongoose.model<IQrCharge>('QrCharge', QrChargeSchema)

export default QrCharge
