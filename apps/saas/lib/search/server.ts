// ============================================================================
// Búsqueda en el servidor (06/12/2026) — listados grandes (socios, CRM, usuarios)
// ============================================================================
// Mismo criterio que la búsqueda compartida, en Mongo: cada palabra tiene que
// aparecer (sin tildes ni mayúsculas) en alguno de los campos. Los errores de
// tipeo quedan para las búsquedas locales (en el servidor serían lentas sin
// un índice especial). SIEMPRE combinar con el filtro por comercio primero:
// este filtro nunca reemplaza al tenantId.
// ============================================================================

import { searchRegexSources } from '@takeasygo/business'

/** { $and: [palabra → { $or: campos }] } o null si no hay búsqueda. */
export function mongoSearchFilter(query: string, fields: string[]): { $and: Array<{ $or: Array<Record<string, { $regex: string; $options: string }>> }> } | null {
  const sources = searchRegexSources(query)
  if (sources.length === 0 || fields.length === 0) return null
  return { $and: sources.map(src => ({ $or: fields.map(f => ({ [f]: { $regex: src, $options: 'i' } })) })) }
}
