import mongoose from 'mongoose'
import Menu from '@/models/Menu'
import { isAvailableNow, type AvailabilitySlot } from '@/lib/availability'

// ============================================================================
// Qué entrega un premio del Club (10/12/2026)
// ============================================================================
// Un premio (StoreItem) puede entregar un plato o producto de la carta
// (`delivers`). Con eso:
//   · la línea «CANJE» del pedido lleva ese producto → el inventario descuenta
//     su receta o su mercadería por el camino de siempre (lib/inventory/sales);
//   · si el producto no está disponible en la sede, el premio no se ofrece.
// La carta es por sede: se busca el id en la carta de la sede y, si no está
// (carta copiada con otros ids), por nombre. Sin `delivers` = nada físico.
// ============================================================================

export interface RewardDeliversInput {
  menuItemId?: unknown
  menuItemName?: string | null
  variantName?: string | null
  quantity?: number | null
}

interface MenuItemLike {
  _id?: unknown
  name?: string
  isAvailable?: boolean
  pausedReason?: string | null
  availabilityMode?: 'always' | 'scheduled'
  availabilitySchedule?: AvailabilitySlot[]
  variants?: Array<{ name: string; price?: number; takeawayPrice?: number; variantId?: string | null }>
  disabledVariantNames?: string[]
  imageUrl?: string
}

interface MenuGroupLike {
  name?: string
  isAvailable?: boolean
  printRole?: 'kitchen' | 'bar' | 'both'
  availabilityMode?: 'always' | 'scheduled'
  availabilitySchedule?: AvailabilitySlot[]
  items?: MenuItemLike[]
  subcategories?: MenuGroupLike[]
}

export interface MenuLike {
  categories?: MenuGroupLike[]
}

export interface FoundMenuItem {
  item: MenuItemLike
  category: MenuGroupLike
  subcategory: MenuGroupLike | null
}

/** Producto de la carta que entrega el premio, ya resuelto en la carta de la sede. */
export interface ResolvedRewardDelivery {
  menuItemId: string
  name: string
  categoryName: string
  printRole: 'kitchen' | 'bar' | 'both'
  variant: { name: string; price: number; variantId?: string | null } | null
  quantity: number
  available: boolean
}

export type RewardDeliveryResult =
  | { kind: 'none' }
  | { kind: 'missing' }
  | ({ kind: 'item' } & ResolvedRewardDelivery)

/** ¿El premio entrega algo de la carta? */
export function hasMenuDelivery(delivers: RewardDeliversInput | null | undefined): boolean {
  return Boolean(delivers && (delivers.menuItemId || delivers.menuItemName))
}

function normalize(text: string | null | undefined): string {
  return (text ?? '').trim().toLowerCase()
}

/** Busca el producto en la carta: primero por id, después por nombre. */
export function findMenuItem(menu: MenuLike | null | undefined, delivers: RewardDeliversInput): FoundMenuItem | null {
  if (!menu) return null
  const id = delivers.menuItemId ? String(delivers.menuItemId) : null
  const name = normalize(delivers.menuItemName)
  let byName: FoundMenuItem | null = null
  for (const category of menu.categories ?? []) {
    const groups: Array<{ group: MenuGroupLike; sub: MenuGroupLike | null }> = [
      { group: category, sub: null },
      ...(category.subcategories ?? []).map((sub) => ({ group: sub, sub })),
    ]
    for (const { group, sub } of groups) {
      for (const item of group.items ?? []) {
        if (id && String(item._id) === id) return { item, category, subcategory: sub }
        if (!byName && name && normalize(item.name) === name) byName = { item, category, subcategory: sub }
      }
    }
  }
  return byName
}

/**
 * ¿Se puede entregar hoy? Categoría, subcategoría y producto activos, dentro
 * de su horario, sin pausa (manual o por stock) y con la variante habilitada.
 */
export function isMenuItemAvailable(found: FoundMenuItem, variantName: string | null | undefined): boolean {
  const { item, category, subcategory } = found
  if (category.isAvailable === false || item.isAvailable === false) return false
  if (item.pausedReason) return false
  if (!isAvailableNow(category.availabilityMode, category.availabilitySchedule)) return false
  if (subcategory && !isAvailableNow(subcategory.availabilityMode, subcategory.availabilitySchedule)) return false
  if (!isAvailableNow(item.availabilityMode, item.availabilitySchedule)) return false
  if (variantName) {
    const variant = (item.variants ?? []).find((v) => v.name === variantName)
    if (!variant) return false
    if ((item.disabledVariantNames ?? []).includes(variantName)) return false
  }
  return true
}

/** Resuelve qué entrega el premio en la carta de una sede. */
export function resolveRewardDelivery(
  delivers: RewardDeliversInput | null | undefined,
  menu: MenuLike | null | undefined
): RewardDeliveryResult {
  if (!delivers || !hasMenuDelivery(delivers)) return { kind: 'none' }
  const found = findMenuItem(menu, delivers)
  if (!found || !found.item._id) return { kind: 'missing' }
  const variantName = delivers.variantName?.trim() || null
  const variant = variantName ? (found.item.variants ?? []).find((v) => v.name === variantName) ?? null : null
  const quantity = Math.min(20, Math.max(1, Math.floor(Number(delivers.quantity) || 1)))
  return {
    kind: 'item',
    menuItemId: String(found.item._id),
    name: found.item.name ?? delivers.menuItemName ?? 'Premio',
    categoryName: found.category.name ?? '',
    printRole: found.subcategory?.printRole ?? found.category.printRole ?? 'kitchen',
    variant: variant ? { name: variant.name, price: Number(variant.price) || 0, variantId: variant.variantId ?? null } : null,
    quantity,
    available: isMenuItemAvailable(found, variantName),
  }
}

/** ¿El premio se puede ofrecer en esta carta? (nada físico = siempre). */
export function isRewardOffered(delivers: RewardDeliversInput | null | undefined, menu: MenuLike | null | undefined): boolean {
  const res = resolveRewardDelivery(delivers, menu)
  if (res.kind === 'none') return true
  return res.kind === 'item' && res.available
}

/** Carta activa de la sede (solo lo necesario para resolver premios). */
export async function loadLocationMenu(tenantId: unknown, locationId: unknown): Promise<MenuLike | null> {
  if (!locationId || !mongoose.isValidObjectId(String(locationId))) return null
  return Menu.findOne({ tenantId, locationId, isActive: true })
    .select('categories')
    .lean<MenuLike>()
}

/**
 * Deja solo los premios que se pueden ofrecer en la sede. Sin sede no se
 * filtra (no hay carta contra la cual mirar: el pedido lo vuelve a validar).
 */
export async function filterOfferedRewards<T extends { delivers?: RewardDeliversInput | null }>(
  items: T[],
  tenantId: unknown,
  locationId: unknown
): Promise<T[]> {
  if (!locationId || !items.some((i) => hasMenuDelivery(i.delivers))) return items
  const menu = await loadLocationMenu(tenantId, locationId)
  return items.filter((i) => isRewardOffered(i.delivers, menu))
}

/** Normaliza lo que manda el panel. null = nada físico. Lanza Error con mensaje para el admin. */
export function parseDeliversInput(raw: unknown): { menuItemId: mongoose.Types.ObjectId | null; menuItemName: string | null; variantName: string | null; quantity: number } | null {
  if (raw === null || raw === undefined || raw === '') return null
  if (typeof raw !== 'object') throw new Error('«Qué se entrega» inválido')
  const r = raw as RewardDeliversInput
  const id = r.menuItemId ? String(r.menuItemId) : ''
  if (!id) return null
  if (!mongoose.isValidObjectId(id)) throw new Error('El producto elegido no es válido')
  const name = typeof r.menuItemName === 'string' ? r.menuItemName.trim().slice(0, 200) : ''
  const variantName = typeof r.variantName === 'string' && r.variantName.trim() ? r.variantName.trim().slice(0, 120) : null
  const quantity = Math.floor(Number(r.quantity ?? 1))
  if (!Number.isFinite(quantity) || quantity < 1 || quantity > 20) throw new Error('La cantidad a entregar va de 1 a 20')
  return { menuItemId: new mongoose.Types.ObjectId(id), menuItemName: name || null, variantName, quantity }
}

/**
 * Valida contra las cartas del comercio que el producto exista (en alguna
 * sede, o en la sede del premio). Devuelve el nombre real del producto.
 */
export async function assertDeliversInMenus(
  tenantId: unknown,
  locationId: unknown,
  delivers: NonNullable<ReturnType<typeof parseDeliversInput>>
): Promise<{ menuItemName: string }> {
  const filter: Record<string, unknown> = { tenantId, isActive: true }
  if (locationId) filter.locationId = locationId
  const menus = await Menu.find(filter).select('categories').lean<MenuLike[]>()
  for (const menu of menus) {
    const found = findMenuItem(menu, { menuItemId: delivers.menuItemId })
    if (!found) continue
    if (delivers.variantName && !(found.item.variants ?? []).some((v) => v.name === delivers.variantName)) {
      throw new Error('La variante elegida ya no existe en ese producto')
    }
    return { menuItemName: found.item.name ?? delivers.menuItemName ?? 'Producto' }
  }
  throw new Error('El producto elegido no está en la carta')
}
