import mongoose, { Schema, Document } from 'mongoose'
import type { CityDemandReport } from '@/lib/city-map/core'

// ============================================================================
// CityDemandSnapshot — foto del mapa de demanda de la ciudad (superadmin)
// ============================================================================
// La genera un superadmin con «Actualizar» (lib/city-map/snapshots.ts). Guarda
// el informe ya agregado: totales por zona, comercio, sede, cruces y celdas de
// 500 m con al menos 5 clientes. NUNCA direcciones, coordenadas de clientes
// ni teléfonos. Se guardan las últimas fotos para ver cómo crece cada barrio.
// ============================================================================

export interface ICityDemandSnapshot extends Document {
  months: number
  from: Date
  to: Date
  createdAt: Date
  createdBy: { userId: string | null; name: string }
  durationMs: number
  report: CityDemandReport
}

const CityDemandSnapshotSchema = new Schema<ICityDemandSnapshot>(
  {
    months: { type: Number, required: true, min: 1, max: 24 },
    from: { type: Date, required: true },
    to: { type: Date, required: true },
    createdAt: { type: Date, required: true, default: () => new Date() },
    createdBy: {
      _id: false,
      userId: { type: String, default: null },
      name: { type: String, default: 'Superadmin' },
    },
    durationMs: { type: Number, default: 0 },
    // Informe agregado (lib/city-map/core.ts → CityDemandReport).
    report: { type: Schema.Types.Mixed, required: true },
  },
  { timestamps: false, minimize: false },
)

CityDemandSnapshotSchema.index({ createdAt: -1 })

if (process.env.NODE_ENV !== 'production') {
  delete (mongoose.models as Record<string, unknown>).CityDemandSnapshot
}

const CityDemandSnapshot = (mongoose.models.CityDemandSnapshot as mongoose.Model<ICityDemandSnapshot>)
  || mongoose.model<ICityDemandSnapshot>('CityDemandSnapshot', CityDemandSnapshotSchema)

export default CityDemandSnapshot
