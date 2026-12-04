// ============================================================================
// Cobro automático — fechas y validación (sin base de datos)
// ============================================================================
// Rama automatico, 03/12/2026 (apps/saas/PLAN-COBRO-AUTOMATICO.md).
//   · El superadmin fija por comercio el día del mes (1–28) y el monto.
//   · El cobro vence el día elegido a las 00:00 hora de Argentina.
//   · El aviso sale 24 h antes (cron cada hora: la primera corrida dentro de
//     las últimas 24 h antes del vencimiento).
// ============================================================================

import { DEFAULT_TIMEZONE, getDayAndMidnightInTimezone, getTodayStrInTimezone } from '@/lib/restaurant-time'

export const BILLING_MIN_DAY = 1
/** 28: así el día existe en todos los meses (igual que billing_day de Mercado Pago). */
export const BILLING_MAX_DAY = 28
export const BILLING_REMINDER_LEAD_MS = 24 * 60 * 60 * 1000
export const BILLING_GRACE_HOURS = 48
/** 04/12/2026: 20 % (decisión del dueño; antes 30 %). */
export const COMPENSATION_DEFAULT_MAX_PERCENT = 20

const pad = (n: number) => String(n).padStart(2, '0')

/** Vencimiento (00:00 local) del cobro del mes `year-month` (month 1–12). */
export function dueAtFor(year: number, month: number, chargeDay: number, tz: string = DEFAULT_TIMEZONE): Date {
  return getDayAndMidnightInTimezone(`${year}-${pad(month)}-${pad(chargeDay)}`, tz).date
}

/**
 * Próximo vencimiento ESTRICTAMENTE posterior a `now`. Si hoy es el día de
 * cobro, ese cobro ya venció a las 00:00: el próximo es el del mes siguiente.
 */
export function nextDueAt(chargeDay: number, now: Date = new Date(), tz: string = DEFAULT_TIMEZONE): Date {
  const [y, m] = getTodayStrInTimezone(tz, now).split('-').map(Number)
  const thisMonth = dueAtFor(y, m, chargeDay, tz)
  if (thisMonth.getTime() > now.getTime()) return thisMonth
  return m === 12 ? dueAtFor(y + 1, 1, chargeDay, tz) : dueAtFor(y, m + 1, chargeDay, tz)
}

/** "YYYY-MM" (hora local) del mes al que pertenece un vencimiento. */
export function cycleKeyOf(dueAt: Date, tz: string = DEFAULT_TIMEZONE): string {
  return getTodayStrInTimezone(tz, dueAt).slice(0, 7)
}

/** ¿Toca mandar el aviso? Dentro de las 24 h previas al vencimiento (y antes de que venza). */
export function isInReminderWindow(dueAt: Date, now: Date = new Date()): boolean {
  const left = dueAt.getTime() - now.getTime()
  return left > 0 && left <= BILLING_REMINDER_LEAD_MS
}

export interface BillingInput {
  chargeDay: number | null
  monthlyAmountCents: number | null
  autoCharge: boolean
  compensation: { enabled: boolean; maxPercent: number }
}

/**
 * Valida lo que manda el superadmin. El monto llega en PESOS (como se carga en
 * pantalla) y se guarda en centavos. Tira Error con un mensaje para mostrar.
 */
export function sanitizeBillingInput(raw: unknown): BillingInput {
  const b = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>

  let chargeDay: number | null = null
  if (b.chargeDay !== null && b.chargeDay !== undefined && b.chargeDay !== '') {
    const d = Number(b.chargeDay)
    if (!Number.isInteger(d) || d < BILLING_MIN_DAY || d > BILLING_MAX_DAY) {
      throw new Error(`El día de cobro tiene que ser un número entero entre ${BILLING_MIN_DAY} y ${BILLING_MAX_DAY}.`)
    }
    chargeDay = d
  }

  let monthlyAmountCents: number | null = null
  if (b.monthlyAmount !== null && b.monthlyAmount !== undefined && b.monthlyAmount !== '') {
    const pesos = Number(b.monthlyAmount)
    if (!Number.isFinite(pesos) || pesos < 0 || pesos > 100_000_000) {
      throw new Error('El monto mensual tiene que ser un número positivo (en pesos).')
    }
    monthlyAmountCents = Math.round(pesos * 100)
  }

  const autoCharge = b.autoCharge === true
  if (autoCharge && (chargeDay === null || !monthlyAmountCents)) {
    throw new Error('Para encender el cobro automático cargá el día de cobro y un monto mayor a $0.')
  }

  const c = (b.compensation && typeof b.compensation === 'object' ? b.compensation : {}) as Record<string, unknown>
  let maxPercent = COMPENSATION_DEFAULT_MAX_PERCENT
  if (c.maxPercent !== null && c.maxPercent !== undefined && c.maxPercent !== '') {
    const p = Number(c.maxPercent)
    if (!Number.isFinite(p) || p < 1 || p > 100) {
      throw new Error('El tope de descuento por venta tiene que ser entre 1 % y 100 %.')
    }
    maxPercent = Math.round(p * 100) / 100
  }

  return { chargeDay, monthlyAmountCents, autoCharge, compensation: { enabled: c.enabled === true, maxPercent } }
}

/** $ 45.000 (sin decimales si son redondos). */
export function formatPesos(cents: number): string {
  const pesos = cents / 100
  return `$${pesos.toLocaleString('es-AR', { minimumFractionDigits: Number.isInteger(pesos) ? 0 : 2, maximumFractionDigits: 2 })}`
}

/** «jueves 10 de diciembre» en hora de Argentina. */
export function formatDueDay(dueAt: Date, tz: string = DEFAULT_TIMEZONE): string {
  return dueAt.toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: tz })
}
