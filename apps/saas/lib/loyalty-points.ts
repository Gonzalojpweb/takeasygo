import { toPesos } from '@takeasygo/business/browser'

// ============================================================================
// Cálculo de puntos del Club — función PURA (sin base de datos)
// ============================================================================
// Fuente única de la cuenta de puntos. La usan:
//   · el server al acreditar un pedido (lib/loyalty: addPointsFromOrder);
//   · la carta y el checkout para mostrar «Ganá hasta X puntos» (03/12/2026).
// Así el número que ve el cliente sale de la MISMA regla que después se
// acredita. Cada comercio (o sede, con loyalty.perLocation) tiene su regla:
//   · fixed_per_currency → X puntos por cada peso;
//   · percentage         → X % del total, en puntos;
//   · hybrid             → las dos sumadas;
//   más un fijo por pedido (pointsPerOrder) y un mínimo de compra
//   (minOrderForPoints, en PESOS: así lo compara la regla desde siempre).
// ============================================================================

export type PointsMode = 'fixed_per_currency' | 'percentage' | 'hybrid'

export interface PointsConfigLike {
  enabled?: boolean | string
  mode?: PointsMode | string
  pointsPerCurrency?: number
  pointsPercentage?: number
  pointsPerOrder?: number
  /** En pesos (no centavos), como lo compara la regla. */
  minOrderForPoints?: number
}

const DEFAULT_CONFIG: PointsConfigLike = {
  enabled: true,
  mode: 'fixed_per_currency',
  pointsPerCurrency: 0.1,
  pointsPercentage: 10,
  pointsPerOrder: 0,
  minOrderForPoints: 0,
}

export function isPointsEnabled(config: PointsConfigLike | null | undefined): boolean {
  return config?.enabled === true || config?.enabled === 'true'
}

/** Puntos de un pedido de `orderTotal` CENTAVOS con la regla del comercio. */
export function calculatePointsBreakdown(orderTotal: number, pointsConfig: PointsConfigLike | null | undefined): { basePoints: number; microBonus: number; total: number } {
  const config = pointsConfig ?? DEFAULT_CONFIG
  if (!isPointsEnabled(config)) return { basePoints: 0, microBonus: 0, total: 0 }

  // orderTotal llega en centavos; la regla y los puntos se manejan en pesos.
  const orderTotalPesos = toPesos(orderTotal)
  if (orderTotalPesos < (config.minOrderForPoints || 0)) {
    return { basePoints: 0, microBonus: 0, total: 0 }
  }

  const mode = config.mode || 'fixed_per_currency'
  const pointsPerCurrency = config.pointsPerCurrency ?? 0.1
  const pointsPercentage = config.pointsPercentage ?? 10

  let rawBase = 0
  if (mode === 'fixed_per_currency') {
    rawBase = orderTotalPesos * pointsPerCurrency
  } else if (mode === 'percentage') {
    rawBase = orderTotalPesos * pointsPercentage / 100
  } else if (mode === 'hybrid') {
    rawBase = (orderTotalPesos * pointsPerCurrency) + (orderTotalPesos * pointsPercentage / 100)
  }

  const basePoints = Math.floor(rawBase)
  const fractionalRemainder = rawBase - basePoints

  // El micro-bonus es el residuo flotante redondeado, aplicando el factor asimétrico 0.0575
  // para que el saldo nunca quede en cero redondo y se sienta como un "premio sorpresa"
  const microBonusRaw = fractionalRemainder * 0.0575
  const microBonus = Math.max(1, Math.round(microBonusRaw * 100)) > 50 ? Math.ceil(fractionalRemainder) : Math.floor(fractionalRemainder)
  // Si el residuo es significativo (≥0.5), se premia con 1 punto extra; si no, 0
  const microBonusFinal = microBonus > 0 ? microBonus : (fractionalRemainder >= 0.5 ? 1 : 0)

  const fixedPoints = config.pointsPerOrder || 0
  const total = basePoints + microBonusFinal + fixedPoints

  return { basePoints, microBonus: microBonusFinal, total: Math.max(0, total) }
}

export function calculatePoints(orderTotal: number, pointsConfig: PointsConfigLike | null | undefined): number {
  return calculatePointsBreakdown(orderTotal, pointsConfig).total
}

/**
 * Puntos que suma UN producto (03/12/2026, «Ganá hasta X puntos»): su importe
 * con la regla del comercio, SIN el mínimo de compra ni el fijo por pedido
 * (esos son del pedido entero, no de cada producto). Se acumulan producto a
 * producto; el total del pedido lo da `orderPointsPreview`. null = el club no
 * suma puntos (club o puntos apagados) o el producto no llega a 1 punto.
 */
export function itemPoints(amountCents: number, pointsConfig: PointsConfigLike | null | undefined): number | null {
  if (!pointsConfig || !isPointsEnabled(pointsConfig) || !(amountCents > 0)) return null
  const points = calculatePoints(amountCents, { ...pointsConfig, minOrderForPoints: 0, pointsPerOrder: 0 })
  return points >= 1 ? points : null
}

export interface OrderPointsPreview {
  /** Puntos con la regla completa (mínimo y fijo por pedido incluidos). */
  points: number
  /** El pedido todavía no llega al mínimo de compra del comercio. */
  belowMinimum: boolean
  /** Mínimo de compra en CENTAVOS (0 = sin mínimo). */
  minimumCents: number
}

/** Puntos del pedido entero (carrito / checkout). null = el club no suma puntos. */
export function orderPointsPreview(totalCents: number, pointsConfig: PointsConfigLike | null | undefined): OrderPointsPreview | null {
  if (!pointsConfig || !isPointsEnabled(pointsConfig)) return null
  const minimumCents = Math.max(0, Math.round((pointsConfig.minOrderForPoints || 0) * 100))
  const belowMinimum = minimumCents > 0 && totalCents < minimumCents
  return { points: belowMinimum ? 0 : calculatePoints(totalCents, pointsConfig), belowMinimum, minimumCents }
}
