// Cotización de envío firmada (30/11/2026): el pedido cobra exactamente el
// envío que vio el cliente al calcular, y con transferencia el «Envío» ya
// incluye el colchón (mismo cálculo en cotización y pedido).
import { describe, it, expect, beforeAll } from 'vitest'
import {
  DELIVERY_QUOTE_TTL_MS,
  addressFingerprint,
  rapiboyCustomerPrice,
  rapiboyTransferBuffer,
  signDeliveryQuote,
  verifyDeliveryQuote,
} from '@/lib/delivery/quote-token'

const ADDRESS = { street: 'Calle Falsa', number: '123', city: 'Barrio Ficticio' }
const BASE = {
  tenantId: 't1',
  locationId: 'l1',
  addr: addressFingerprint(ADDRESS),
  lat: -34.6,
  lng: -58.4,
  distance: 5.2,
  cost: 709_093,        // Rapiboy $6.359,58 + 10 % + colchón 1,5 %
  rapiboyCost: 635_958,
  buffer: 9_539,
}
const EXPECTED = { tenantId: 't1', locationId: 'l1', address: ADDRESS }

beforeAll(() => {
  process.env.AUTH_SECRET = process.env.AUTH_SECRET || 'test-secret-ficticio'
})

describe('cotización de envío firmada', () => {
  it('verifica una cotización vigente de la misma sede y dirección', () => {
    const now = Date.now()
    const p = verifyDeliveryQuote(signDeliveryQuote(BASE, now), EXPECTED, now + 60_000)
    expect(p?.cost).toBe(709_093)
    expect(p?.rapiboyCost).toBe(635_958)
  })

  it('tolera mayúsculas, tildes y espacios en la dirección', () => {
    const token = signDeliveryQuote(BASE)
    const p = verifyDeliveryQuote(token, { ...EXPECTED, address: { street: '  CALLE  falsa ', number: '123', city: 'Barrió Ficticio' } })
    expect(p).not.toBeNull()
  })

  it('rechaza otra dirección, otra sede u otro comercio', () => {
    const token = signDeliveryQuote(BASE)
    expect(verifyDeliveryQuote(token, { ...EXPECTED, address: { ...ADDRESS, number: '124' } })).toBeNull()
    expect(verifyDeliveryQuote(token, { ...EXPECTED, locationId: 'l2' })).toBeNull()
    expect(verifyDeliveryQuote(token, { ...EXPECTED, tenantId: 't2' })).toBeNull()
  })

  it('rechaza una cotización vencida', () => {
    const now = Date.now()
    expect(verifyDeliveryQuote(signDeliveryQuote(BASE, now), EXPECTED, now + DELIVERY_QUOTE_TTL_MS + 1)).toBeNull()
  })

  it('rechaza un importe adulterado', () => {
    const [body, mac] = signDeliveryQuote(BASE).split('.')
    const tampered = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
    tampered.cost = 100
    const forged = `${Buffer.from(JSON.stringify(tampered)).toString('base64url')}.${mac}`
    expect(verifyDeliveryQuote(forged, EXPECTED)).toBeNull()
    expect(verifyDeliveryQuote('basura', EXPECTED)).toBeNull()
    expect(verifyDeliveryQuote(null, EXPECTED)).toBeNull()
  })

  it('colchón: 1,5 % por defecto, respeta el de la sede (incluido 0)', () => {
    expect(rapiboyTransferBuffer(635_958, undefined)).toBe(9_539)
    expect(rapiboyTransferBuffer(635_958, 1.5)).toBe(9_539)
    expect(rapiboyTransferBuffer(635_958, 0)).toBe(0)
    // Envío que ve y paga el cliente, en cualquier medio: $7.090,93
    expect(rapiboyCustomerPrice(635_958, { margen: 10, transferBufferPercentage: 1.5 })).toBe(709_093)
  })
})
