// Medios de pago con envío Rapiboy (30/11/2026): Mercado Pago siempre,
// transferencia solo si el superadmin la habilita, nunca efectivo ni Kripton.
import { describe, it, expect } from 'vitest'
import { isMethodAllowedForRapiboy, rapiboyAllowedMethods, rapiboyMethodsMessage } from '@/lib/rapiboy/payment-methods'

describe('medios de pago con Rapiboy', () => {
  it('por defecto (sin habilitar): solo Mercado Pago', () => {
    for (const cfg of [undefined, null, {}, { allowTransfer: false }]) {
      expect(rapiboyAllowedMethods(cfg)).toEqual(['mercadopago'])
      expect(isMethodAllowedForRapiboy('mercadopago', cfg)).toBe(true)
      expect(isMethodAllowedForRapiboy('transfer', cfg)).toBe(false)
    }
    expect(rapiboyMethodsMessage({})).toContain('solo se puede pagar con Mercado Pago.')
  })

  it('habilitado por el superadmin: Mercado Pago y transferencia', () => {
    const cfg = { allowTransfer: true }
    expect(rapiboyAllowedMethods(cfg)).toEqual(['mercadopago', 'transfer'])
    expect(isMethodAllowedForRapiboy('transfer', cfg)).toBe(true)
    expect(rapiboyMethodsMessage(cfg)).toContain('Mercado Pago o transferencia')
  })

  it('efectivo y Kripton nunca', () => {
    for (const cfg of [{}, { allowTransfer: true }]) {
      expect(isMethodAllowedForRapiboy('cash', cfg)).toBe(false)
      expect(isMethodAllowedForRapiboy('kripton', cfg)).toBe(false)
    }
  })

  it('sin método informado se toma Mercado Pago (default del pedido)', () => {
    expect(isMethodAllowedForRapiboy(undefined, {})).toBe(true)
  })
})
