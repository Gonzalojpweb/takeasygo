// ============================================================================
// Escribir flags de un comercio (06/12/2026) — solo servidor
// ============================================================================
// Las claves de flags llevan punto ('inventory.v3', 'storefront.tienda'). Un
// $set por ruta ('flags.inventory.v3') las convierte en objetos anidados que
// isFlagEnabled no encontraba. Acá se reemplaza el objeto `flags` entero, con
// la clave plana, y se borra la forma anidada heredada de esa misma clave.
// ============================================================================

import mongoose from 'mongoose'
import Tenant from '@/models/Tenant'

type FlagValue = boolean | string | number | null

/** Saca la forma anidada heredada de una clave ({ inventory: { v3 } } para 'inventory.v3'). */
export function withoutNestedFlag(flags: Record<string, unknown>, flag: string): Record<string, unknown> {
  const parts = flag.split('.')
  if (parts.length < 2) return { ...flags }
  const out: Record<string, unknown> = { ...flags }
  const head = parts[0]
  const node = out[head]
  if (!node || typeof node !== 'object' || Array.isArray(node)) return out
  const copy = JSON.parse(JSON.stringify(node)) as Record<string, unknown>
  // borra la hoja y deja los hermanos (si los hubiera)
  let cur: Record<string, unknown> = copy
  for (let i = 1; i < parts.length - 1; i++) {
    const next = cur[parts[i]]
    if (!next || typeof next !== 'object') return out
    cur = next as Record<string, unknown>
  }
  delete cur[parts[parts.length - 1]]
  const empty = (o: unknown): boolean => !!o && typeof o === 'object' && Object.values(o as object).every(empty) && !Array.isArray(o)
  if (empty(copy)) delete out[head]
  else out[head] = copy
  return out
}

/** Guarda una flag del comercio con la clave plana (y limpia la forma vieja). */
export async function setTenantFlag(tenantId: mongoose.Types.ObjectId | string, flag: string, value: FlagValue): Promise<Record<string, unknown>> {
  const _id = typeof tenantId === 'string' ? new mongoose.Types.ObjectId(tenantId) : tenantId
  const doc = await Tenant.collection.findOne({ _id }, { projection: { flags: 1 } }) as { flags?: Record<string, unknown> } | null
  const next = { ...withoutNestedFlag(doc?.flags ?? {}, flag), [flag]: value }
  await Tenant.collection.updateOne({ _id }, { $set: { flags: next } })
  return next
}
