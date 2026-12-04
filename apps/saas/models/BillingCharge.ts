import mongoose, { Schema, type Document, type Types } from 'mongoose'

// ============================================================================
// BillingCharge — un cobro del plan mensual por comercio y por mes
// ============================================================================
// Cobro automático (rama automatico, 03/12/2026 — PLAN-COBRO-AUTOMATICO.md).
// Es el historial que antes no existía: qué se cobra, cuándo, si se avisó 24 h
// antes, cómo terminó. Sobre esto se apoyan el aviso, el cobro (etapa 2) y la
// pausa por falta de pago (etapa 3).
//   · Uno por (tenantId, cycleKey). cycleKey = "YYYY-MM" del día de cobro.
//   · dueAt = día de cobro 00:00 hora de Argentina.
//   · El monto se congela al crear el ciclo (si el superadmin lo cambia, rige
//     desde el ciclo siguiente que todavía no se creó).
// ============================================================================

export const BILLING_CHARGE_STATUSES = [
  'scheduled',   // creado, todavía no vence
  'processing',  // Mercado Pago lo está cobrando
  'approved',    // cobrado
  'rejected',    // rechazado (Mercado Pago puede reintentar)
  'recycling',   // Mercado Pago en reintentos
  'failed',      // sin cobrar al terminar la gracia
  'paid_manual', // el superadmin lo marcó como cobrado
  'cancelled',   // anulado (p. ej. se apagó el cobro automático antes de vencer)
] as const
export type BillingChargeStatus = (typeof BILLING_CHARGE_STATUSES)[number]

export interface IBillingCharge extends Document {
  tenantId: Types.ObjectId
  cycleKey: string
  dueAt: Date
  /** @storedAs cents */
  amountCents: number
  status: BillingChargeStatus
  /** Cuándo se mandó el aviso de 24 h (null = todavía no). */
  reminderSentAt: Date | null
  /** Pagos de Mercado Pago asociados (authorized_payments / payments). */
  mpPaymentIds: string[]
  paidAt: Date | null
  /** Primer rechazo informado por Mercado Pago: desde acá corren las 48 h de gracia (etapa 3). */
  failedAt: Date | null
  /** Último estado del pago según Mercado Pago (approved, rejected, …) y su detalle. */
  lastPaymentStatus: string | null
  lastStatusDetail: string | null
  /** Saldado con descuentos en las ventas (etapa 5). Cuando llega al monto, el cobro queda pagado. @storedAs cents */
  compensatedCents: number
  createdAt: Date
  updatedAt: Date
}

const BillingChargeSchema = new Schema<IBillingCharge>(
  {
    tenantId: { type: Schema.Types.ObjectId, ref: 'Tenant', required: true },
    cycleKey: { type: String, required: true, match: /^\d{4}-\d{2}$/ },
    dueAt: { type: Date, required: true },
    amountCents: { type: Number, required: true, min: 0 },
    status: { type: String, enum: BILLING_CHARGE_STATUSES, default: 'scheduled' },
    reminderSentAt: { type: Date, default: null },
    mpPaymentIds: { type: [String], default: [] },
    paidAt: { type: Date, default: null },
    failedAt: { type: Date, default: null },
    lastPaymentStatus: { type: String, default: null },
    lastStatusDetail: { type: String, default: null },
    compensatedCents: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true },
)

BillingChargeSchema.index({ tenantId: 1, cycleKey: 1 }, { unique: true })
BillingChargeSchema.index({ status: 1, dueAt: 1 })

export default (mongoose.models.BillingCharge as mongoose.Model<IBillingCharge>) ||
  mongoose.model<IBillingCharge>('BillingCharge', BillingChargeSchema)
