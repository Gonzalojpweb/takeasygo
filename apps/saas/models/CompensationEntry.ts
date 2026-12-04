import mongoose, { Schema, type Document, type Types } from 'mongoose'

// ============================================================================
// CompensationEntry — cada descuento de deuda hecho en una venta (etapa 5)
// ============================================================================
// Cobro automático (rama automatico, PLAN-COBRO-AUTOMATICO.md 5.c). Es el
// «detalle venta por venta» que ve el comercio en Comisiones y la base para
// revertir si el pedido se devuelve.
//   · kind 'sale'     → descuento en una venta con Mercado Pago.
//   · kind 'credit'   → saldo a favor usado contra una deuda nueva.
//   · kind 'reversal' → el pedido se devolvió: la deuda vuelve a aparecer.
// allocations: a qué se aplicó (plan impago o comisiones de transferencia).
// ============================================================================

export interface CompensationAllocation {
  type: 'subscription' | 'commissions' | 'credit'
  chargeId?: string | null
  settlementId?: string | null
  /** @storedAs cents */
  cents: number
}

export interface ICompensationEntry extends Document {
  tenantId: Types.ObjectId
  kind: 'sale' | 'credit' | 'reversal'
  orderId: Types.ObjectId | null
  orderNumber: string | null
  /** Total de la venta. @storedAs cents */
  saleCents: number
  /** Lo que fue a la deuda (negativo en una reversión). @storedAs cents */
  compensatedCents: number
  allocations: CompensationAllocation[]
  createdAt: Date
  updatedAt: Date
}

const AllocationSchema = new Schema<CompensationAllocation>(
  {
    type: { type: String, enum: ['subscription', 'commissions', 'credit'], required: true },
    chargeId: { type: String, default: null },
    settlementId: { type: String, default: null },
    cents: { type: Number, required: true },
  },
  { _id: false },
)

const CompensationEntrySchema = new Schema<ICompensationEntry>(
  {
    tenantId: { type: Schema.Types.ObjectId, ref: 'Tenant', required: true },
    kind: { type: String, enum: ['sale', 'credit', 'reversal'], required: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', default: null },
    orderNumber: { type: String, default: null },
    saleCents: { type: Number, default: 0 },
    compensatedCents: { type: Number, required: true },
    allocations: { type: [AllocationSchema], default: [] },
  },
  { timestamps: true },
)

CompensationEntrySchema.index({ tenantId: 1, createdAt: -1 })
// Una venta se aplica una sola vez (y se revierte una sola vez).
CompensationEntrySchema.index({ orderId: 1, kind: 1 }, { unique: true, partialFilterExpression: { orderId: { $type: 'objectId' }, kind: { $in: ['sale', 'reversal'] } } })

export default (mongoose.models.CompensationEntry as mongoose.Model<ICompensationEntry>) ||
  mongoose.model<ICompensationEntry>('CompensationEntry', CompensationEntrySchema)
