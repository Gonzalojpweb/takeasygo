// ============================================================================
// Plantillas comerciales de la tienda pública (multi-rubro, etapa 2)
// ============================================================================
// Informe 21/11/2026, §2.4: la experiencia visual representa el tipo de
// comercio. Una hamburguesería no se ve como una tienda de celulares.
//
// Cada plantilla define textos y comportamiento de la tienda, sobre el mismo
// núcleo de venta (carta proyectada, carrito, checkout, POS):
//   · gastronomia: lo de siempre (carta, platos, menú de salón).
//   · retail:      tienda con catálogo en grilla, marca y «desde $» con variantes.
//   · tecnologia:  como retail + ficha técnica (marca, modelo, especificaciones).
//   · servicios:   lista de servicios y tarifas, «Contratar».
// Agregar una plantilla = una entrada acá (+ su id en lib/verticals).
//
// Módulo puro: lo usan server components y componentes de cliente.
// ============================================================================

import { resolveStorefrontTemplate, type StorefrontTemplateId, type VerticalTenant } from '@/lib/verticals'
import { FLAGS, isFlagEnabled } from '@/lib/feature-flags'

/**
 * Experiencia de la tienda pública (05/12/2026):
 *   · carta:  categorías en orden de arriba a abajo (gastronomía, lo de siempre).
 *   · tienda: buscador, categorías como filtros, grilla de productos y ficha.
 * La tienda se enciende por comercio (FLAGS.STOREFRONT_SHOP) mientras se
 * prueba; sin el interruptor, un comercio con plantilla de tienda sigue con la
 * carta y los textos de su plantilla, como hasta ahora.
 */
export type StorefrontExperience = 'carta' | 'tienda'

export interface StorefrontPreset {
  id: StorefrontTemplateId
  /** Experiencia que propone la plantilla (la tienda requiere el interruptor). */
  experience: StorefrontExperience
  /** Tienda: textos del buscador y de los filtros. */
  searchPlaceholder: string
  /** Nombre del conjunto de lo que se vende («Productos», «Servicios»). */
  itemsLabel: string
  /** Acción principal de la portada (pedir / comprar / contratar). */
  orderTitle: string
  orderSubtitle: { withDelivery: string; pickupOnly: string }
  /** Acción «ver sin pedir» (menú de salón / catálogo). */
  browseTitle: string
  browseSubtitle: string
  /** Formato por defecto de las categorías del catálogo comercial. */
  catalogLayout: 'list' | 'grid'
  /** Mostrar la marca arriba del nombre en las tarjetas. */
  showBrand: boolean
  /** Mostrar ficha técnica (marca, modelo, especificaciones) en el detalle. */
  showSpecs: boolean
  /** «Desde $» cuando el producto tiene variantes con distintos precios. */
  showFromPrice: boolean
  /** Ícono genérico cuando el ítem no tiene foto. */
  fallbackIcon: 'dish' | 'product' | 'service'
  /** Etiqueta del botón de agregar en el detalle. */
  addLabel: string
  /** Título de la ficha técnica. */
  specsTitle: string
}

const PRESETS: Record<StorefrontTemplateId, StorefrontPreset> = {
  gastronomia: {
    id: 'gastronomia',
    experience: 'carta',
    searchPlaceholder: 'Buscar en la carta',
    itemsLabel: 'Platos',
    orderTitle: 'Hacé tu pedido',
    orderSubtitle: { withDelivery: 'Take away y delivery', pickupOnly: 'Pedí y retirá sin esperar' },
    browseTitle: 'Menú',
    browseSubtitle: 'Platos, postres y bebidas',
    catalogLayout: 'list',
    showBrand: false,
    showSpecs: false,
    showFromPrice: false,
    fallbackIcon: 'dish',
    addLabel: 'Agregar',
    specsTitle: 'Detalles',
  },
  retail: {
    id: 'retail',
    experience: 'tienda',
    searchPlaceholder: 'Buscar productos',
    itemsLabel: 'Productos',
    orderTitle: 'Comprá online',
    orderSubtitle: { withDelivery: 'Retirá en el local o recibilo en tu casa', pickupOnly: 'Comprá y retirá en el local' },
    browseTitle: 'Catálogo',
    browseSubtitle: 'Todos nuestros productos',
    catalogLayout: 'grid',
    showBrand: true,
    showSpecs: true,
    showFromPrice: true,
    fallbackIcon: 'product',
    addLabel: 'Agregar al carrito',
    specsTitle: 'Características',
  },
  tecnologia: {
    id: 'tecnologia',
    experience: 'tienda',
    searchPlaceholder: 'Buscar por producto, marca o modelo',
    itemsLabel: 'Productos',
    orderTitle: 'Comprá online',
    orderSubtitle: { withDelivery: 'Retirá en el local o recibilo en tu casa', pickupOnly: 'Comprá y retirá en el local' },
    browseTitle: 'Catálogo',
    browseSubtitle: 'Equipos, accesorios y repuestos',
    catalogLayout: 'grid',
    showBrand: true,
    showSpecs: true,
    showFromPrice: true,
    fallbackIcon: 'product',
    addLabel: 'Agregar al carrito',
    specsTitle: 'Especificaciones',
  },
  servicios: {
    id: 'servicios',
    experience: 'tienda',
    searchPlaceholder: 'Buscar servicios',
    itemsLabel: 'Servicios',
    orderTitle: 'Contratá online',
    orderSubtitle: { withDelivery: 'Elegí el servicio y coordinamos', pickupOnly: 'Elegí el servicio y coordinamos' },
    browseTitle: 'Servicios',
    browseSubtitle: 'Servicios y tarifas',
    catalogLayout: 'list',
    showBrand: false,
    showSpecs: true,
    showFromPrice: true,
    fallbackIcon: 'service',
    addLabel: 'Contratar',
    specsTitle: 'Condiciones',
  },
}

export function getStorefrontPreset(id: StorefrontTemplateId): StorefrontPreset {
  return PRESETS[id] ?? PRESETS.gastronomia
}

/** Preset de la tienda de un comercio (plantilla elegida o la de su rubro). */
export function storefrontPresetFor(tenant: VerticalTenant | null | undefined): StorefrontPreset {
  return getStorefrontPreset(resolveStorefrontTemplate(tenant))
}

type ShopTenant = VerticalTenant & { flags?: Record<string, unknown> | null }

/**
 * ¿El comercio muestra la experiencia de tienda? Solo si su plantilla es de
 * tienda Y el superadmin le encendió la tienda. Los restaurantes (plantilla
 * gastronomía) nunca: su carta no cambia.
 */
export function isShopStorefront(tenant: ShopTenant | null | undefined): boolean {
  if (!tenant) return false
  if (storefrontPresetFor(tenant).experience !== 'tienda') return false
  return isFlagEnabled(tenant as { flags?: Record<string, boolean | string | number | null | undefined> | null }, FLAGS.STOREFRONT_SHOP)
}

/** Segmento público de la tienda: /<comercio>/tienda o /<comercio>/menu. */
export type StorefrontBase = 'menu' | 'tienda'

export function storefrontBaseFor(tenant: ShopTenant | null | undefined): StorefrontBase {
  return isShopStorefront(tenant) ? 'tienda' : 'menu'
}

/**
 * Formato de una categoría del catálogo comercial: el que eligió el comercio
 * en la categoría, o el de la plantilla. Las categorías de la carta no cambian.
 */
export function catalogCategoryDefaultsToGrid(category: { catalogCategory?: boolean } | null | undefined, preset: StorefrontPreset): boolean {
  return Boolean(category?.catalogCategory) && preset.catalogLayout === 'grid'
}
