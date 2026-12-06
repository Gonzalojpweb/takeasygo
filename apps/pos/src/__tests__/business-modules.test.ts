import { describe, it, expect } from "vitest"
import { contextsForRole, posFeatures } from "../components/layout/contexts"
import { homeCounterView, visibleCounterViewIds } from "../components/Counter/counter-views"

// Multi-rubro (06/12/2026): el POS oculta Salón y Reservaciones a los comercios
// que no son gastronómicos, según los módulos que manda el Sync en el perfil.

const RETAIL = ["catalog", "inventory", "delivery", "takeaway"]
const GASTRO = ["menu", "dineIn", "kitchen", "recipes", "inventory", "reservations", "delivery", "takeaway"]

describe("posFeatures", () => {
  it("sin módulos (Sync anterior o sesión guardada) muestra todo", () => {
    expect(posFeatures(undefined)).toEqual({ dineIn: true, reservations: true })
    expect(posFeatures(null)).toEqual({ dineIn: true, reservations: true })
  })

  it("retail: sin salón ni reservas", () => {
    expect(posFeatures(RETAIL)).toEqual({ dineIn: false, reservations: false })
  })

  it("gastronomía: salón y reservas", () => {
    expect(posFeatures(GASTRO)).toEqual({ dineIn: true, reservations: true })
  })
})

describe("vistas del Counter según el rubro", () => {
  it("gastronomía ve las cinco y arranca en Salón", () => {
    const f = posFeatures(GASTRO)
    expect(visibleCounterViewIds(f)).toEqual(["salon", "mostrador", "entrantes", "delivery", "reservaciones"])
    expect(homeCounterView(f)).toBe("salon")
  })

  it("retail no ve Salón ni Reservaciones y arranca en Mostrador", () => {
    const f = posFeatures(RETAIL)
    expect(visibleCounterViewIds(f)).toEqual(["mostrador", "entrantes", "delivery"])
    expect(homeCounterView(f)).toBe("mostrador")
  })

  it("salón sin reservas (las quitó el superadmin): Salón sí, Reservaciones no", () => {
    expect(visibleCounterViewIds({ dineIn: true, reservations: false })).toEqual(["salon", "mostrador", "entrantes", "delivery"])
  })

  it("reservas sin salón no se muestran (se operan sobre las mesas)", () => {
    expect(visibleCounterViewIds({ dineIn: false, reservations: true })).not.toContain("reservaciones")
  })
})

describe("contextos según el rubro", () => {
  it("el mozo de un comercio sin salón no ve la vista Salón", () => {
    expect(contextsForRole("waiter", RETAIL).map((c) => c.id)).not.toContain("waiter")
    expect(contextsForRole("waiter", GASTRO).map((c) => c.id)).toContain("waiter")
  })

  it("sin módulos, el mozo ve el Salón como siempre", () => {
    expect(contextsForRole("waiter").map((c) => c.id)).toEqual(["waiter", "usuario"])
  })

  it("la caja de un comercio retail conserva Counter y Caja", () => {
    const ids = contextsForRole("cashier", RETAIL).map((c) => c.id)
    expect(ids).toContain("counter")
    expect(ids).toContain("caja")
  })
})
