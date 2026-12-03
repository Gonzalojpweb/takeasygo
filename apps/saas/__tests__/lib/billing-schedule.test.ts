// Cobro automático — fechas y validación (rama automatico, 03/12/2026).
// Vencimiento: el día elegido a las 00:00 hora de Argentina (UTC-3 → 03:00 UTC).
import { describe, it, expect } from 'vitest'
import {
  cycleKeyOf,
  dueAtFor,
  formatPesos,
  isInReminderWindow,
  nextDueAt,
  sanitizeBillingInput,
} from '@/lib/billing/schedule'

describe('vencimientos', () => {
  it('el día de cobro es a las 00:00 de Argentina', () => {
    expect(dueAtFor(2026, 12, 10).toISOString()).toBe('2026-12-10T03:00:00.000Z')
  })

  it('próximo vencimiento: este mes si todavía no llegó, si no el que viene', () => {
    // 03/12 12:00 ART → el 10/12 todavía no llegó
    expect(nextDueAt(10, new Date('2026-12-03T15:00:00Z')).toISOString()).toBe('2026-12-10T03:00:00.000Z')
    // 03/12 → el día 1 ya pasó: 01/01/2027 (cruza el año)
    expect(nextDueAt(1, new Date('2026-12-03T15:00:00Z')).toISOString()).toBe('2027-01-01T03:00:00.000Z')
  })

  it('el mismo día de cobro (ya venció a las 00:00) → el mes siguiente', () => {
    expect(nextDueAt(10, new Date('2026-12-10T03:00:00Z')).toISOString()).toBe('2027-01-10T03:00:00.000Z')
    expect(nextDueAt(10, new Date('2026-12-10T02:59:59Z')).toISOString()).toBe('2026-12-10T03:00:00.000Z')
  })

  it('el mes del ciclo es el del vencimiento en hora local', () => {
    expect(cycleKeyOf(new Date('2027-01-01T03:00:00Z'))).toBe('2027-01')
  })

  it('aviso: dentro de las 24 h previas, nunca después de vencer', () => {
    const due = new Date('2026-12-10T03:00:00Z')
    expect(isInReminderWindow(due, new Date('2026-12-09T02:59:00Z'))).toBe(false) // 24 h y 1 min antes
    expect(isInReminderWindow(due, new Date('2026-12-09T03:00:00Z'))).toBe(true)  // justo 24 h antes
    expect(isInReminderWindow(due, new Date('2026-12-10T02:00:00Z'))).toBe(true)
    expect(isInReminderWindow(due, new Date('2026-12-10T03:00:00Z'))).toBe(false) // ya venció
  })
})

describe('validación de lo que carga el superadmin', () => {
  it('pesos → centavos, día 1–28, compensación 30 % por defecto', () => {
    expect(sanitizeBillingInput({ chargeDay: '10', monthlyAmount: '60000', autoCharge: true, compensation: { enabled: true } })).toEqual({
      chargeDay: 10, monthlyAmountCents: 6_000_000, autoCharge: true, compensation: { enabled: true, maxPercent: 30 },
    })
  })

  it('vacío → sin día ni monto, todo apagado', () => {
    expect(sanitizeBillingInput({})).toEqual({ chargeDay: null, monthlyAmountCents: null, autoCharge: false, compensation: { enabled: false, maxPercent: 30 } })
  })

  it('rechaza días fuera de 1–28, montos negativos y topes fuera de 1–100', () => {
    expect(() => sanitizeBillingInput({ chargeDay: 29 })).toThrow(/entre 1 y 28/)
    expect(() => sanitizeBillingInput({ chargeDay: 0 })).toThrow()
    expect(() => sanitizeBillingInput({ chargeDay: 10.5 })).toThrow()
    expect(() => sanitizeBillingInput({ monthlyAmount: -1 })).toThrow(/monto/)
    expect(() => sanitizeBillingInput({ compensation: { maxPercent: 0 } })).toThrow(/tope/)
    expect(() => sanitizeBillingInput({ compensation: { maxPercent: 101 } })).toThrow(/tope/)
  })

  it('no deja encender el cobro automático sin día o sin monto', () => {
    expect(() => sanitizeBillingInput({ autoCharge: true, monthlyAmount: 60000 })).toThrow(/día de cobro/)
    expect(() => sanitizeBillingInput({ autoCharge: true, chargeDay: 10, monthlyAmount: 0 })).toThrow(/monto mayor/)
  })

  it('formato de pesos', () => {
    expect(formatPesos(6_000_000)).toBe('$60.000')
    expect(formatPesos(709_093)).toBe('$7.090,93')
  })
})
