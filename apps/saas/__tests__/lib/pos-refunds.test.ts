import { describe, it, expect } from 'vitest'
import mongoose from 'mongoose'
import { allocateRefund, netPosPayments, parseRefundLines, planRefund } from '@/lib/pos-online/refunds'
import { netPaymentsByMethod } from '@/lib/metrics/sales'
import type { SaasOrderItemDraft } from '@/lib/pos-online/orderMapper'

/** 29/11/2026: devolución parcial de una venta cobrada en el POS. */
function line(price: number, quantity: number, extra: Partial<SaasOrderItemDraft> = {}): SaasOrderItemDraft {
  return {
    _id: new mongoose.Types.ObjectId(),
    menuItemId: undefined,
    itemType: 'menuItem',
    categoryName: '',
    name: 'Plato',
    description: '',
    shortDescription: '',
    basePrice: price,
    extraPrice: 0,
    price,
    quantity,
    subtotal: price * quantity,
    customizations: [],
    notes: null,
    course: null,
    ...extra,
  } as SaasOrderItemDraft
}
const id = (i: SaasOrderItemDraft) => String(i._id)

describe('parseRefundLines', () => {
  it('valida lineId, cantidad y duplicados', () => {
    const lid = new mongoose.Types.ObjectId().toString()
    expect(parseRefundLines([{ lineId: lid, quantity: 1 }])).toEqual([{ lineId: lid, quantity: 1 }])
    expect(() => parseRefundLines([])).toThrow()
    expect(() => parseRefundLines([{ lineId: 'x', quantity: 1 }])).toThrow(/lineId/)
    expect(() => parseRefundLines([{ lineId: lid, quantity: 0 }])).toThrow()
    expect(() => parseRefundLines([{ lineId: lid, quantity: 1 }, { lineId: lid, quantity: 1 }])).toThrow(/dos veces/)
  })
})

describe('planRefund', () => {
  it('devuelve una línea entera: sale de la orden', () => {
    const a = line(10_000, 1)
    const b = line(5_000, 2)
    const plan = planRefund([a, b], [{ lineId: id(a), quantity: 1 }])
    expect(plan.amount).toBe(10_000)
    expect(plan.items).toHaveLength(1)
    expect(plan.items[0]).toBe(b)
  })
  it('devuelve parte de una línea: baja cantidad y subtotal', () => {
    const b = line(5_000, 3)
    const plan = planRefund([b], [{ lineId: id(b), quantity: 1 }])
    expect(plan.amount).toBe(5_000)
    expect(plan.items[0].quantity).toBe(2)
    expect(plan.items[0].subtotal).toBe(10_000)
  })
  it('con descuento: el descuento baja en proporción y el total cierra', () => {
    const b = line(1_000, 3, { subtotal: 2_000, posDiscount: { kind: 'amount', value: 1_000, amountCents: 1_000, scope: 'item', reason: 'courtesy' } })
    const plan = planRefund([b], [{ lineId: id(b), quantity: 1 }])
    expect(plan.items[0].posDiscount?.amountCents).toBe(667)
    expect(plan.items[0].subtotal).toBe(2_000 - 667)
    expect(plan.amount + plan.items[0].subtotal).toBe(2_000)
  })
  it('con precio cambiado por unidad: acompaña a la cantidad', () => {
    const adj = { amountCents: 3_000, unitCents: 1_000, scope: 'item' as const, reason: 'external_app' as const, channel: 'Rappi', note: null, by: 'u', approvedBy: null, at: new Date() }
    const b = line(5_000, 3, { subtotal: 18_000, posPriceAdjust: adj })
    const plan = planRefund([b], [{ lineId: id(b), quantity: 1 }])
    expect(plan.amount).toBe(6_000)
    expect(plan.items[0].posPriceAdjust?.amountCents).toBe(2_000)
    expect(plan.items[0].subtotal).toBe(12_000)
  })
  it('un combo se devuelve entero, con sus componentes', () => {
    const parent = line(9_000, 1, { comboInstanceId: 'c1', comboName: 'Combo 1' })
    const comp = line(0, 1, { comboInstanceId: 'c1', comboComponent: true, subtotal: 0 })
    const other = line(2_000, 1)
    const plan = planRefund([parent, comp, other], [{ lineId: id(parent), quantity: 1 }])
    expect(plan.amount).toBe(9_000)
    expect(plan.items).toEqual([other])
    expect(plan.lines[0].name).toBe('Combo 1')
    expect(() => planRefund([parent, comp, other], [{ lineId: id(comp), quantity: 1 }])).toThrow(/combo/i)
  })
  it('no devuelve más de lo vendido', () => {
    const b = line(5_000, 1)
    expect(() => planRefund([b], [{ lineId: id(b), quantity: 2 }])).toThrow(/más de 1/)
  })
})

describe('netPosPayments / allocateRefund', () => {
  const parts = [
    { posId: 'p1', method: 'cash', amount: 6_000 },
    { posId: 'p2', method: 'posnet_debit', amount: 4_000 },
  ]
  it('el neto descuenta lo devuelto de cada parte', () => {
    const net = netPosPayments(parts, [{ parts: [{ partPosId: 'p1', method: 'cash', amount: 1_500 }] }])
    expect(net.map((p) => p.amount)).toEqual([4_500, 4_000])
  })
  it('con varios medios exige elegir', () => {
    expect(() => allocateRefund(parts, null, 1_000)).toThrow(/varios medios/)
  })
  it('no devuelve más de lo cobrado en ese medio', () => {
    expect(() => allocateRefund(parts, 'posnet_debit', 5_000)).toThrow(/supera/)
    expect(allocateRefund(parts, 'cash', 2_000)).toEqual([{ partPosId: 'p1', method: 'cash', amount: 2_000 }])
  })
  it('con un solo medio lo usa solo', () => {
    expect(allocateRefund([parts[0]], null, 500)).toEqual([{ partPosId: 'p1', method: 'cash', amount: 500 }])
  })
  it('reparte entre varias partes del mismo medio', () => {
    const two = [{ posId: 'a', method: 'cash', amount: 1_000 }, { posId: 'b', method: 'cash', amount: 1_000 }]
    expect(allocateRefund(two, 'cash', 1_500)).toEqual([
      { partPosId: 'a', method: 'cash', amount: 1_000 },
      { partPosId: 'b', method: 'cash', amount: 500 },
    ])
  })
})

describe('netPaymentsByMethod (reportes)', () => {
  it('resta lo devuelto por medio y saca los medios en cero', () => {
    const out = netPaymentsByMethod(
      [{ method: 'cash', amount: 6_000 }, { method: 'transfer', amount: 1_000 }],
      [{ parts: [{ method: 'transfer', amount: 1_000 }, { method: 'cash', amount: 500 }] }]
    )
    expect(out).toEqual([{ method: 'cash', amount: 5_500 }])
  })
})
