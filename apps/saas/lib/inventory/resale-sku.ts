// Pura (sin base ni sesión): la usan lib/inventory/read y los tests.

/**
 * Insumo de mercadería de una receta «de reventa»: exactamente un insumo
 * `merchandise`, 1 unidad por venta. Esos ítems se evalúan como reventa.
 */
export function resaleSkuOf(items: Array<{ skuId: unknown; quantity: number; unit: string }>, costs: Map<string, { kind?: string }>): string | null {
  if (items.length !== 1) return null
  const [only] = items
  if (only.quantity !== 1 || only.unit !== 'unit') return null
  return costs.get(String(only.skuId))?.kind === 'merchandise' ? String(only.skuId) : null
}
