// ============================================================================
// city-map/core.ts — Mapa de demanda de la ciudad (lógica pura, sin Mongo)
// ============================================================================
// Objetivo (06/12/2026): saber en qué barrios de CABA y partidos del conurbano
// cercano se concentran los clientes de la red, cuántos repiten, cuántos piden
// a más de un comercio y a qué distancia viven de cada comercio. Sirve para el
// estudio de mercado del consumo cruzado y para decidir por dónde crecer.
//
// Fuente: pedidos con envío (deliveryAddress.coordinates). Retiro y salón no
// tienen dirección, así que «zona del cliente» = donde recibe sus pedidos.
//
// Privacidad (Security by Design):
//   · El cliente se identifica por un hash del teléfono que nunca sale de acá.
//   · No se devuelve ninguna dirección ni coordenada de un cliente: solo
//     totales por zona, por celda de grilla y por comercio.
//   · Todo conteo de clientes menor a MIN_CUSTOMERS se devuelve como null
//     («menos de 5»), y las celdas de la grilla por debajo del umbral no salen.
//
// La usa el script scripts/city-map/city-demand-report.ts (etapa 1) y la usará
// la vista «Mapa de la ciudad» del superadmin (etapa 2).
// ============================================================================

import zonesData from './zones.json'

export const MIN_CUSTOMERS = 5
export const GRID_METERS = 500
export const DISTANCE_BUCKETS = [
  { id: '0-1', label: 'Hasta 1 km', maxKm: 1 },
  { id: '1-2', label: '1 a 2 km', maxKm: 2 },
  { id: '2-3', label: '2 a 3 km', maxKm: 3 },
  { id: '3-5', label: '3 a 5 km', maxKm: 5 },
  { id: '5-8', label: '5 a 8 km', maxKm: 8 },
  { id: '8+', label: 'Más de 8 km', maxKm: Infinity },
] as const
export type DistanceBucketId = (typeof DISTANCE_BUCKETS)[number]['id']

export const OUTSIDE_ZONE_ID = 'fuera'
export const OUTSIDE_ZONE_NAME = 'Fuera del área (más allá del conurbano cercano)'

export interface LatLng { lat: number; lng: number }

export interface Zone {
  id: string
  name: string
  kind: 'barrio' | 'partido'
  comuna: number | null
  bbox: [number, number, number, number]
  /** Polígonos: [anillo exterior, ...huecos]; cada punto es [lng, lat]. */
  polygons: number[][][][]
}

export const ZONES: readonly Zone[] = (zonesData as unknown as { zones: Zone[] }).zones
export const ZONE_SOURCES: readonly string[] = (zonesData as unknown as { sources: string[] }).sources

// ── Geometría ───────────────────────────────────────────────────────────────

export function haversineKm(a: LatLng, b: LatLng): number {
  const R = 6371
  const toRad = (d: number) => (d * Math.PI) / 180
  const dLat = toRad(b.lat - a.lat)
  const dLng = toRad(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

function inRing(x: number, y: number, ring: number[][]): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

function inZone(p: LatLng, zone: Zone): boolean {
  const [minX, minY, maxX, maxY] = zone.bbox
  if (p.lng < minX || p.lng > maxX || p.lat < minY || p.lat > maxY) return false
  for (const poly of zone.polygons) {
    if (!inRing(p.lng, p.lat, poly[0])) continue
    let inHole = false
    for (let h = 1; h < poly.length; h++) if (inRing(p.lng, p.lat, poly[h])) { inHole = true; break }
    if (!inHole) return true
  }
  return false
}

/** Barrio de CABA o partido del conurbano cercano; null = fuera del área. */
export function locateZone(p: LatLng, zones: readonly Zone[] = ZONES): Zone | null {
  if (!isValidPoint(p)) return null
  for (const z of zones) if (inZone(p, z)) return z
  return null
}

export function isValidPoint(p: Partial<LatLng> | null | undefined): p is LatLng {
  return !!p && typeof p.lat === 'number' && typeof p.lng === 'number' &&
    Number.isFinite(p.lat) && Number.isFinite(p.lng) &&
    Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180 && !(p.lat === 0 && p.lng === 0)
}

/** Celda de una grilla de ~GRID_METERS m (clave estable + centro de la celda). */
export function gridCell(p: LatLng, meters = GRID_METERS): { key: string; center: LatLng } {
  const dLat = meters / 111_320
  // Se usa la latitud de Buenos Aires fija para que la grilla no se deforme celda a celda.
  const dLng = meters / (111_320 * Math.cos((-34.6 * Math.PI) / 180))
  const i = Math.floor(p.lat / dLat)
  const j = Math.floor(p.lng / dLng)
  return { key: `${i}:${j}`, center: { lat: (i + 0.5) * dLat, lng: (j + 0.5) * dLng } }
}

export function distanceBucket(km: number): DistanceBucketId {
  for (const b of DISTANCE_BUCKETS) if (km <= b.maxKm) return b.id
  return '8+'
}

// ── Agregación ──────────────────────────────────────────────────────────────

/** Un pedido con envío, ya leído de la base. `customerKey` es un hash: nunca el teléfono. */
export interface DeliveryOrderInput {
  tenantId: string
  locationId: string
  customerKey: string
  point: LatLng
  totalCents: number
  createdAt: Date
}

export interface TenantInfo { id: string; name: string }
export interface LocationInfo { id: string; tenantId: string; name: string; point: LatLng | null }

export interface DistanceStats {
  /** Clientes con distancia calculable (la sede tiene ubicación). */
  customers: number
  avgKm: number | null
  p50Km: number | null
  p75Km: number | null
  p90Km: number | null
  buckets: Record<DistanceBucketId, number | null>
}

export interface ZoneRow {
  zoneId: string
  name: string
  kind: 'barrio' | 'partido' | 'fuera'
  comuna: number | null
  /** Clientes cuya zona habitual es ésta (null = menos de MIN_CUSTOMERS). */
  customers: number | null
  /** Con 2 o más pedidos en el período. */
  recurring: number | null
  /** Pidieron a 2 o más comercios de la red. */
  crossCustomers: number | null
  orders: number
  revenueCents: number
  /** Distancia promedio a los comercios que les venden. */
  avgDistanceKm: number | null
  /** Clientes por comercio en la zona (solo los que llegan al mínimo). */
  byTenant: { tenantId: string; customers: number }[]
  /** Sedes de la red ubicadas en la zona. */
  networkLocations: number
}

/** Cobertura de la red: sedes y comercios por zona (datos de comercios, no de clientes). */
export interface CoverageRow {
  zoneId: string
  name: string
  kind: 'barrio' | 'partido'
  locations: number
  tenants: number
}

/**
 * Hueco de la red: zona con muchos clientes y pocas sedes. `customersPerLocation`
 * = clientes ÷ (sedes + 1), para ordenar por oportunidad.
 */
export interface GapRow {
  zoneId: string
  name: string
  kind: 'barrio' | 'partido'
  customers: number
  networkLocations: number
  customersPerLocation: number
}

export interface TenantRow {
  tenantId: string
  name: string
  customers: number | null
  recurring: number | null
  orders: number
  revenueCents: number
  distance: DistanceStats
  /** Barrios/partidos donde más clientes tiene (solo los que llegan al mínimo). */
  topZones: { zoneId: string; name: string; customers: number }[]
  /** Por sede: distancia de sus clientes a esa sede. */
  locations: { locationId: string; name: string; customers: number | null; distance: DistanceStats }[]
}

export interface PairRow {
  tenantA: string
  tenantB: string
  nameA: string
  nameB: string
  /** Clientes que pidieron a los dos (null = menos de MIN_CUSTOMERS). */
  sharedCustomers: number | null
}

export interface CellRow {
  key: string
  center: LatLng
  zoneId: string
  customers: number
  recurring: number
}

export interface CityDemandReport {
  from: Date
  to: Date
  minCustomers: number
  gridMeters: number
  totals: {
    orders: number
    customers: number
    recurring: number
    crossCustomers: number
    revenueCents: number
    tenants: number
    /** Pedidos sin cliente identificable o sin coordenadas válidas (no entran). */
    skippedOrders: number
  }
  zones: ZoneRow[]
  tenants: TenantRow[]
  pairs: PairRow[]
  cells: CellRow[]
  coverage: CoverageRow[]
  gaps: GapRow[]
  sources: readonly string[]
}

const suppress = (n: number, min: number): number | null => (n >= min ? n : null)

function median(sorted: number[], q: number): number | null {
  if (sorted.length === 0) return null
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))
  return Math.round(sorted[idx] * 100) / 100
}

function distanceStats(kms: number[], min: number): DistanceStats {
  const sorted = [...kms].sort((a, b) => a - b)
  const counts = Object.fromEntries(DISTANCE_BUCKETS.map((b) => [b.id, 0])) as Record<DistanceBucketId, number>
  for (const km of sorted) counts[distanceBucket(km)]++
  const enough = sorted.length >= min
  return {
    customers: sorted.length,
    avgKm: enough ? Math.round((sorted.reduce((s, k) => s + k, 0) / sorted.length) * 100) / 100 : null,
    p50Km: enough ? median(sorted, 0.5) : null,
    p75Km: enough ? median(sorted, 0.75) : null,
    p90Km: enough ? median(sorted, 0.9) : null,
    buckets: Object.fromEntries(DISTANCE_BUCKETS.map((b) => [b.id, suppress(counts[b.id], min)])) as Record<DistanceBucketId, number | null>,
  }
}

/** El valor que más se repite (empate: el primero que apareció). */
function mode<T>(values: T[], keyOf: (v: T) => string): T {
  const counts = new Map<string, { v: T; n: number }>()
  for (const v of values) {
    const k = keyOf(v)
    const c = counts.get(k)
    if (c) c.n++
    else counts.set(k, { v, n: 1 })
  }
  let best: { v: T; n: number } | null = null
  for (const c of counts.values()) if (!best || c.n > best.n) best = c
  return best!.v
}

/**
 * Arma el informe. Cada cliente tiene UNA zona habitual (la celda de la grilla
 * donde más pedidos recibió) y cuenta una sola vez en la red. La distancia a
 * cada comercio se mide desde esa ubicación habitual hasta la sede que más le
 * vendió.
 */
export function buildCityDemandReport(input: {
  orders: DeliveryOrderInput[]
  tenants: TenantInfo[]
  locations: LocationInfo[]
  from: Date
  to: Date
  skippedOrders?: number
  minCustomers?: number
  zones?: readonly Zone[]
}): CityDemandReport {
  const min = input.minCustomers ?? MIN_CUSTOMERS
  const zones = input.zones ?? ZONES
  const tenantName = new Map(input.tenants.map((t) => [t.id, t.name]))
  const locationById = new Map(input.locations.map((l) => [l.id, l]))
  let skipped = input.skippedOrders ?? 0

  // 1) Pedidos por cliente.
  const byCustomer = new Map<string, DeliveryOrderInput[]>()
  for (const o of input.orders) {
    if (!o.customerKey || !isValidPoint(o.point)) { skipped++; continue }
    const list = byCustomer.get(o.customerKey)
    if (list) list.push(o)
    else byCustomer.set(o.customerKey, [o])
  }

  // 2) Perfil de cada cliente: ubicación habitual, zona, comercios.
  interface CustomerProfile {
    home: LatLng
    cellKey: string
    zone: Zone | null
    orders: number
    revenueCents: number
    tenants: Map<string, { orders: number; revenueCents: number; locationId: string; distanceKm: number | null }>
  }
  const zoneCache = new Map<string, Zone | null>()
  const customers: CustomerProfile[] = []
  for (const orders of byCustomer.values()) {
    const cells = orders.map((o) => ({ o, cell: gridCell(o.point) }))
    const habitual = mode(cells, (c) => c.cell.key)
    // Se usa la dirección real de un pedido de la celda habitual (no el centro de la celda)
    // para ubicar el barrio con precisión cerca de los límites.
    const home = habitual.o.point
    let zone = zoneCache.get(habitual.cell.key + '|' + home.lat + ',' + home.lng)
    if (zone === undefined) {
      zone = locateZone(home, zones)
      zoneCache.set(habitual.cell.key + '|' + home.lat + ',' + home.lng, zone)
    }
    const perTenant = new Map<string, DeliveryOrderInput[]>()
    for (const o of orders) {
      const list = perTenant.get(o.tenantId)
      if (list) list.push(o)
      else perTenant.set(o.tenantId, [o])
    }
    const tenants = new Map<string, { orders: number; revenueCents: number; locationId: string; distanceKm: number | null }>()
    for (const [tenantId, list] of perTenant) {
      const locationId = mode(list, (o) => o.locationId).locationId
      const loc = locationById.get(locationId)
      const distanceKm = loc?.point && isValidPoint(loc.point) ? haversineKm(home, loc.point) : null
      tenants.set(tenantId, {
        orders: list.length,
        revenueCents: list.reduce((s, o) => s + (o.totalCents || 0), 0),
        locationId,
        distanceKm,
      })
    }
    customers.push({
      home,
      cellKey: habitual.cell.key,
      zone,
      orders: orders.length,
      revenueCents: orders.reduce((s, o) => s + (o.totalCents || 0), 0),
      tenants,
    })
  }

  // 3) Cobertura: en qué zona está cada sede de la red.
  const coverageAcc = new Map<string, { zone: Zone; locations: number; tenants: Set<string> }>()
  for (const l of input.locations) {
    if (!l.point || !isValidPoint(l.point)) continue
    const z = locateZone(l.point, zones)
    if (!z) continue
    const acc = coverageAcc.get(z.id) ?? { zone: z, locations: 0, tenants: new Set<string>() }
    acc.locations++
    acc.tenants.add(l.tenantId)
    coverageAcc.set(z.id, acc)
  }
  const coverage: CoverageRow[] = [...coverageAcc.values()]
    .map((a) => ({ zoneId: a.zone.id, name: a.zone.name, kind: a.zone.kind, locations: a.locations, tenants: a.tenants.size }))
    .sort((a, b) => b.locations - a.locations || a.name.localeCompare(b.name, 'es'))

  // 4) Zonas de los clientes.
  interface ZoneAcc { zone: Zone | null; customers: number; recurring: number; cross: number; orders: number; revenue: number; dist: number[]; byTenant: Map<string, number> }
  const zoneAcc = new Map<string, ZoneAcc>()
  for (const c of customers) {
    const id = c.zone?.id ?? OUTSIDE_ZONE_ID
    let acc = zoneAcc.get(id)
    if (!acc) { acc = { zone: c.zone, customers: 0, recurring: 0, cross: 0, orders: 0, revenue: 0, dist: [], byTenant: new Map() }; zoneAcc.set(id, acc) }
    acc.customers++
    if (c.orders >= 2) acc.recurring++
    if (c.tenants.size >= 2) acc.cross++
    acc.orders += c.orders
    acc.revenue += c.revenueCents
    for (const [tid, t] of c.tenants) {
      acc.byTenant.set(tid, (acc.byTenant.get(tid) ?? 0) + 1)
      if (t.distanceKm !== null) acc.dist.push(t.distanceKm)
    }
  }
  const zoneRows: ZoneRow[] = [...zoneAcc.entries()].map(([id, a]) => ({
    zoneId: id,
    name: a.zone?.name ?? OUTSIDE_ZONE_NAME,
    kind: (a.zone?.kind ?? 'fuera') as ZoneRow['kind'],
    comuna: a.zone?.comuna ?? null,
    customers: suppress(a.customers, min),
    recurring: a.customers >= min ? suppress(a.recurring, min) : null,
    crossCustomers: a.customers >= min ? suppress(a.cross, min) : null,
    orders: a.orders,
    revenueCents: a.revenue,
    avgDistanceKm: a.dist.length >= min ? Math.round((a.dist.reduce((s, k) => s + k, 0) / a.dist.length) * 100) / 100 : null,
    byTenant: [...a.byTenant.entries()]
      .filter(([, n]) => n >= min)
      .sort((x, y) => y[1] - x[1])
      .map(([tenantId, n]) => ({ tenantId, customers: n })),
    networkLocations: coverageAcc.get(id)?.locations ?? 0,
  })).sort((x, y) => (y.customers ?? 0) - (x.customers ?? 0) || y.orders - x.orders)

  const gaps: GapRow[] = zoneRows
    .filter((z): z is ZoneRow & { kind: 'barrio' | 'partido'; customers: number } => z.kind !== 'fuera' && z.customers !== null)
    .map((z) => ({
      zoneId: z.zoneId,
      name: z.name,
      kind: z.kind,
      customers: z.customers,
      networkLocations: z.networkLocations,
      customersPerLocation: Math.round((z.customers / (z.networkLocations + 1)) * 10) / 10,
    }))
    .sort((a, b) => b.customersPerLocation - a.customersPerLocation)

  // 5) Comercios (y sus sedes).
  const tenantIds = new Set<string>()
  for (const c of customers) for (const tid of c.tenants.keys()) tenantIds.add(tid)
  const tenantRows: TenantRow[] = [...tenantIds].map((tid) => {
    let n = 0, rec = 0, orders = 0, revenue = 0
    const dist: number[] = []
    const zoneCount = new Map<string, { name: string; n: number }>()
    const perLoc = new Map<string, { n: number; dist: number[] }>()
    for (const c of customers) {
      const t = c.tenants.get(tid)
      if (!t) continue
      n++
      if (t.orders >= 2) rec++
      orders += t.orders
      revenue += t.revenueCents
      if (t.distanceKm !== null) dist.push(t.distanceKm)
      const zid = c.zone?.id ?? OUTSIDE_ZONE_ID
      const zc = zoneCount.get(zid)
      if (zc) zc.n++
      else zoneCount.set(zid, { name: c.zone?.name ?? OUTSIDE_ZONE_NAME, n: 1 })
      const pl = perLoc.get(t.locationId) ?? { n: 0, dist: [] }
      pl.n++
      if (t.distanceKm !== null) pl.dist.push(t.distanceKm)
      perLoc.set(t.locationId, pl)
    }
    return {
      tenantId: tid,
      name: tenantName.get(tid) ?? tid,
      customers: suppress(n, min),
      recurring: n >= min ? suppress(rec, min) : null,
      orders,
      revenueCents: revenue,
      distance: distanceStats(dist, min),
      topZones: [...zoneCount.entries()]
        .filter(([, z]) => z.n >= min)
        .sort((a, b) => b[1].n - a[1].n)
        .slice(0, 10)
        .map(([zoneId, z]) => ({ zoneId, name: z.name, customers: z.n })),
      locations: [...perLoc.entries()].map(([locationId, l]) => ({
        locationId,
        name: locationById.get(locationId)?.name ?? locationId,
        customers: suppress(l.n, min),
        distance: distanceStats(l.dist, min),
      })).sort((a, b) => (b.customers ?? 0) - (a.customers ?? 0)),
    }
  }).sort((a, b) => (b.customers ?? 0) - (a.customers ?? 0) || b.orders - a.orders)

  // 6) Cruces entre comercios (clientes compartidos).
  const pairCount = new Map<string, number>()
  for (const c of customers) {
    if (c.tenants.size < 2) continue
    const ids = [...c.tenants.keys()].sort()
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      const k = `${ids[i]}|${ids[j]}`
      pairCount.set(k, (pairCount.get(k) ?? 0) + 1)
    }
  }
  const pairs: PairRow[] = [...pairCount.entries()].map(([k, n]) => {
    const [a, b] = k.split('|')
    return { tenantA: a, tenantB: b, nameA: tenantName.get(a) ?? a, nameB: tenantName.get(b) ?? b, sharedCustomers: suppress(n, min) }
  }).sort((x, y) => (y.sharedCustomers ?? 0) - (x.sharedCustomers ?? 0))

  // 7) Grilla (solo celdas que llegan al mínimo).
  const cellAcc = new Map<string, { zoneId: string; n: number; rec: number }>()
  for (const c of customers) {
    const acc = cellAcc.get(c.cellKey) ?? { zoneId: c.zone?.id ?? OUTSIDE_ZONE_ID, n: 0, rec: 0 }
    acc.n++
    if (c.orders >= 2) acc.rec++
    cellAcc.set(c.cellKey, acc)
  }
  const cells: CellRow[] = [...cellAcc.entries()]
    .filter(([, a]) => a.n >= min)
    .map(([key, a]) => {
      const [i, j] = key.split(':').map(Number)
      const dLat = GRID_METERS / 111_320
      const dLng = GRID_METERS / (111_320 * Math.cos((-34.6 * Math.PI) / 180))
      return { key, center: { lat: (i + 0.5) * dLat, lng: (j + 0.5) * dLng }, zoneId: a.zoneId, customers: a.n, recurring: a.rec }
    })
    .sort((a, b) => b.customers - a.customers)

  return {
    from: input.from,
    to: input.to,
    minCustomers: min,
    gridMeters: GRID_METERS,
    totals: {
      orders: customers.reduce((s, c) => s + c.orders, 0),
      customers: customers.length,
      recurring: customers.filter((c) => c.orders >= 2).length,
      crossCustomers: customers.filter((c) => c.tenants.size >= 2).length,
      revenueCents: customers.reduce((s, c) => s + c.revenueCents, 0),
      tenants: tenantIds.size,
      skippedOrders: skipped,
    },
    zones: zoneRows,
    tenants: tenantRows,
    pairs,
    cells,
    coverage,
    gaps,
    sources: ZONE_SOURCES,
  }
}
