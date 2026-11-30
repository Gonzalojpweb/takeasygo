import { describe, it, expect } from 'vitest'
import mongoose from 'mongoose'
import {
  applyPriceAdjust,
  distributeExact,
  parsePriceAdjustInput,
  removePriceAdjust,
  type AdjustedItem,
  type PriceAdjustInput,
} from '@/lib/pos-online/priceAdjust'
import { grossOf, withQuantityKeepingDiscount, applyDiscount } from '@/lib/pos-online/discounts'

/** 29/11/2026: cobrar otro precio (app externa) — ajuste hacia arriba por línea, al centavo. */
function line(price: number, quantity: number, extra = 0): AdjustedItem {
  return {
    _id: new mongoose.Types.ObjectId(),
    menuItemId: null,
    itemType: 'menuItem',
    categoryName: '',
    name: 'Plato',
    description: '',
    shortDescription: '',
    basePrice: price,
    extraPrice: extra,
    price: price + extra,
    quantity,
    subtotal: (price + extra) * quantity,
    customizations: [],
    notes: null,
    course: null,
  }
}
const meta = { by: 'u1', approvedBy: null, at: new Date('2026-11-29T20:00:00Z') }
const app = (mode: 'unit' | 'final', valueCents: number): PriceAdjustInput => ({ mode, valueCents, reason: 'external_app', channel: 'PedidosYa', note: null })
const sum = (items: AdjustedItem[]) => items.reduce((s, i) => s + i.subtotal, 0)

describe('parsePriceAdjustInput', () => {
  it('exige la app cuando el motivo es app externa', () => {
    expect(() => parsePriceAdjustInput({ mode: 'final', valueCents: 1000, reason: 'external_app' })).toThrow(/app/)
  })
  it('exige nota con motivo «Otro»', () => {
    expect(() => parsePriceAdjustInput({ mode: 'final', valueCents: 1000, reason: 'other' })).toThrow(/nota/)
  })
  it('rechaza importes no enteros o sin motivo', () => {
    expect(() => parsePriceAdjustInput({ mode: 'final', valueCents: 10.5, reason: 'price_update' })).toThrow()
    expect(() => parsePriceAdjustInput({ mode: 'final', valueCents: 1000 })).toThrow(/Motivo/)
  })
  it('limpia la app si el motivo no es app externa', () => {
    expect(parsePriceAdjustInput({ mode: 'unit', valueCents: 1000, reason: 'price_update', channel: 'Rappi' }).channel).toBeNull()
  })
})

describe('distributeExact', () => {
  it('reparte más que el total (recargo) con suma exacta', () => {
    const out = distributeExact([1000, 2000], 4500)
    expect(out.reduce((s, n) => s + n, 0)).toBe(4500)
    expect(out).toEqual([1500, 3000])
  })
  it('reparte al centavo con resto mayor', () => {
    const out = distributeExact([1000, 1000, 1000], 100)
    expect(out.reduce((s, n) => s + n, 0)).toBe(100)
    expect(out).toEqual([34, 33, 33])
  })
})

describe('applyPriceAdjust — precio por unidad', () => {
  it('sube la línea a precio nuevo × cantidad', () => {
    const items = [line(10_000, 2), line(5_000, 1)]
    const { items: next, addedCents } = applyPriceAdjust(items, app('unit', 12_500), { ...meta, lineId: String(items[0]._id) })
    expect(addedCents).toBe(5_000)
    expect(next[0].subtotal).toBe(25_000)
    expect(next[0].posPriceAdjust).toMatchObject({ unitCents: 2_500, amountCents: 5_000, scope: 'item', channel: 'PedidosYa' })
    expect(next[1]).toBe(items[1])
  })
  it('el precio de carta incluye los extras (opciones)', () => {
    const items = [line(10_000, 1, 1_000)]
    const { items: next } = applyPriceAdjust(items, app('unit', 12_000), { ...meta, lineId: String(items[0]._id) })
    expect(next[0].posPriceAdjust?.unitCents).toBe(1_000)
    expect(next[0].subtotal).toBe(12_000)
  })
  it('no deja bajar el precio (eso es un descuento)', () => {
    const items = [line(10_000, 1)]
    expect(() => applyPriceAdjust(items, app('unit', 10_000), { ...meta, lineId: String(items[0]._id) })).toThrow(/mayor/)
  })
  it('no toca componentes de combo', () => {
    const items = [{ ...line(0, 1), comboComponent: true, comboInstanceId: 'c1' }]
    expect(() => applyPriceAdjust(items, app('unit', 1_000), { ...meta, lineId: String(items[0]._id) })).toThrow(/combo/)
  })
  it('el precio por unidad acompaña a la cantidad', () => {
    const items = [line(10_000, 2)]
    const { items: next } = applyPriceAdjust(items, app('unit', 12_000), { ...meta, lineId: String(items[0]._id) })
    const resized = withQuantityKeepingDiscount(next[0], 3)
    expect(resized.posPriceAdjust?.amountCents).toBe(6_000)
    expect(resized.subtotal).toBe(36_000)
    expect(grossOf(resized)).toBe(36_000)
  })
})

describe('applyPriceAdjust — importe final', () => {
  it('reparte la diferencia y el total queda exacto', () => {
    const items = [line(10_000, 1), line(5_000, 1), line(3_333, 1)]
    const { items: next, addedCents } = applyPriceAdjust(items, app('final', 21_000), { ...meta, lineId: null })
    expect(addedCents).toBe(21_000 - 18_333)
    expect(sum(next)).toBe(21_000)
    expect(next.every((i) => i.posPriceAdjust?.scope === 'order' && i.posPriceAdjust.unitCents === null)).toBe(true)
  })
  it('reemplaza un ajuste anterior (compara contra la carta)', () => {
    const items = [line(10_000, 1)]
    const first = applyPriceAdjust(items, app('final', 12_000), { ...meta, lineId: null }).items
    const second = applyPriceAdjust(first, app('final', 11_000), { ...meta, lineId: null }).items
    expect(sum(second)).toBe(11_000)
    expect(second[0].posPriceAdjust?.amountCents).toBe(1_000)
  })
  it('rechaza un importe que no supera la cuenta', () => {
    expect(() => applyPriceAdjust([line(10_000, 1)], app('final', 9_000), { ...meta, lineId: null })).toThrow(/mayor/)
  })
  it('un monto fijo no cambia con la cantidad', () => {
    const next = applyPriceAdjust([line(10_000, 2)], app('final', 25_000), { ...meta, lineId: null }).items
    expect(withQuantityKeepingDiscount(next[0], 1).posPriceAdjust?.amountCents).toBe(5_000)
  })
})

describe('removePriceAdjust', () => {
  it('vuelve al precio de carta', () => {
    const items = [line(10_000, 1), line(2_000, 2)]
    const adjusted = applyPriceAdjust(items, app('final', 20_000), { ...meta, lineId: null }).items
    const back = removePriceAdjust(adjusted, null)
    expect(sum(back)).toBe(14_000)
    expect(back.every((i) => !i.posPriceAdjust)).toBe(true)
  })
})

describe('descuento sobre una línea ajustada (invariante del bruto)', () => {
  it('el bruto incluye el ajuste', () => {
    const items = [line(10_000, 1)]
    const adjusted = applyPriceAdjust(items, app('unit', 12_000), { ...meta, lineId: String(items[0]._id) }).items
    const discounted = applyDiscount(adjusted, { kind: 'percent', value: 10, reason: 'courtesy', note: null, finalCents: null }, { ...meta, lineId: String(items[0]._id) }).items
    expect(discounted[0].subtotal).toBe(10_800)
  })
})
