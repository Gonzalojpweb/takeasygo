import { describe, it, expect } from 'vitest'
import { attachStock, buildProfitRows, profitStatus, summarize, type DishInput } from '@/lib/inventory/profitability'
import { initialResaleSelection, looksLikeResale, resaleCandidates } from '@/lib/inventory/ui/resale'
import { resaleSkuOf } from '@/lib/inventory/resale-sku'

const dish = (over: Partial<DishInput>): DishInput => ({
  menuItemId: 'm1',
  name: 'Ítem',
  categoryName: 'Cat',
  priceCents: 1000,
  soldLast30d: 10,
  base: null,
  variantStates: [],
  ...over,
})

describe('umbrales por tipo de ítem', () => {
  it('reventa: 70 % de costo es sano; en cocina es costo alto', () => {
    expect(profitStatus(1000, 700, 0, 'resale')).toBe('healthy')
    expect(profitStatus(1000, 700, 0, 'dish')).toBe('high')
    expect(profitStatus(1000, 850, 0, 'resale')).toBe('watch')
    expect(profitStatus(1000, 950, 0, 'resale')).toBe('high')
    expect(profitStatus(1000, 1000, 0, 'resale')).toBe('loss')
  })
  it('un servicio sin costo no es «sin receta»', () => {
    expect(profitStatus(1000, null, 0, 'service')).toBe('service')
  })
})

describe('filas y resumen mezclando platos y reventa', () => {
  const rows = buildProfitRows([
    dish({ menuItemId: 'p', name: 'Plato', kind: 'dish', priceCents: 1000, soldLast30d: 10, base: { costCents: 300, missingCost: 0 } }),
    dish({ menuItemId: 'g', name: 'Gaseosa', kind: 'resale', priceCents: 1000, soldLast30d: 20, base: { costCents: 600, missingCost: 0, stockSkuId: 'sku-g' } }),
    dish({ menuItemId: 'x', name: 'Sin vincular', kind: 'resale', priceCents: 500, soldLast30d: 4, base: null }),
  ])

  it('cada fila lleva su tipo, su venta y el insumo de stock', () => {
    expect(rows.map((r) => [r.name, r.kind, r.status, r.revenueLast30dCents, r.stockSkuId])).toEqual([
      ['Plato', 'dish', 'healthy', 10_000, null],
      ['Gaseosa', 'resale', 'healthy', 20_000, 'sku-g'],
      ['Sin vincular', 'resale', 'no_recipe', 2_000, null],
    ])
  })

  it('el resumen separa food cost de costo de reventa y cuenta la venta sin costo', () => {
    const s = summarize(rows)
    expect(s.dishFoodCostPct).toBe(30)
    expect(s.resaleCostPct).toBe(60)
    // (3.000 + 12.000) / 30.000 = 50 % de costo → margen 50 %
    expect(s.weightedMarginPct).toBe(50)
    expect(s.revenueLast30dCents).toBe(32_000)
    expect(s.costedRevenueSharePct).toBe(93.8)
    expect(s.byKind).toEqual({ dish: 1, resale: 2, service: 0 })
  })

  it('stock: unidades, días de cobertura y productos por quedarse sin stock', () => {
    const withStock = attachStock(rows, new Map([['sku-g', { units: 4, coverageDays: 2, anchored: true }]]))
    const g = withStock.find((r) => r.name === 'Gaseosa')!
    expect(g).toMatchObject({ stockUnits: 4, coverageDays: 2, stockNeverCounted: false })
    expect(summarize(withStock).lowStock).toBe(1)
    // Un insumo sin estado (nunca se movió) es «sin contar», no «sin stock».
    const unknown = attachStock(rows, new Map())
    expect(unknown.find((r) => r.name === 'Gaseosa')).toMatchObject({ stockUnits: 0, stockNeverCounted: true })
    expect(summarize(unknown).lowStock).toBe(0)
  })
})

describe('receta de reventa', () => {
  const costs = new Map([
    ['m', { kind: 'merchandise' }],
    ['r', { kind: 'raw' }],
  ])
  it('solo «1 unidad de un insumo de mercadería» es reventa', () => {
    expect(resaleSkuOf([{ skuId: 'm', quantity: 1, unit: 'unit' }], costs)).toBe('m')
    expect(resaleSkuOf([{ skuId: 'm', quantity: 2, unit: 'unit' }], costs)).toBeNull()
    expect(resaleSkuOf([{ skuId: 'r', quantity: 1, unit: 'unit' }], costs)).toBeNull()
    expect(resaleSkuOf([{ skuId: 'm', quantity: 1, unit: 'unit' }, { skuId: 'r', quantity: 1, unit: 'unit' }], costs)).toBeNull()
  })
})

describe('panel de reventa: qué se propone tildado', () => {
  const items = [
    { menuItemId: 'a', name: 'Coca Cola', categoryName: 'BEBIDAS', source: 'menu' as const, coverage: 'no_recipe', variantStates: [] },
    { menuItemId: 'b', name: 'Milanesa', categoryName: 'PLATOS', source: 'menu' as const, coverage: 'no_recipe', variantStates: [] },
    { menuItemId: 'c', name: 'Funda', categoryName: 'Accesorios', source: 'catalog' as const, coverage: 'no_recipe', variantStates: [] },
    { menuItemId: 'd', name: 'Hamburguesa', categoryName: 'PLATOS', source: 'menu' as const, coverage: 'controlled', variantStates: [] },
  ]
  it('candidatos: solo ítems de la carta sin receta', () => {
    expect(resaleCandidates(items).map((i) => i.menuItemId)).toEqual(['a', 'b'])
  })
  it('gastronomía propone bebidas y golosinas; reventa propone todo', () => {
    expect([...initialResaleSelection(items, true, null)]).toEqual(['a'])
    expect([...initialResaleSelection(items, false, null)]).toEqual(['a', 'b'])
    expect([...initialResaleSelection(items, true, ['b', 'd'])]).toEqual(['b'])
  })
  it('reconoce categorías típicas', () => {
    expect(looksLikeResale({ name: 'Marlboro box', categoryName: 'CIGARRILLOS' })).toBe(true)
    expect(looksLikeResale({ name: 'Alfajor', categoryName: 'GOLOSINAS' })).toBe(true)
    expect(looksLikeResale({ name: 'Lomo', categoryName: 'Parrilla' })).toBe(false)
  })
})
