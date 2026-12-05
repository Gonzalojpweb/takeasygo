// ============================================================================
// Productos de reventa — «se vende tal cual» (multi-rubro)
// ============================================================================
// Una gaseosa en una hamburguesería, un alfajor en un kiosco o una funda en
// una casa de celulares no tienen receta: se compra la unidad y se vende la
// unidad. Para que esas ventas descuenten stock y tengan costo y margen, cada
// ítem (y cada variante) queda vinculado a un insumo de mercadería con una
// receta de «1 unidad por venta». Es el mismo motor de siempre (recetas
// versionadas, ventas idempotentes, costo promedio): no hay un camino aparte.
//
// Reglas:
//   · Solo ítems de la carta sin receta (no se pisa una receta cargada).
//     Los productos del catálogo comercial ya descuentan solos.
//   · Un insumo con el mismo nombre se reutiliza si se mide por unidad; si se
//     mide en kg/l (es un ingrediente), se crea uno «(unidad)» aparte.
//   · El costo de compra es opcional: si se carga, queda como precio de
//     referencia hasta la primera recepción con costo.
// ============================================================================

import mongoose from 'mongoose'
import { z } from 'zod'
import InventorySKU from '@/models/InventorySKU'
import Menu from '@/models/Menu'
import { normalizeName } from '@takeasygo/business/inventory'
import { dishRecipeKey, loadCurrentRecipes, saveRecipe } from './catalog'
import { flattenMenu } from './read'
import { refreshDishAvailability } from './availability'
import { InventoryError } from './route'

export const MAX_RESALE_ITEMS = 300

const cents = z.number().int().min(0).max(1_000_000_000)

export const resaleInputSchema = z.object({
  locationId: z.string(),
  items: z
    .array(
      z.object({
        menuItemId: z.string().min(1).max(64),
        /** Costo de compra por unidad (para el ítem sin variantes). @storedAs cents */
        unitCostCents: cents.nullish(),
        /** Costo por variante: nombre de variante → centavos. */
        variantCosts: z.record(z.string().max(120), cents).optional(),
      }),
    )
    .min(1)
    .max(MAX_RESALE_ITEMS),
})

export type ResaleInput = z.infer<typeof resaleInputSchema>

export interface ResaleOutcome {
  menuItemId: string
  name: string
  status: 'linked' | 'skipped_has_recipe' | 'skipped_catalog' | 'not_found'
  /** Recetas creadas (1 por ítem sin variantes, o 1 por variante). */
  recipes: number
}

/** Nombre del insumo de mercadería de un ítem o una variante. */
export function resaleSkuName(itemName: string, variantName: string | null): string {
  return (variantName ? `${itemName} · ${variantName}` : itemName).trim().slice(0, 120)
}

/** Busca un insumo por unidad con ese nombre, o lo crea como mercadería. */
async function ensureUnitSku(tenantId: mongoose.Types.ObjectId, name: string, unitCostCents: number | null | undefined): Promise<string> {
  const candidates = [name, `${name} (unidad)`.slice(0, 120)]
  for (const candidate of candidates) {
    const nameKey = normalizeName(candidate)
    const existing = await InventorySKU.findOne({ tenantId, nameKey })
    if (existing) {
      // Un ingrediente que se mide en kg/l no sirve para «1 unidad»: se prueba el nombre siguiente.
      if (existing.canonicalUnit !== 'unit') continue
      let dirty = false
      if (!existing.isActive) {
        existing.isActive = true
        dirty = true
      }
      if (unitCostCents && unitCostCents > 0 && !(existing.lastUnitCostCents > 0)) {
        existing.lastUnitCostCents = unitCostCents
        dirty = true
      }
      if (dirty) await existing.save()
      return String(existing._id)
    }
    try {
      const created = await InventorySKU.create({
        tenantId,
        name: candidate,
        nameKey,
        category: 'other',
        kind: 'merchandise',
        canonicalUnit: 'unit',
        businessImpact: 'medium',
        lastUnitCostCents: unitCostCents && unitCostCents > 0 ? unitCostCents : 0,
      })
      return String(created._id)
    } catch (err) {
      if ((err as { code?: number }).code !== 11000) throw err
      // Carrera con otra alta del mismo nombre: se reintenta la búsqueda.
      const raced = await InventorySKU.findOne({ tenantId, nameKey }).select('_id canonicalUnit').lean<{ _id: unknown; canonicalUnit: string }>()
      if (raced && raced.canonicalUnit === 'unit') return String(raced._id)
    }
  }
  throw InventoryError.conflict(`No se pudo crear el producto «${name}»: ya hay insumos con ese nombre que se miden en kg o litros.`)
}

/**
 * Vincula ítems de la carta como productos de reventa. Idempotente: un ítem
 * que ya tiene receta se informa y no se toca.
 */
export async function markAsResale(
  tenantId: mongoose.Types.ObjectId,
  input: ResaleInput,
  actorId: string,
  assertLocation: (id: unknown) => void,
): Promise<ResaleOutcome[]> {
  if (!mongoose.Types.ObjectId.isValid(input.locationId)) throw InventoryError.validation('locationId inválido')
  assertLocation(input.locationId)
  const locOid = new mongoose.Types.ObjectId(input.locationId)
  const menu = await Menu.findOne({ tenantId, locationId: locOid }).select('categories').lean()
  const byId = new Map(flattenMenu(menu as never).map((it) => [it.menuItemId, it]))
  const current = await loadCurrentRecipes(tenantId, { kind: 'dish', locationId: locOid })

  const out: ResaleOutcome[] = []
  for (const req of input.items) {
    const it = byId.get(req.menuItemId)
    if (!it) {
      out.push({ menuItemId: req.menuItemId, name: '—', status: 'not_found', recipes: 0 })
      continue
    }
    if (it.catalog) {
      out.push({ menuItemId: it.menuItemId, name: it.name, status: 'skipped_catalog', recipes: 0 })
      continue
    }
    if (current.has(dishRecipeKey(input.locationId, it.menuItemId, null))) {
      out.push({ menuItemId: it.menuItemId, name: it.name, status: 'skipped_has_recipe', recipes: 0 })
      continue
    }

    let recipes = 0
    // Cada variante es un producto distinto (otra lata, otro color): su propio stock.
    const variantSku = new Map<string, string>()
    for (const v of it.variants) {
      variantSku.set(v.name, await ensureUnitSku(tenantId, resaleSkuName(it.name, v.name), req.variantCosts?.[v.name] ?? req.unitCostCents ?? null))
    }
    // Base: el ítem sin variantes; con variantes, la primera (la receta base es
    // obligatoria para confirmar variantes, y así no queda un stock que nadie vende).
    const baseSku = it.variants.length > 0 ? variantSku.get(it.variants[0].name)! : await ensureUnitSku(tenantId, resaleSkuName(it.name, null), req.unitCostCents)
    await saveRecipe(
      tenantId,
      { kind: 'dish', locationId: input.locationId, menuItemId: it.menuItemId, variantName: null, name: it.name, items: [{ skuId: baseSku, quantity: 1, unit: 'unit' }] },
      actorId,
      assertLocation,
    )
    recipes++

    for (const v of it.variants) {
      if (current.has(dishRecipeKey(input.locationId, it.menuItemId, v.name))) continue
      const skuId = variantSku.get(v.name)!
      await saveRecipe(
        tenantId,
        { kind: 'dish', locationId: input.locationId, menuItemId: it.menuItemId, variantName: v.name, name: `${it.name} ${v.name}`.slice(0, 160), items: [{ skuId, quantity: 1, unit: 'unit' }] },
        actorId,
        assertLocation,
      )
      recipes++
    }
    await refreshDishAvailability(String(tenantId), input.locationId, it.menuItemId)
    out.push({ menuItemId: it.menuItemId, name: it.name, status: 'linked', recipes })
  }
  return out
}
