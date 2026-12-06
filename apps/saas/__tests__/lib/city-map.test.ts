import { describe, it, expect } from 'vitest'
import { buildCityDemandReport, distanceBucket, haversineKm, locateZone, MIN_CUSTOMERS, type DeliveryOrderInput } from '@/lib/city-map/core'

// Datos ficticios: ningún comercio ni cliente real.

describe('locateZone', () => {
  it('ubica puntos de CABA en su barrio', () => {
    expect(locateZone({ lat: -34.6037, lng: -58.3816 })?.name).toBe('San Nicolás') // Obelisco
    expect(locateZone({ lat: -34.5885, lng: -58.4305 })?.name).toBe('Palermo')
  })

  it('ubica el conurbano cercano en su partido', () => {
    const z = locateZone({ lat: -34.526, lng: -58.475 })
    expect(z?.kind).toBe('partido')
    expect(z?.name).toBe('Vicente López')
  })

  it('lejos del área (Mar del Plata) o coordenadas inválidas → null', () => {
    expect(locateZone({ lat: -38.0, lng: -57.55 })).toBeNull()
    expect(locateZone({ lat: 0, lng: 0 })).toBeNull()
    expect(locateZone({ lat: Number.NaN, lng: -58.4 })).toBeNull()
  })
})

describe('distancias', () => {
  it('haversine: Obelisco–Plaza de Mayo ≈ 1 km', () => {
    const km = haversineKm({ lat: -34.6037, lng: -58.3816 }, { lat: -34.6083, lng: -58.3712 })
    expect(km).toBeGreaterThan(0.9)
    expect(km).toBeLessThan(1.2)
  })

  it('rangos', () => {
    expect(distanceBucket(0.4)).toBe('0-1')
    expect(distanceBucket(2.5)).toBe('2-3')
    expect(distanceBucket(12)).toBe('8+')
  })
})

describe('buildCityDemandReport', () => {
  const PALERMO = { lat: -34.5885, lng: -58.4305 }
  const CENTRO = { lat: -34.6037, lng: -58.3816 }
  const from = new Date('2026-06-01')
  const to = new Date('2026-12-01')
  const tenants = [{ id: 'tA', name: 'Comercio A' }, { id: 'tB', name: 'Comercio B' }]
  const locations = [
    { id: 'lA', tenantId: 'tA', name: 'Sede A', point: CENTRO },
    { id: 'lB', tenantId: 'tB', name: 'Sede B', point: { lat: -34.59, lng: -58.43 } },
  ]
  const order = (customerKey: string, tenantId: string, point = PALERMO, totalCents = 1000_00): DeliveryOrderInput => ({
    tenantId, locationId: tenantId === 'tA' ? 'lA' : 'lB', customerKey, point, totalCents, createdAt: new Date('2026-10-01'),
  })

  it('cuenta clientes únicos, recurrentes y cruzados por barrio', () => {
    const orders: DeliveryOrderInput[] = []
    for (let i = 0; i < 6; i++) {
      orders.push(order(`c${i}`, 'tA'), order(`c${i}`, 'tA')) // recurrentes de A
      orders.push(order(`c${i}`, 'tB'))                        // y también piden a B
    }
    const r = buildCityDemandReport({ orders, tenants, locations, from, to })
    const palermo = r.zones.find((z) => z.name === 'Palermo')!
    expect(palermo.customers).toBe(6)
    expect(palermo.recurring).toBe(6)
    expect(palermo.crossCustomers).toBe(6)
    expect(palermo.orders).toBe(18)
    expect(r.totals.customers).toBe(6)
    expect(r.pairs[0]).toMatchObject({ tenantA: 'tA', tenantB: 'tB', sharedCustomers: 6 })
  })

  it('distancia de cada cliente a la sede que le vende', () => {
    const orders = Array.from({ length: 5 }, (_, i) => order(`c${i}`, 'tA'))
    const r = buildCityDemandReport({ orders, tenants, locations, from, to })
    const a = r.tenants.find((t) => t.tenantId === 'tA')!
    // Palermo → Centro ≈ 4,8 km
    expect(a.distance.p50Km).toBeGreaterThan(4)
    expect(a.distance.p50Km).toBeLessThan(6)
    expect(a.distance.buckets['3-5']).toBe(5)
    expect(a.locations[0]).toMatchObject({ locationId: 'lA', customers: 5 })
  })

  it(`menos de ${MIN_CUSTOMERS} clientes no se muestra (privacidad)`, () => {
    const orders = [order('c1', 'tA'), order('c2', 'tA')]
    const r = buildCityDemandReport({ orders, tenants, locations, from, to })
    const palermo = r.zones.find((z) => z.name === 'Palermo')!
    expect(palermo.customers).toBeNull()
    expect(palermo.byTenant).toEqual([])
    expect(r.cells).toEqual([])
    expect(r.tenants[0].distance.p50Km).toBeNull()
  })

  it('el informe no trae coordenadas ni claves de clientes', () => {
    const orders = Array.from({ length: 6 }, (_, i) => order(`secreto-${i}`, 'tA', { lat: -34.58851 + i * 1e-5, lng: -58.43051 }))
    const json = JSON.stringify(buildCityDemandReport({ orders, tenants, locations, from, to }))
    expect(json).not.toContain('secreto-')
    expect(json).not.toContain('-34.58851')
  })

  it('el cliente cuenta una vez, en la zona donde más pedidos recibe', () => {
    const orders = [
      order('c1', 'tA', PALERMO), order('c1', 'tA', PALERMO), order('c1', 'tA', CENTRO),
    ]
    const r = buildCityDemandReport({ orders, tenants, locations, from, to, minCustomers: 1 })
    expect(r.zones.find((z) => z.name === 'Palermo')?.customers).toBe(1)
    expect(r.zones.find((z) => z.name === 'San Nicolás')).toBeUndefined()
  })

  it('cobertura y huecos: barrio con clientes y sin sedes de la red', () => {
    const orders = Array.from({ length: 6 }, (_, i) => order(`c${i}`, 'tA'))
    const r = buildCityDemandReport({ orders, tenants, locations, from, to })
    // Sede A en San Nicolás, sede B en Palermo.
    expect(r.coverage.map((c) => c.name).sort()).toEqual(['Palermo', 'San Nicolás'])
    const palermo = r.zones.find((z) => z.name === 'Palermo')!
    expect(palermo.networkLocations).toBe(1)
    expect(r.gaps[0]).toMatchObject({ name: 'Palermo', customers: 6, networkLocations: 1, customersPerLocation: 3 })
  })

  it('pedidos sin cliente o sin coordenadas se cuentan como descartados', () => {
    const r = buildCityDemandReport({ orders: [order('', 'tA'), order('c1', 'tA', { lat: 0, lng: 0 })], tenants, locations, from, to })
    expect(r.totals.skippedOrders).toBe(2)
    expect(r.totals.customers).toBe(0)
  })
})
