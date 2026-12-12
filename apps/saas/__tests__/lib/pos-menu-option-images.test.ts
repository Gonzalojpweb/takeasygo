import { describe, it, expect } from 'vitest'
import { flattenMenu, type RawMenu } from '@takeasygo/business'

/**
 * 11/12/2026 — fotos de las opciones en el POS.
 *
 * La carta online muestra la foto propia de cada opción o, si no tiene, la del
 * registro por nombre de la carta (`optionImageRegistry`). El aplanado del POS
 * las descartaba: el cajero veía los adicionales sin foto.
 */

const TENANT = '64b000000000000000000001'

function menu(registry?: RawMenu['optionImageRegistry']): RawMenu {
  return {
    tenantId: TENANT,
    optionImageRegistry: registry,
    categories: [
      {
        _id: 'cat-1',
        name: 'Platos',
        customizationGroups: [
          {
            _id: 'g-extras',
            name: 'Adicionales',
            type: 'multiple',
            options: [
              { _id: 'o-1', name: 'Queso extra', extraPrice: 50000, imageUrl: 'https://img.test/propia.jpg' },
              { _id: 'o-2', name: 'Cerdo frito', extraPrice: 80000 },
              { _id: 'o-3', name: 'Aguacate', extraPrice: 40000 },
            ],
          },
        ],
        items: [
          {
            _id: 'item-1',
            name: 'Plato de prueba',
            price: 500000,
            variants: [
              {
                name: 'Grande',
                price: 700000,
                customizationGroups: [
                  { _id: 'g-salsa', name: 'Salsa', type: 'single', options: [{ _id: 'o-4', name: 'Picante', extraPrice: 0 }] },
                ],
              },
            ],
            customizationGroups: [
              {
                _id: 'g-base',
                name: 'Base',
                type: 'single',
                options: [
                  { _id: 'o-5', name: 'Clásica', subGroups: [{ name: 'Punto', options: [{ name: 'Tostado', extraPrice: 0 }] }] },
                ],
              },
            ],
          },
        ],
      },
    ],
  } as RawMenu
}

const optionsOf = (r: ReturnType<typeof flattenMenu>, group: string) =>
  r.products[0].modifiers!.find((m) => m.name === group)!.options

describe('fotos de opciones en la carta del POS', () => {
  it('usa la foto propia de la opción', () => {
    const r = flattenMenu(menu())
    expect(optionsOf(r, 'Adicionales')[0].imageUrl).toBe('https://img.test/propia.jpg')
  })

  it('sin foto propia toma la del registro por nombre (objeto o Map, sin distinguir mayúsculas)', () => {
    const asObject = flattenMenu(menu({ 'CERDO FRITO': 'https://img.test/cerdo.jpg' }))
    expect(optionsOf(asObject, 'Adicionales')[1].imageUrl).toBe('https://img.test/cerdo.jpg')

    const asMap = flattenMenu(menu(new Map([['Cerdo frito', 'https://img.test/cerdo2.jpg']])))
    expect(optionsOf(asMap, 'Adicionales')[1].imageUrl).toBe('https://img.test/cerdo2.jpg')
  })

  it('la foto propia gana al registro', () => {
    const r = flattenMenu(menu({ 'Queso extra': 'https://img.test/registro.jpg' }))
    expect(optionsOf(r, 'Adicionales')[0].imageUrl).toBe('https://img.test/propia.jpg')
  })

  it('sin foto en ningún lado no agrega el campo', () => {
    const r = flattenMenu(menu({ 'Otra cosa': 'https://img.test/x.jpg' }))
    expect('imageUrl' in optionsOf(r, 'Adicionales')[2]).toBe(false)
  })

  it('llega también a subgrupos de opciones y a grupos de variantes', () => {
    const r = flattenMenu(menu({ Tostado: 'https://img.test/tostado.jpg', Picante: 'https://img.test/picante.jpg' }))
    const base = optionsOf(r, 'Base')[0]
    expect(base.subGroups![0].options[0].imageUrl).toBe('https://img.test/tostado.jpg')
    const variant = r.products[0].modifiers!.find((m) => m.name === 'Variante')!.options[0]
    expect(variant.subGroups![0].options[0].imageUrl).toBe('https://img.test/picante.jpg')
  })
})
