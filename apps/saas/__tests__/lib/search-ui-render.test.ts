// ============================================================================
// Autocompletado (06/12/2026): los componentes se dibujan sin errores y
// resaltan lo buscado sin importar tildes ni mayúsculas. La lógica (orden,
// errores de tipeo, teclado) está en search-core.test.ts. Datos ficticios.
// ============================================================================

import { describe, it, expect, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next/image', () => ({ default: (props: Record<string, unknown>) => createElement('img', { src: String(props.src ?? ''), alt: String(props.alt ?? '') }) }))

import { Highlight } from '@/components/search/SearchCombobox'
import { StoreSearchBox } from '@/components/storefront/StoreSearchBox'
import { TakeawayItemCard } from '@/components/menu/items/TakeawayItemCard'
import { searchShopItems } from '@/lib/storefront/search'

describe('resaltado', () => {
  it('marca lo buscado en el texto original, con tildes', () => {
    const html = renderToStaticMarkup(createElement(Highlight, { text: 'Milanésa napolitana', query: 'MILANESA' }))
    expect(html).toContain('<mark')
    expect(html).toContain('>Milanésa</mark>')
    expect(html).toContain('napolitana')
  })

  it('sin búsqueda, texto tal cual', () => {
    expect(renderToStaticMarkup(createElement(Highlight, { text: 'Agua', query: '' }))).toBe('<span>Agua</span>')
  })
})

describe('tarjeta de producto', () => {
  const base = {
    layout: 'grid' as const, name: 'Pizza muzzarella', description: '', isVeg: false, tags: [], likesCount: 0,
    price: 1_200_000, clubPrice: null, primary: '#2563EB', borderStyle: '10px', onOpen: () => {}, action: null,
  }
  it('resalta el nombre mientras se busca (carta y tienda)', () => {
    expect(renderToStaticMarkup(createElement(TakeawayItemCard, { ...base, highlight: 'muza' }))).not.toContain('<mark') // «muza» no está tal cual
    expect(renderToStaticMarkup(createElement(TakeawayItemCard, { ...base, highlight: 'pizza' }))).toContain('>Pizza</mark>')
    expect(renderToStaticMarkup(createElement(TakeawayItemCard, { ...base, variant: 'shop', highlight: 'muzz' }))).toContain('<mark')
  })
  it('sin búsqueda no marca nada', () => {
    expect(renderToStaticMarkup(createElement(TakeawayItemCard, base))).not.toContain('<mark')
  })
})

describe('buscador con sugerencias', () => {
  it('se dibuja como combobox accesible (lista cerrada hasta que se enfoca)', () => {
    const categories = [{ _id: 'c1', name: 'Pizzas', items: [{ _id: 'i1', name: 'Pizza muzzarella', price: 1_200_000, isAvailable: true }] }]
    const hits = searchShopItems(categories, 'pizza', () => true)
    const html = renderToStaticMarkup(createElement(StoreSearchBox, {
      value: 'pizza', onChange: () => {}, placeholder: 'Buscar en la carta', hits,
      getName: (i: any) => i.name, getPrice: (i: any) => i.price, onPick: () => {},
      primary: '#C53030', bg: '#fff', text: '#111',
    }))
    expect(html).toContain('role="combobox"')
    expect(html).toContain('aria-autocomplete="list"')
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('placeholder="Buscar en la carta"')
    expect(hits).toHaveLength(1)
  })
})
