// Envío Rapiboy — REGLA del dueño (30/11/2026):
//  · TakeasyGO le paga el viaje a Rapiboy. El cliente paga SIEMPRE el mismo
//    envío, en todos los medios: Rapiboy + margen de la sede + colchón.
//  · Parte del envío de TakeasyGO: MP / transferencia → el envío entero;
//    efectivo → Rapiboy + colchón (el margen queda para el comercio).
//  · Esa parte no lleva comisión encima. El comercio la ve como «Envíos» en
//    una línea; el desglose completo es solo del superadmin.
import { describe, it, expect } from 'vitest'
import { calculateFinalTotal, deliveryPlatformFeeOf, rapiboyTakeasygoShare } from '@/lib/pricing'
import { rapiboyCustomerPrice, rapiboyTransferBuffer } from '@/lib/delivery/quote-token'
import { ticketFromOrder } from '@/lib/commission-tickets'
import { breakdownRow, buildRapiboyBreakdown, collectionChannelOf } from '@/lib/rapiboy/breakdown'

// Pedido: productos $10.000 + envío $2.430 (Rapiboy $2.000 + 20 % $400 + colchón 1,5 % $30).
const PRODUCTS = 1_000_000
const RAPIBOY = 200_000
const MARGIN = deliveryPlatformFeeOf(RAPIBOY, 20) // 40_000
const BUFFER = rapiboyTransferBuffer(RAPIBOY, 1.5) // 3_000
const DELIVERY = RAPIBOY + MARGIN + BUFFER // 243_000
const BASE = PRODUCTS + DELIVERY
const SHARE_FULL = rapiboyTakeasygoShare('mercadopago', { chargedToCustomer: DELIVERY, rapiboyCost: RAPIBOY, buffer: BUFFER })
const SHARE_CASH = rapiboyTakeasygoShare('cash', { chargedToCustomer: DELIVERY, rapiboyCost: RAPIBOY, buffer: BUFFER })

describe('precio del envío y parte de TakeasyGO', () => {
  it('el cliente paga Rapiboy + margen + colchón', () => {
    expect(DELIVERY).toBe(243_000)
    expect(rapiboyCustomerPrice(RAPIBOY, { margen: 20, transferBufferPercentage: 1.5 })).toBe(DELIVERY)
    // colchón por defecto 1,5 %
    expect(rapiboyCustomerPrice(RAPIBOY, { margen: 20 })).toBe(DELIVERY)
  })

  it('MP y transferencia: el envío entero es de TakeasyGO', () => {
    expect(SHARE_FULL).toBe(DELIVERY)
    expect(rapiboyTakeasygoShare('transfer', { chargedToCustomer: DELIVERY, rapiboyCost: RAPIBOY, buffer: BUFFER })).toBe(DELIVERY)
  })

  it('efectivo: TakeasyGO cobra Rapiboy + colchón; el margen queda para el comercio', () => {
    expect(SHARE_CASH).toBe(RAPIBOY + BUFFER)
    expect(DELIVERY - SHARE_CASH).toBe(MARGIN)
  })
})

describe('Mercado Pago: el envío entero viaja en el split', () => {
  const tenant = { mpOAuth: { isConnected: true, commissionPercent: 1 } }
  const pc = { platformFees: { takeasygoCommissionPercent: 1 } }

  it('platformFeeAmount = comisión del pedido (sin el envío de TakeasyGO) + envío', () => {
    const r = calculateFinalTotal(BASE, 'mercadopago', tenant, pc, undefined, 'delivery', DELIVERY, SHARE_FULL)
    expect(r.platformFeeAmount).toBe(Math.ceil((r.finalTotal - SHARE_FULL) * 0.01) + SHARE_FULL)
    expect(r.deliveryPlatformFeeAmount).toBe(SHARE_FULL)
  })

  it('sin comisión configurada igual se cobra el envío (TakeasyGO nunca pierde)', () => {
    const r = calculateFinalTotal(BASE, 'mercadopago', {}, { platformFees: { takeasygoCommissionPercent: 0 } }, 0, 'delivery', DELIVERY, SHARE_FULL)
    expect(r.platformFeeAmount).toBe(SHARE_FULL)
    expect(r.finalTotal).toBe(BASE)
  })
})

describe('Transferencia: igual que Mercado Pago', () => {
  const pc = { platformFees: { takeasygoCommissionPercent: 1, takeasygoTransferCommissionPercent: 4 } }

  it('comisión del pedido sobre productos + el envío entero en el saldo', () => {
    const r = calculateFinalTotal(BASE, 'transfer', {}, pc, undefined, 'delivery', DELIVERY, SHARE_FULL)
    const orderFee = Math.ceil(PRODUCTS * 4 / 100)
    expect(orderFee).toBe(40_000)
    expect(r.platformFeeAmount).toBe(orderFee + DELIVERY)
    expect(r.deliveryPlatformFeeAmount).toBe(DELIVERY)
    expect(r.surchargeAmount).toBe(orderFee)
    expect(r.platformFeeCustomerAmount).toBe(orderFee + DELIVERY)
    expect(r.finalTotal).toBe(BASE + orderFee)
  })

  it('el recargo propio del comercio sigue siendo solo sobre productos', () => {
    const r = calculateFinalTotal(BASE, 'transfer', { paymentSurcharges: { transfer: { feePercent: 2 } } }, pc, undefined, 'delivery', DELIVERY, SHARE_FULL)
    expect(r.merchantSurchargeAmount).toBe(20_000)
  })

  it('comercio que absorbe la comisión: el envío igual lo pagó el cliente', () => {
    const t = { commissionRules: { enabled: true, transfer: { modes: ['delivery'] } }, commissionPayer: { transfer: 'merchant' as const }, transfer: { commissionPercent: 5 } }
    const r = calculateFinalTotal(BASE, 'transfer', t, pc, undefined, 'delivery', DELIVERY, SHARE_FULL)
    expect(r.platformFeeAmount).toBe(Math.ceil(PRODUCTS * 5 / 100) + DELIVERY)
    expect(r.platformFeeCustomerAmount).toBe(DELIVERY)
    expect(r.surchargeAmount).toBe(0)
  })
})

describe('Efectivo: Rapiboy + colchón en el saldo', () => {
  it('sin comisión de efectivo, el saldo es Rapiboy + colchón y el cliente paga el mismo envío', () => {
    const r = calculateFinalTotal(BASE, 'cash', {}, { platformFees: { takeasygoCommissionPercent: 1 } }, undefined, 'delivery', DELIVERY, SHARE_CASH)
    expect(r.platformFeeAmount).toBe(RAPIBOY + BUFFER)
    expect(r.surchargeAmount).toBe(0)
    expect(r.finalTotal).toBe(BASE)
  })
})

describe('Ticket semanal del comercio', () => {
  it('«Envíos» en una línea aparte; la comisión del pedido y su origen no la incluyen', () => {
    const t = ticketFromOrder({
      _id: 'a' as never, orderNumber: 'T-1', createdAt: new Date('2026-11-20T15:00:00Z'), total: BASE + 40_000, deliveryCost: DELIVERY,
      payment: { baseTotal: BASE, surchargeAmount: 40_000, platformFeeAmount: 40_000 + DELIVERY, platformFeeCustomerAmount: 40_000 + DELIVERY, merchantSurchargeAmount: 0, deliveryPlatformFeeAmount: DELIVERY },
    }, false)
    expect(t.deliveryPlatformFeeCents).toBe(DELIVERY)
    expect(t.orderCommissionCents).toBe(40_000)
    expect(t.customerFeeCents).toBe(40_000)
    expect(t.commissionCents).toBe(40_000 + DELIVERY)
    expect(t.paidByCustomerCents).toBe(40_000)
    expect(t.productsCents).toBe(PRODUCTS)
    expect(t.deliveryCents).toBe(DELIVERY)
    expect(t.origin).toBe('customer')
  })
})

describe('Desglose del superadmin', () => {
  const base = {
    _id: 'o1', tenantId: 't1', orderNumber: 'T-1', createdAt: new Date('2026-11-20T15:00:00Z'), status: 'delivered',
    deliveryCost: DELIVERY,
    payment: { method: 'mercadopago', status: 'approved', platformFeeAmount: 1_250 + SHARE_FULL, deliveryPlatformFeeAmount: SHARE_FULL },
    deliveryProvider: { rapiboy: { checkoutCost: RAPIBOY, quotedCost: RAPIBOY, tripId: '900001', transferBuffer: BUFFER, platformFeePercent: 20 } },
  }

  it('MP: TakeasyGO se queda con el envío y paga Rapiboy', () => {
    const r = breakdownRow(base, { name: 'Parrilla', slug: 'parrilla' })
    expect(r).toMatchObject({
      deliveryChargedCents: DELIVERY, rapiboyQuotedCents: RAPIBOY, rapiboyActualCents: RAPIBOY, bufferCents: BUFFER,
      deliveryFeeCents: SHARE_FULL, orderFeeCents: 1_250, totalFeeCents: 1_250 + SHARE_FULL,
      merchantDeliveryResultCents: 0, takeasygoDeliveryResultCents: MARGIN + BUFFER, collection: 'mp_split', tenantName: 'Parrilla',
    })
  })

  it('efectivo: el margen queda al comercio y TakeasyGO gana el colchón', () => {
    const r = breakdownRow({ ...base, payment: { ...base.payment, method: 'cash', platformFeeAmount: SHARE_CASH, deliveryPlatformFeeAmount: SHARE_CASH } })
    expect(r.merchantDeliveryResultCents).toBe(MARGIN)
    expect(r.takeasygoDeliveryResultCents).toBe(BUFFER)
  })

  it('si el viaje salió más caro, la suba sale del resultado de TakeasyGO', () => {
    const r = breakdownRow({ ...base, deliveryProvider: { rapiboy: { ...base.deliveryProvider.rapiboy, quotedCost: 230_000 } } })
    expect(r.rapiboyActualCents).toBe(230_000)
    expect(r.takeasygoDeliveryResultCents).toBe(SHARE_FULL - 230_000)
    expect(r.merchantDeliveryResultCents).toBe(0)
  })

  it('viaje sin pedir: costo real null, se usa la cotización', () => {
    const r = breakdownRow({ ...base, deliveryProvider: { rapiboy: { ...base.deliveryProvider.rapiboy, tripId: '' } } })
    expect(r.rapiboyActualCents).toBeNull()
    expect(r.takeasygoDeliveryResultCents).toBe(MARGIN + BUFFER)
  })

  it('cómo se cobra: split, saldo semanal o nada', () => {
    expect(collectionChannelOf(base)).toBe('mp_split')
    expect(collectionChannelOf({ ...base, payment: { ...base.payment, status: 'pending' } })).toBe('not_collected')
    expect(collectionChannelOf({ ...base, payment: { ...base.payment, method: 'transfer' } })).toBe('weekly_balance')
    expect(collectionChannelOf({ ...base, payment: { ...base.payment, method: 'cash', status: 'pending' } })).toBe('weekly_balance')
    expect(collectionChannelOf({ ...base, status: 'cancelled' })).toBe('not_collected')
  })

  it('totales por canal', () => {
    const b = buildRapiboyBreakdown(
      [base, { ...base, _id: 'o2', payment: { ...base.payment, method: 'transfer' } }],
      new Map([['t1', { name: 'Parrilla', slug: 'parrilla' }]]),
    )
    expect(b.totals.orders).toBe(2)
    expect(b.totals.deliveryFeeCents).toBe(2 * SHARE_FULL)
    expect(b.totals.viaMpSplitCents).toBe(1_250 + SHARE_FULL)
    expect(b.totals.viaWeeklyBalanceCents).toBe(1_250 + SHARE_FULL)
    expect(b.totals.rapiboyCents).toBe(2 * RAPIBOY)
    expect(b.totals.takeasygoDeliveryResultCents).toBe(2 * (MARGIN + BUFFER))
  })
})
