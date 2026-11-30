// 30/11/2026 — REGLA del dueño: ni el comercio ni el cliente ven el costo de
// Rapiboy, el margen ni el colchón (lib/rapiboy/visibility + page-scope).
import { describe, it, expect } from 'vitest'
import { stripForCustomer, stripRapiboyPrivate } from '@/lib/rapiboy/visibility'

const ORDER = {
  _id: 'o1',
  deliveryCost: 709_093,
  deliveryProvider: {
    type: 'rapiboy',
    rapiboy: {
      tripId: '900001', driverName: 'Repartidor Ficticio', trackingUrl: 'https://example.test/t',
      quotedCost: 635_958, checkoutCost: 635_958, pendingQuoteCost: 700_000, pendingQuoteCustomerCost: 780_500,
      margin: 709_093, transferBuffer: 9_539, platformFeePercent: 10, chargedToCustomer: 709_093,
    },
  },
  payment: { method: 'transfer', platformFeeAmount: 709_093, deliveryPlatformFeeAmount: 709_093, platformFeeCustomerAmount: 709_093, rapiboySurplus: 73_135 },
}

describe('visibilidad de Rapiboy', () => {
  it('panel del comercio: sin costo de Rapiboy, margen ni colchón', () => {
    const o = stripRapiboyPrivate(ORDER) as any
    for (const f of ['quotedCost', 'checkoutCost', 'pendingQuoteCost', 'margin', 'transferBuffer', 'platformFeePercent']) {
      expect(o.deliveryProvider.rapiboy[f]).toBeUndefined()
    }
    expect(o.payment.rapiboySurplus).toBeUndefined()
    // Lo que sí ve: el envío que pagó el cliente, el envío nuevo propuesto y el viaje.
    expect(o.deliveryProvider.rapiboy.chargedToCustomer).toBe(709_093)
    expect(o.deliveryProvider.rapiboy.pendingQuoteCustomerCost).toBe(780_500)
    expect(o.deliveryProvider.rapiboy.tripId).toBe('900001')
    // No muta el original.
    expect(ORDER.deliveryProvider.rapiboy.checkoutCost).toBe(635_958)
  })

  it('cliente: además sin comisiones de TakeasyGO', () => {
    const o = stripForCustomer(ORDER) as any
    expect(o.payment.platformFeeAmount).toBeUndefined()
    expect(o.payment.deliveryPlatformFeeAmount).toBeUndefined()
    expect(o.payment.platformFeeCustomerAmount).toBeUndefined()
    expect(o.deliveryProvider.rapiboy.checkoutCost).toBeUndefined()
    expect(o.payment.method).toBe('transfer')
  })
})
