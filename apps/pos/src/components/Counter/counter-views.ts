import type { PosFeatures } from "../layout/contexts"

// ============================================================================
// Vistas del Counter según el rubro (multi-rubro, 06/12/2026)
// ============================================================================
// Un comercio que no es gastronómico (lib verticals: sin `dineIn` ni
// `reservations`) no ve Salón ni Reservaciones: es ruido visual. El Counter
// arranca en Mostrador. Sin módulos (Sync anterior) se ve todo, como siempre.
// ============================================================================

export type CounterView = "salon" | "mostrador" | "entrantes" | "delivery" | "reservaciones"

/** Orden de las pestañas del Counter. */
export const COUNTER_VIEW_IDS: readonly CounterView[] = ["salon", "mostrador", "entrantes", "delivery", "reservaciones"]

/** Vistas que el comercio puede ver según su rubro. */
export function visibleCounterViewIds(features: PosFeatures): CounterView[] {
  return COUNTER_VIEW_IDS.filter((id) => {
    if (id === "salon") return features.dineIn
    // Las reservas del POS se operan sobre las mesas: sin salón no tienen dónde sentarse.
    if (id === "reservaciones") return features.reservations && features.dineIn
    return true
  })
}

/** Vista de arranque: el Salón; sin salón, el Mostrador. */
export function homeCounterView(features: PosFeatures): CounterView {
  return features.dineIn ? "salon" : "mostrador"
}
