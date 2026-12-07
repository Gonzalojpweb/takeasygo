// ─────────────────────────────────────────────────────────────────────────────
// Lectura de un comercio desde la colección REAL del SaaS (06/12/2026)
// ─────────────────────────────────────────────────────────────────────────────
// TenantModel de @takeasygo/db apunta a «sync_tenants», que está vacía en
// producción: todo lo que lo usaba no encontraba el comercio (perfil del POS
// sin módulos → Salón y Reservaciones siempre visibles; búsqueda de clientes
// respondiendo 404; regla de mitad y mitad ignorada; cierre Z sin nombre).
// Los comercios viven en «tenants» (los escribe el SaaS). Acá solo se LEE, con
// los campos pedidos. Si la base no está lista, devuelve null.
// ─────────────────────────────────────────────────────────────────────────────

import mongoose from "mongoose"

export type TenantFields = Record<string, 0 | 1>

export async function findTenantById<T = Record<string, unknown>>(
  tenantId: string | mongoose.Types.ObjectId,
  fields?: string[]
): Promise<(T & { _id: mongoose.Types.ObjectId }) | null> {
  const db = mongoose.connection.db
  if (!db) return null
  let _id: mongoose.Types.ObjectId
  try {
    _id = typeof tenantId === "string" ? new mongoose.Types.ObjectId(tenantId) : tenantId
  } catch {
    return null
  }
  const projection = fields?.length ? Object.fromEntries(fields.map((f) => [f, 1])) : undefined
  return (await db.collection("tenants").findOne({ _id }, projection ? { projection } : {})) as (T & { _id: mongoose.Types.ObjectId }) | null
}
