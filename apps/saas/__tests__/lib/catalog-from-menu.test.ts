// ============================================================================
// De la carta al catálogo (05/12/2026): reglas de conversión. Datos ficticios.
// ============================================================================

import { describe, it, expect } from 'vitest'
import { codeBaseFromName, itemVariants, planMenuToCatalog, stripMigratedItems, uniqueCode } from '@/lib/catalog/from-menu'

const item = (over: Record<string, unknown> = {}) => ({ _id: 'x', name: 'Producto', price: 100_000, takeawayPrice: 100_000, isAvailable: true, ...over })

describe('códigos', () => {
  it('salen del nombre, sin acentos ni símbolos, y no se repiten', () => {
    expect(codeBaseFromName('Cargador rápido 20W')).toBe('CARGADOR-RAPIDO')
    expect(codeBaseFromName('¡!')).toBe('PROD')
    const taken = new Set(['CABLE'])
    expect(uniqueCode('CABLE', taken)).toBe('CABLE-2')
    expect(uniqueCode('CABLE', taken)).toBe('CABLE-3')
  })
})

describe('variantes de un ítem', () => {
  it('sin opciones: una variante con el precio online', () => {
    expect(itemVariants(item({ price: 90_000, takeawayPrice: 120_000 }))).toEqual({ variants: [{ name: '', price: 120_000 }] })
  })

  it('las variantes del plato pasan con su precio', () => {
    const r = itemVariants(item({ variants: [{ name: 'Chico', price: 50_000 }, { name: 'Grande', price: 80_000 }] }))
    expect(r).toEqual({ variants: [{ name: 'Chico', price: 50_000 }, { name: 'Grande', price: 80_000 }] })
  })

  it('un único grupo «elegí una» obligatorio se convierte en variantes (base + extra)', () => {
    const group = { type: 'single', required: true, options: [{ name: 'Negro', extraPrice: 0 }, { name: 'Dorado', extraPrice: 20_000 }] }
    expect(itemVariants(item({ customizationGroups: [group] }))).toEqual({
      variants: [{ name: 'Negro', price: 100_000 }, { name: 'Dorado', price: 120_000 }],
    })
  })

  it('adicionales opcionales, de varias opciones o varios grupos: no se pasan', () => {
    expect(itemVariants(item({ customizationGroups: [{ type: 'multiple', required: false, options: [{ name: 'A' }] }] }))).toHaveProperty('reason')
    expect(itemVariants(item({ customizationGroups: [{ type: 'single', required: false, options: [{ name: 'A' }] }] }))).toHaveProperty('reason')
    const g = { type: 'single', required: true, options: [{ name: 'A' }] }
    expect(itemVariants(item({ customizationGroups: [g, g] }))).toHaveProperty('reason')
    // el grupo de la categoría también cuenta
    expect(itemVariants(item({ customizationGroups: [g] }), [g])).toHaveProperty('reason')
  })
})

describe('plan de migración', () => {
  const menuA = {
    locationId: 'L1',
    categories: [
      { _id: 'c1', name: 'Bebidas', sortOrder: 1, items: [item({ _id: 'a1', name: 'Agua mineral', takeawayPrice: 80_000 }), item({ _id: 'a2', name: 'Gaseosa', takeawayPrice: 150_000 })] },
      { _id: 'c2', name: 'Golosinas', sortOrder: 2, items: [item({ _id: 'a3', name: 'Alfajor', takeawayPrice: 120_000, customizationGroups: [{ type: 'multiple', required: false, options: [{ name: 'Extra' }] }] })] },
      { _id: 'c3', name: 'Catálogo', catalogCategory: true, items: [item({ _id: 'a4', name: 'Ya del catálogo', catalogLink: { productId: 'p9' } })] },
    ],
  }

  it('una sede: un producto por ítem, sin ofertas por sede, lo de catálogo no se toca', () => {
    const plan = planMenuToCatalog([menuA], { existingCodes: ['GASEOSA'] })
    expect(plan.products.map(p => p.input.name)).toEqual(['Agua mineral', 'Gaseosa'])
    const gaseosa = plan.products[1].input
    expect(gaseosa.category).toBe('Bebidas')
    expect(gaseosa.variants).toHaveLength(1)
    expect(gaseosa.variants[0].code).toBe('GASEOSA-2') // respeta los códigos existentes
    expect(gaseosa.variants[0].listPrice).toBe(150_000)
    expect(gaseosa.variants[0].offers).toEqual([])
    expect(plan.products[0].sources).toEqual([{ locationId: 'L1', itemId: 'a1' }])
    expect(plan.skipped).toEqual([{ name: 'Alfajor', category: 'Golosinas', reason: expect.any(String) }])
  })

  it('varias sedes: el mismo producto se une; precio distinto o ausencia → ofertas por sede', () => {
    const menuB = {
      locationId: 'L2',
      categories: [{ _id: 'd1', name: 'Bebidas', items: [item({ _id: 'b1', name: 'Agua mineral', takeawayPrice: 90_000 })] }],
    }
    const plan = planMenuToCatalog([menuA, menuB], { allLocationIds: ['L1', 'L2'] })
    const agua = plan.products.find(p => p.input.name === 'Agua mineral')!
    expect(agua.sources).toHaveLength(2)
    expect(agua.input.variants[0].listPrice).toBe(80_000)
    expect(agua.input.variants[0].offers).toEqual([
      { locationId: 'L1', price: null, available: true },
      { locationId: 'L2', price: 90_000, available: true },
    ])
    const gaseosa = plan.products.find(p => p.input.name === 'Gaseosa')!
    // solo en L1: se vende solo ahí
    expect(gaseosa.input.variants[0].offers).toEqual([{ locationId: 'L1', price: null, available: true }])
  })

  it('servicios: el producto se crea como servicio', () => {
    const plan = planMenuToCatalog([menuA], { kind: 'service' })
    expect(plan.products.every(p => p.input.kind === 'service')).toBe(true)
  })
})

describe('la carta después de migrar', () => {
  it('saca lo migrado; la categoría vacía pasa al catálogo conservando _id, nombre y orden', () => {
    const cats = [
      { _id: 'c1', name: 'Bebidas', sortOrder: 1, description: 'Frías', items: [{ _id: 'a1' }, { _id: 'a2' }] },
      { _id: 'c2', name: 'Golosinas', sortOrder: 2, items: [{ _id: 'a3' }] },
    ]
    const out = stripMigratedItems(cats, new Set(['a1', 'a2']))
    expect(out[0]).toMatchObject({ _id: 'c1', name: 'Bebidas', sortOrder: 1, description: 'Frías', items: [], catalogCategory: true })
    expect(out[1]).toMatchObject({ _id: 'c2', items: [{ _id: 'a3' }] })
    expect(out[1].catalogCategory).toBeUndefined()
    // no muta la entrada
    expect(cats[0].items).toHaveLength(2)
  })

  it('una categoría con ítems que quedan sigue siendo de la carta', () => {
    const out = stripMigratedItems([{ _id: 'c1', name: 'Mix', items: [{ _id: 'a1' }, { _id: 'a2' }] }], new Set(['a1']))
    expect(out[0].catalogCategory).toBeUndefined()
    expect(out[0].items).toEqual([{ _id: 'a2' }])
  })
})
