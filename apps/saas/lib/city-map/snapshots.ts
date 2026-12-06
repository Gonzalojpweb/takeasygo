// ============================================================================
// city-map/snapshots.ts — Fotos del mapa de demanda (superadmin)
// ============================================================================
// «Actualizar» lee los pedidos con envío de toda la red (solo lectura),
// arma el informe agregado y lo guarda como una foto nueva. A medida que la
// red crece, cada foto muestra por qué barrios avanzar.
// ============================================================================
import mongoose from 'mongoose'
import { connectDB } from '@/lib/mongoose'
import CityDemandSnapshot from '@/models/CityDemandSnapshot'
import { buildCityDemandReport, type CityDemandReport } from './core'
import { collectCityDemandInputs } from './collect'

export const CITY_MAP_PERIODS = [3, 6, 12] as const
export type CityMapPeriod = (typeof CITY_MAP_PERIODS)[number]
export const DEFAULT_CITY_MAP_PERIOD: CityMapPeriod = 6

/** Fotos que se conservan (las más viejas se borran al generar una nueva). */
export const MAX_SNAPSHOTS = 36
/** Entre una foto y la siguiente: evita que dos clics seguidos lean toda la red dos veces. */
export const MIN_INTERVAL_MS = 60_000

export class CityMapError extends Error {
  constructor(message: string, public status: number, public code: string) {
    super(message)
  }
}

export function isCityMapPeriod(n: unknown): n is CityMapPeriod {
  return typeof n === 'number' && (CITY_MAP_PERIODS as readonly number[]).includes(n)
}

export interface SnapshotView {
  id: string
  months: number
  createdAt: string
  createdBy: string
  durationMs: number
  report: CityDemandReport
}

function toView(doc: { _id: unknown; months: number; createdAt: Date; createdBy?: { name?: string }; durationMs?: number; report: CityDemandReport }): SnapshotView {
  return {
    id: String(doc._id),
    months: doc.months,
    createdAt: new Date(doc.createdAt).toISOString(),
    createdBy: doc.createdBy?.name ?? 'Superadmin',
    durationMs: doc.durationMs ?? 0,
    // Las fechas del informe vuelven de Mongo como Date: se serializan para el cliente.
    report: JSON.parse(JSON.stringify(doc.report)) as CityDemandReport,
  }
}

/** Las últimas fotos (la primera es la vigente). */
export async function listCitySnapshots(limit = 2): Promise<SnapshotView[]> {
  await connectDB()
  const docs = await CityDemandSnapshot.find({}).sort({ createdAt: -1 }).limit(limit).lean()
  return docs.map((d) => toView(d as unknown as Parameters<typeof toView>[0]))
}

export async function generateCitySnapshot(months: CityMapPeriod, actor: { userId: string | null; name: string }): Promise<SnapshotView> {
  await connectDB()
  const last = await CityDemandSnapshot.findOne({}).sort({ createdAt: -1 }).select('createdAt').lean()
  if (last && Date.now() - new Date(last.createdAt).getTime() < MIN_INTERVAL_MS) {
    throw new CityMapError('Ya se generó una foto hace menos de un minuto. Esperá un momento.', 429, 'too_soon')
  }

  const started = Date.now()
  const to = new Date()
  const from = new Date(to)
  from.setMonth(from.getMonth() - months)

  const db = mongoose.connection.db
  if (!db) throw new CityMapError('Sin conexión a la base', 503, 'no_db')
  const inputs = await collectCityDemandInputs(db, { from, to })
  const report = buildCityDemandReport({ ...inputs, from, to })

  const doc = await CityDemandSnapshot.create({ months, from, to, createdAt: new Date(), createdBy: actor, durationMs: Date.now() - started, report })

  // Poda: solo se conservan las últimas MAX_SNAPSHOTS.
  const old = await CityDemandSnapshot.find({}).sort({ createdAt: -1 }).skip(MAX_SNAPSHOTS).select('_id').lean()
  if (old.length) await CityDemandSnapshot.deleteMany({ _id: { $in: old.map((o) => o._id) } })

  return toView(doc.toObject() as unknown as Parameters<typeof toView>[0])
}
