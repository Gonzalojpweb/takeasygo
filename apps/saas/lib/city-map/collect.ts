// ============================================================================
// city-map/collect.ts — Lee de la base lo que necesita el mapa de demanda
// ============================================================================
// SOLO LECTURA. La usan el script scripts/city-map/city-demand-report.ts y la
// foto del superadmin (lib/city-map/snapshots.ts). Proyecta solo los campos
// necesarios: hash del teléfono, coordenadas de entrega, sede, total y fecha.
// El teléfono se lee únicamente para armar un hash cuando falta phoneHash, y
// no sale de esta función.
// ============================================================================
import { createHash } from 'crypto'
import type mongoose from 'mongoose'
import { isValidPoint, type DeliveryOrderInput, type LocationInfo, type TenantInfo } from './core'

type Db = mongoose.mongo.Db

/** Estados que no son una venta real (no entran). */
export const EXCLUDED_ORDER_STATUSES = ['cancelled', 'awaiting_payment', 'open', 'requires_manual_attention']

/** Clave anónima del cliente: el hash guardado o, si falta, uno del teléfono (solo en memoria). */
export function customerKeyOf(customer: { phoneHash?: string | null; phone?: string | null } | null | undefined): string {
  if (customer?.phoneHash) return `h:${customer.phoneHash}`
  const raw = customer?.phone ?? ''
  if (raw.includes(':')) return '' // teléfono cifrado sin hash: no se puede agrupar de forma estable
  const digits = raw.replace(/\D/g, '').slice(-10)
  if (digits.length < 8) return ''
  return `p:${createHash('sha256').update(digits).digest('hex')}`
}

export interface CityDemandInputs {
  orders: DeliveryOrderInput[]
  tenants: TenantInfo[]
  locations: LocationInfo[]
  skippedOrders: number
}

export async function collectCityDemandInputs(db: Db, range: { from: Date; to: Date }): Promise<CityDemandInputs> {
  const tenantDocs = await db.collection('tenants')
    .find({ status: { $ne: 'deleted' } }, { projection: { name: 1 } })
    .toArray()
  const tenants: TenantInfo[] = tenantDocs.map((t) => ({ id: String(t._id), name: String(t.name ?? t._id) }))
  const tenantIds = tenantDocs.map((t) => t._id)

  const locationDocs = await db.collection('locations')
    .find({ tenantId: { $in: tenantIds } }, { projection: { tenantId: 1, name: 1, geo: 1 } })
    .toArray()
  const locations: LocationInfo[] = locationDocs.map((l) => {
    const c = l.geo?.coordinates
    const point = Array.isArray(c) && c.length === 2 ? { lat: Number(c[1]), lng: Number(c[0]) } : null
    return { id: String(l._id), tenantId: String(l.tenantId), name: String(l.name ?? l._id), point: point && isValidPoint(point) ? point : null }
  })

  // Multi-tenant: tenantId primero en el filtro.
  const cursor = db.collection('orders').find(
    {
      tenantId: { $in: tenantIds },
      createdAt: { $gte: range.from, $lte: range.to },
      status: { $nin: EXCLUDED_ORDER_STATUSES },
      'deliveryAddress.coordinates.lat': { $type: 'number' },
    },
    {
      projection: {
        tenantId: 1, locationId: 1, total: 1, createdAt: 1,
        'customer.phoneHash': 1, 'customer.phone': 1,
        'deliveryAddress.coordinates': 1,
      },
    },
  )

  const orders: DeliveryOrderInput[] = []
  let skippedOrders = 0
  for await (const o of cursor) {
    const customerKey = customerKeyOf(o.customer)
    const point = { lat: Number(o.deliveryAddress?.coordinates?.lat), lng: Number(o.deliveryAddress?.coordinates?.lng) }
    if (!customerKey || !isValidPoint(point)) { skippedOrders++; continue }
    orders.push({
      tenantId: String(o.tenantId),
      locationId: String(o.locationId),
      customerKey,
      point,
      totalCents: Number(o.total) || 0,
      createdAt: o.createdAt,
    })
  }
  return { orders, tenants, locations, skippedOrders }
}
