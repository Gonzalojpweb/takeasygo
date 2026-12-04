import Order from '@/models/Order'
import type { ICoOccurrencePair } from '@/models/MenuInsights'
import type mongoose from 'mongoose'

const WINDOW_DAYS = 90   // historial máximo a analizar
const MIN_COUNT   = 2    // par debe aparecer en ≥ 2 órdenes para ser válido
const MAX_PAIRS   = 100  // top N pares a guardar

/**
 * Analiza las órdenes aprobadas de los últimos 90 días y devuelve
 * los pares de items pedidos juntos con mayor frecuencia.
 *
 * Solo incluye órdenes con ≥ 2 ítems distintos.
 * Los pares están normalizados: itemA < itemB (string comparison).
 */
export async function computeMenuInsights(
  tenantId: mongoose.Types.ObjectId,
  locationId: mongoose.Types.ObjectId,
): Promise<{ pairs: ICoOccurrencePair[]; totalOrdersAnalyzed: number }> {
  const startDate = new Date(Date.now() - WINDOW_DAYS * 24 * 60 * 60 * 1000)

  // Solo órdenes pagas y con items
  // Usamos string para locationId porque en algunas órdenes antiguas se guardó como string
  const locationStr = locationId.toString()
  const orders = await Order.find(
    {
      tenantId,
      $or: [
        { locationId: locationId },
        { locationId: locationStr },
      ],
      deletedAt: null,
      'payment.status': 'approved',
      createdAt: { $gte: startDate },
    },
    'items.menuItemId',
  ).lean()

  // Filtrar órdenes con ≥ 2 ítems distintos (excluir items sin menuItemId como promos)
  const multiItemOrders = orders.filter((o) => {
    const ids = new Set(
      o.items
        .map((i: any) => String(i.menuItemId))
        .filter((id) => id && id !== 'undefined'),
    )
    return ids.size >= 2
  })

  if (multiItemOrders.length === 0) {
    return { pairs: [], totalOrdersAnalyzed: 0 }
  }

  // Contar co-ocurrencias: clave normalizada "minId:maxId"
  const coMap = new Map<string, number>()

  for (const order of multiItemOrders) {
    const ids = [...new Set(
      order.items
        .map((i: any) => String(i.menuItemId))
        .filter((id) => id && id !== 'undefined'),
    )]

    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const [a, b] = [ids[i], ids[j]].sort()
        const key = `${a}:${b}`
        coMap.set(key, (coMap.get(key) ?? 0) + 1)
      }
    }
  }

  // Convertir a array, filtrar por mínimo y ordenar por popularidad
  const pairs: ICoOccurrencePair[] = Array.from(coMap.entries())
    .filter(([, count]) => count >= MIN_COUNT)
    .sort(([, a], [, b]) => b - a)
    .slice(0, MAX_PAIRS)
    .map(([key, count]) => {
      const [itemA, itemB] = key.split(':')
      return { itemA, itemB, count }
    })

  return { pairs, totalOrdersAnalyzed: multiItemOrders.length }
}

/** Vigencia de los pares calculados (se recalculan como mucho 1 vez por día y sede). */
export const MENU_INSIGHTS_STALE_MS = 24 * 60 * 60 * 1000

/**
 * Pares de la sede desde la caché (MenuInsights); si no hay o venció, los
 * calcula y los guarda. Lo usan GET /menu/insights (sugerencias al agregar un
 * plato) y GET /menu/[locationId]/checkout-combos (03/12/2026).
 */
export async function getMenuInsightsPairs(
  tenantId: mongoose.Types.ObjectId,
  locationId: mongoose.Types.ObjectId
): Promise<{ pairs: ICoOccurrencePair[]; totalOrdersAnalyzed: number; computedAt: Date }> {
  const MenuInsights = (await import('@/models/MenuInsights')).default
  const cached = await MenuInsights.findOne({ tenantId, locationId }).lean<{ pairs: ICoOccurrencePair[]; totalOrdersAnalyzed: number; computedAt: Date }>()
  if (cached && Date.now() - new Date(cached.computedAt).getTime() < MENU_INSIGHTS_STALE_MS) {
    return { pairs: cached.pairs, totalOrdersAnalyzed: cached.totalOrdersAnalyzed, computedAt: cached.computedAt }
  }
  const { pairs, totalOrdersAnalyzed } = await computeMenuInsights(tenantId, locationId)
  const computedAt = new Date()
  await MenuInsights.findOneAndUpdate({ tenantId, locationId }, { pairs, totalOrdersAnalyzed, computedAt }, { upsert: true })
  return { pairs, totalOrdersAnalyzed, computedAt }
}
