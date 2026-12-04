import { describe, it, expect } from 'vitest'
import { rankCheckoutCombos, CHECKOUT_COMBOS_MIN_PAIR } from '@/lib/menu/checkout-combos'
import { calculatePoints, itemPoints, orderPointsPreview } from '@/lib/loyalty-points'

// Datos ficticios: ids de platos inventados.
const A = 'a'.repeat(24), B = 'b'.repeat(24), C = 'c'.repeat(24), D = 'd'.repeat(24), E = 'e'.repeat(24), F = 'f'.repeat(24)

describe('rankCheckoutCombos — «Lo que otros combinaron con tu pedido»', () => {
  const pairs = [
    { itemA: A, itemB: B, count: 21 },
    { itemA: A, itemB: C, count: 5 },
    { itemA: A, itemB: D, count: 1 }, // casualidad: no entra
    { itemA: E, itemB: F, count: 9 },
  ]

  it('pone primero lo que otros pidieron junto con el carrito y nombra el plato ancla', () => {
    const out = rankCheckoutCombos({ cartIds: [A], pairs, bestSellerIds: [] })
    expect(out.map((s) => s.itemId)).toEqual([B, C])
    expect(out[0]).toEqual({ itemId: B, anchorId: A, reason: 'pair' })
  })

  it('descarta pares por debajo del mínimo', () => {
    const out = rankCheckoutCombos({ cartIds: [A], pairs, bestSellerIds: [] })
    expect(out.some((s) => s.itemId === D)).toBe(false)
    expect(CHECKOUT_COMBOS_MIN_PAIR).toBeGreaterThan(1)
  })

  it('intercala con los más vendidos, primero los que se combinan entre sí, sin repetir ni incluir el carrito', () => {
    const out = rankCheckoutCombos({ cartIds: [A], pairs, bestSellerIds: [B, D, E, F, A] })
    const ids = out.map((s) => s.itemId)
    // B: par del carrito (y también más vendido, no se repite) · C: par · E y F:
    // más vendidos que se combinan entre sí · D: más vendido suelto, al final.
    expect(ids).toEqual([B, C, E, F, D])
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).not.toContain(A)
  })

  it('carrito sin pares: solo más vendidos (respaldo)', () => {
    const out = rankCheckoutCombos({ cartIds: [D], pairs: [], bestSellerIds: [B, C] })
    expect(out).toEqual([
      { itemId: B, anchorId: null, reason: 'best_seller' },
      { itemId: C, anchorId: null, reason: 'best_seller' },
    ])
  })

  it('respeta el límite', () => {
    const out = rankCheckoutCombos({ cartIds: [], pairs: [], bestSellerIds: [A, B, C, D, E, F], limit: 4 })
    expect(out).toHaveLength(4)
  })
})

describe('Puntos «Ganá hasta X puntos»', () => {
  const pct = { enabled: true, mode: 'percentage', pointsPercentage: 5.75, pointsPerOrder: 0, minOrderForPoints: 0 }

  it('5,75 % de $10.000 → 575 puntos (no 57.500)', () => {
    expect(calculatePoints(10_000_00, pct)).toBe(575)
    expect(itemPoints(10_000_00, pct)).toBe(575)
  })

  it('por producto ignora el mínimo y el fijo por pedido', () => {
    const cfg = { ...pct, pointsPerOrder: 50, minOrderForPoints: 20_000 }
    expect(itemPoints(10_000_00, cfg)).toBe(575)
  })

  it('el pedido avisa cuando no llega al mínimo de compra', () => {
    const cfg = { ...pct, minOrderForPoints: 20_000 }
    expect(orderPointsPreview(10_000_00, cfg)).toEqual({ points: 0, belowMinimum: true, minimumCents: 20_000_00 })
    expect(orderPointsPreview(20_000_00, cfg)).toEqual({ points: 1150, belowMinimum: false, minimumCents: 20_000_00 })
  })

  it('el pedido suma el fijo por pedido', () => {
    expect(orderPointsPreview(10_000_00, { ...pct, pointsPerOrder: 50 })?.points).toBe(625)
  })

  it('club o puntos apagados → nada', () => {
    expect(itemPoints(10_000_00, null)).toBeNull()
    expect(itemPoints(10_000_00, { ...pct, enabled: false })).toBeNull()
    expect(orderPointsPreview(10_000_00, { ...pct, enabled: false })).toBeNull()
  })
})
