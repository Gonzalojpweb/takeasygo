import { describe, it, expect } from 'vitest'
import { findMenuItem, isRewardOffered, parseDeliversInput, resolveRewardDelivery } from '@/lib/club/reward-delivery'
import { rewardLineShape } from '@/lib/club/pos-rewards'
import { toSaasOrderItem } from '@/lib/pos-online/orderMapper'
import { lineListTotal } from '@/lib/commission-base'

// Datos ficticios: carta inventada, ids inventados.
const CAFE = 'a'.repeat(24)
const EMPANADA = 'b'.repeat(24)
const OTRA_SEDE = 'c'.repeat(24)

function menu(overrides: { cafe?: Record<string, unknown>; bebidas?: Record<string, unknown> } = {}) {
  return {
    categories: [
      {
        name: 'Bebidas',
        isAvailable: true,
        printRole: 'bar' as const,
        ...overrides.bebidas,
        items: [
          {
            _id: CAFE,
            name: 'Café con leche',
            isAvailable: true,
            variants: [{ name: 'Grande', price: 300000 }, { name: 'Chico', price: 200000 }],
            ...overrides.cafe,
          },
        ],
      },
      {
        name: 'Salados',
        isAvailable: true,
        items: [],
        subcategories: [{ name: 'Empanadas', items: [{ _id: EMPANADA, name: 'Empanada de carne', isAvailable: true }] }],
      },
    ],
  }
}

describe('Qué entrega un premio del Club', () => {
  it('sin producto = nada físico: se ofrece siempre y no descuenta inventario', () => {
    expect(resolveRewardDelivery(null, menu())).toEqual({ kind: 'none' })
    expect(isRewardOffered({ menuItemId: null }, menu())).toBe(true)
  })

  it('resuelve producto, variante, cantidad y estación de la comanda', () => {
    const res = resolveRewardDelivery({ menuItemId: CAFE, variantName: 'Grande', quantity: 2 }, menu())
    expect(res).toMatchObject({ kind: 'item', menuItemId: CAFE, name: 'Café con leche', categoryName: 'Bebidas', printRole: 'bar', quantity: 2, available: true })
    expect(res.kind === 'item' && res.variant?.name).toBe('Grande')
  })

  it('encuentra productos de subcategorías', () => {
    const res = resolveRewardDelivery({ menuItemId: EMPANADA }, menu())
    expect(res).toMatchObject({ kind: 'item', name: 'Empanada de carne', categoryName: 'Salados' })
  })

  it('carta de otra sede con otros ids: busca por nombre', () => {
    const found = findMenuItem(menu(), { menuItemId: OTRA_SEDE, menuItemName: 'café con leche ' })
    expect(found?.item.name).toBe('Café con leche')
  })

  it('producto que no está en la carta: el premio no se ofrece', () => {
    expect(resolveRewardDelivery({ menuItemId: OTRA_SEDE, menuItemName: 'Medialuna' }, menu())).toEqual({ kind: 'missing' })
    expect(isRewardOffered({ menuItemId: OTRA_SEDE, menuItemName: 'Medialuna' }, menu())).toBe(false)
  })

  it('pausado (manual o por stock), categoría pausada o variante deshabilitada: no se ofrece', () => {
    expect(isRewardOffered({ menuItemId: CAFE }, menu({ cafe: { isAvailable: false } }))).toBe(false)
    expect(isRewardOffered({ menuItemId: CAFE }, menu({ cafe: { pausedReason: 'stock' } }))).toBe(false)
    expect(isRewardOffered({ menuItemId: CAFE }, menu({ bebidas: { isAvailable: false } }))).toBe(false)
    expect(isRewardOffered({ menuItemId: CAFE, variantName: 'Grande' }, menu({ cafe: { disabledVariantNames: ['Grande'] } }))).toBe(false)
    expect(isRewardOffered({ menuItemId: CAFE, variantName: 'Mediano' }, menu())).toBe(false)
  })

  it('valida lo que manda el panel', () => {
    expect(parseDeliversInput(null)).toBeNull()
    expect(parseDeliversInput({ menuItemId: '' })).toBeNull()
    expect(parseDeliversInput({ menuItemId: CAFE, quantity: 3 })).toMatchObject({ quantity: 3, variantName: null })
    expect(() => parseDeliversInput({ menuItemId: 'nope' })).toThrow()
    expect(() => parseDeliversInput({ menuItemId: CAFE, quantity: 50 })).toThrow()
  })
})

describe('Línea «CANJE» en el POS', () => {
  it('nombre y cantidad de la línea salen del producto que entrega el premio', () => {
    const res = resolveRewardDelivery({ menuItemId: CAFE, variantName: 'Chico', quantity: 1 }, menu())
    expect(rewardLineShape({ name: 'Café gratis' }, res.kind === 'item' ? res : null)).toEqual({ name: 'Café con leche (Chico)', quantity: 1, productId: CAFE })
    expect(rewardLineShape({ name: 'Visita a la cocina' }, null)).toEqual({ name: 'Visita a la cocina', quantity: 1, productId: '' })
  })

  it('el mapper la guarda como reward a $0', () => {
    const line = toSaasOrderItem({ productId: CAFE, name: 'Café con leche', quantity: 1, unitPrice: 0, total: 0, reward: { storeItemId: EMPANADA } })
    expect(line).toMatchObject({ itemType: 'reward', price: 0, subtotal: 0, quantity: 1 })
    expect(String(line.menuItemId)).toBe(CAFE)
  })

  it('el mapper rechaza un canje con precio', () => {
    expect(() => toSaasOrderItem({ productId: CAFE, name: 'Café con leche', quantity: 1, unitPrice: 100, total: 100, reward: { storeItemId: EMPANADA } })).toThrow()
  })
})

describe('Comisión de un canje online', () => {
  it('el valor de referencia es por canje: varias unidades no multiplican la base', () => {
    const ctx = { rewardValues: new Map([[EMPANADA, 150000]]) }
    expect(lineListTotal({ itemType: 'reward', storeItemId: EMPANADA, quantity: 2, subtotal: 0 } as never, ctx as never)).toBe(150000)
  })
})
