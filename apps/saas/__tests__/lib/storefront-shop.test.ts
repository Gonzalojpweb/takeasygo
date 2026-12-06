// ============================================================================
// Tienda (05/12/2026): experiencia por plantilla + interruptor, link /tienda
// y buscador. Datos ficticios.
// ============================================================================

import { describe, it, expect } from 'vitest'
import { getStorefrontPreset, isShopStorefront, storefrontBaseFor } from '@/lib/storefront/templates'
import { menuHref, qrPromoMenuPath, tiendaToMenuPath } from '@/lib/menu/location-ref'
import { itemMatchesTokens, normalizeSearchText, searchShopItems, searchTokens } from '@/lib/storefront/search'

const ON = { 'storefront.tienda': true }

describe('experiencia de la tienda', () => {
  it('gastronomía es carta; retail, tecnología y servicios proponen tienda', () => {
    expect(getStorefrontPreset('gastronomia').experience).toBe('carta')
    expect(getStorefrontPreset('retail').experience).toBe('tienda')
    expect(getStorefrontPreset('tecnologia').experience).toBe('tienda')
    expect(getStorefrontPreset('servicios').experience).toBe('tienda')
  })

  it('la tienda requiere plantilla de tienda Y el interruptor', () => {
    expect(isShopStorefront({ vertical: 'kiosco', storefrontTemplate: 'retail' })).toBe(false)
    expect(isShopStorefront({ vertical: 'kiosco', storefrontTemplate: 'retail', flags: ON })).toBe(true)
    expect(isShopStorefront({ vertical: 'servicios', flags: ON })).toBe(true)
  })

  it('un restaurante nunca ve la tienda, aunque tenga el interruptor', () => {
    expect(isShopStorefront({ vertical: 'gastronomia', flags: ON })).toBe(false)
    expect(isShopStorefront({ flags: ON })).toBe(false) // sin rubro = gastronomía
    expect(isShopStorefront(null)).toBe(false)
    expect(storefrontBaseFor({ vertical: 'gastronomia', flags: ON })).toBe('menu')
  })

  it('el link público pasa a /tienda solo con la tienda encendida', () => {
    expect(storefrontBaseFor({ vertical: 'retail' })).toBe('menu')
    expect(storefrontBaseFor({ vertical: 'retail', flags: ON })).toBe('tienda')
  })
})

describe('link /tienda', () => {
  it('menuHref arma /tienda cuando se le pide (y /menu por defecto)', () => {
    expect(menuHref('acme', { slug: 'centro' })).toBe('/acme/menu/centro')
    expect(menuHref('acme', { slug: 'centro' }, 'takeaway/checkout', 'tienda')).toBe('/acme/tienda/centro/takeaway/checkout')
  })

  it('el proxy traduce /tienda a las páginas de /menu', () => {
    expect(tiendaToMenuPath('/acme/tienda')).toBe('/acme/menu')
    expect(tiendaToMenuPath('/acme/tienda/centro/takeaway')).toBe('/acme/menu/centro/takeaway')
    expect(tiendaToMenuPath('/acme/menu/centro')).toBeNull()
    expect(tiendaToMenuPath('/acme/admin/tienda')).toBeNull()
    expect(tiendaToMenuPath('/')).toBeNull()
  })

  it('la campaña QR también se muestra en /tienda', () => {
    expect(qrPromoMenuPath('/acme/tienda/centro')).toEqual({ show: true, locationRef: 'centro' })
    expect(qrPromoMenuPath('/acme/tienda/centro/takeaway')).toEqual({ show: true, locationRef: 'centro' })
    expect(qrPromoMenuPath('/acme/tienda/centro/dine-in').show).toBe(false)
  })
})

describe('buscador de la tienda', () => {
  const funda = {
    _id: 'i1',
    name: 'Funda de silicona',
    description: 'Para iPhone 15',
    isAvailable: true,
    catalogLink: { productId: 'p1', brand: 'Acmé', model: 'S-15', variantCodes: [{ name: 'Negra', code: 'FUN-NEG', barcode: '7790000000011' }] },
  }
  const cafe = { _id: 'i2', name: 'Café molido', isAvailable: true }
  const agotado = { _id: 'i3', name: 'Funda rígida', isAvailable: false }
  const categories = [
    { _id: 'c1', name: 'Fundas', items: [funda, agotado] },
    { _id: 'c2', name: 'Almacén', items: [], subcategories: [{ _id: 's1', name: 'Cafetería', sortOrder: 1, items: [cafe] }] },
  ]
  const visible = (it: any) => it.isAvailable !== false

  it('normaliza sin acentos ni mayúsculas', () => {
    expect(normalizeSearchText('  Café  MOLIDO ')).toBe('cafe molido')
    expect(searchTokens('Funda  ACME')).toEqual(['funda', 'acme'])
  })

  it('todas las palabras, en cualquier campo (marca, código, código de barras, categoría)', () => {
    expect(itemMatchesTokens(funda, ['funda', 'acme'])).toBe(true)
    expect(itemMatchesTokens(funda, ['fun-neg'])).toBe(true)
    expect(itemMatchesTokens(funda, ['7790000000011'])).toBe(true)
    expect(itemMatchesTokens(funda, ['funda', 'samsung'])).toBe(false)
    expect(itemMatchesTokens(cafe, ['cafeteria'], 'Almacén', 'Cafetería')).toBe(true)
  })

  it('devuelve solo lo visible, con su categoría y subcategoría', () => {
    const hits = searchShopItems(categories, 'funda', visible)
    expect(hits.map(h => h.item._id)).toEqual(['i1'])
    const cafeHits = searchShopItems(categories, 'cafe', visible)
    expect(cafeHits).toHaveLength(1)
    expect(cafeHits[0].category._id).toBe('c2')
    expect(cafeHits[0].subcategoryId).toBe('s1')
  })

  it('sin palabras no hay resultados (se muestra la tienda completa)', () => {
    expect(searchShopItems(categories, '   ', visible)).toEqual([])
  })
})
