// ============================================================================
// Búsqueda compartida (06/12/2026): criterios de aceptación del dueño y reglas
// de orden, errores de tipeo, códigos, resaltado, servidor y teclado.
// Datos ficticios.
// ============================================================================

import { describe, it, expect } from 'vitest'
import {
  comboboxKey, editDistance, filterBySearch, highlightRanges, matchesSearch, normalizeSearch,
  normalizeSearchCode, prepareSearch, runSearch, searchItems, searchRegexSources, typoBudget,
} from '@takeasygo/business'

const carta = [
  { id: 1, name: 'Milanesa napolitana', category: 'Platos', sold: 10 },
  { id: 2, name: 'Pizza muzzarella', category: 'Pizzas', sold: 50 },
  { id: 3, name: 'Pizza napolitana', category: 'Pizzas', sold: 30 },
  { id: 4, name: 'Empanada de carne', category: 'Empanadas', sold: 5 },
  { id: 5, name: 'Pan de campo', category: 'Panadería', sold: 1 },
  { id: 6, name: 'Agua sin gas', category: 'Bebidas', sold: 7, code: 'AGU-500' },
]
const fields = (p: typeof carta[number]) => [p.name, { text: p.category, weight: 0.6 }, { text: p.code, code: true }]
const ids = (q: string, opts = {}) => searchItems(carta, q, fields, opts).map(p => p.id)

describe('criterio de aceptación: tildes, mayúsculas y errores de tipeo', () => {
  it('«milaneza», «MILANESA» y «milanésa» encuentran lo mismo', () => {
    expect(ids('milaneza')).toEqual([1])
    expect(ids('MILANESA')).toEqual([1])
    expect(ids('milanésa')).toEqual([1])
  })

  it('normaliza sin tildes, signos ni espacios de más', () => {
    expect(normalizeSearch('  Ñoquis  CASEROS!! ')).toBe('noquis caseros')
    expect(normalizeSearchCode('fun-neg 01')).toBe('funneg01')
  })
})

describe('palabras y orden', () => {
  it('todas las palabras, en cualquier orden («pizza muza» con error de tipeo)', () => {
    expect(ids('napolitana pizza')).toEqual([3])
    expect(ids('pizza muza')).toEqual([2])
  })

  it('empieza con > alguna palabra empieza con > contiene', () => {
    // «pan»: «Pan de campo» (empieza) antes que «Empanada» (contiene)
    expect(ids('pan')).toEqual([5, 4])
    // «napo»: las dos napolitanas por palabra; desempate por orden original
    expect(ids('napo')).toEqual([1, 3])
  })

  it('desempate configurable (más vendidos)', () => {
    expect(ids('pizza', { tieBreak: (a: any, b: any) => b.sold - a.sold })).toEqual([2, 3])
  })

  it('código exacto gana a todo; el código también se encuentra con guiones o espacios', () => {
    expect(ids('agu 500')).toEqual([6])
    const hits = runSearch(prepareSearch(carta, fields), 'AGU-500')
    expect(hits[0]).toMatchObject({ tier: 'code' })
  })

  it('los errores de tipeo solo entran si no hay resultados exactos (sin ruido)', () => {
    // «pana» existe tal cual en «Panadería»/«Empanada»: no trae nada por error de tipeo
    expect(ids('pana')).toEqual([5, 4])
    expect(ids('pizz', { fuzzy: false })).toEqual([2, 3])
    expect(ids('xyzw')).toEqual([])
    expect(ids('')).toEqual([])
  })

  it('palabras cortas no toleran errores (evita falsos positivos)', () => {
    expect(typoBudget(3)).toBe(0)
    expect(typoBudget(5)).toBe(1)
    expect(typoBudget(9)).toBe(2)
    expect(ids('pam')).toEqual([])
  })

  it('palabra a medio escribir con error: «milanez»; error en la primera letra: «nilanesa»', () => {
    expect(ids('milanez')).toEqual([1])
    expect(ids('nilanesa')).toEqual([1])
    expect(ids('imlanesa')).toEqual([1])
  })

  it('distancia con transposición y corte', () => {
    expect(editDistance('milanesa', 'milaensa', 2)).toBe(1)
    expect(editDistance('abc', 'xyzabc', 1)).toBe(2)
  })
})

describe('listados y decisiones de a uno', () => {
  it('filterBySearch no reordena y con búsqueda vacía devuelve todo', () => {
    expect(filterBySearch(carta, 'napolitana', fields).map(p => p.id)).toEqual([1, 3])
    expect(filterBySearch(carta, '  ', fields)).toHaveLength(carta.length)
  })

  it('matchesSearch: sin errores de tipeo', () => {
    expect(matchesSearch(['Café con leche'], 'cafe leche')).toBe(true)
    expect(matchesSearch(['Café con leche'], 'cafr')).toBe(false)
  })
})

describe('resaltado', () => {
  it('marca el texto original aunque tenga tildes', () => {
    expect(highlightRanges('Milanésa napolitana', 'milanesa')).toEqual([[0, 8]])
    expect(highlightRanges('Pizza Napolitana', 'napo piz')).toEqual([[0, 3], [6, 10]])
    expect(highlightRanges('Agua', '')).toEqual([])
  })
})

describe('servidor', () => {
  it('una expresión por palabra que ignora tildes', () => {
    const [re] = searchRegexSources('MILANESA')
    const r = new RegExp(re, 'i')
    expect(r.test('Milanésa')).toBe(true)
    expect(r.test('milanesa')).toBe(true)
    expect(searchRegexSources('pizza muza')).toHaveLength(2)
    // signos y caracteres especiales no llegan a la expresión
    expect(searchRegexSources('a.*(b)')).toEqual(['[aáàâäã]', 'b'])
  })
})

describe('teclado del autocompletado', () => {
  const s = (over = {}) => ({ open: true, active: 0, count: 3, hasQuery: true, ...over })

  it('flechas mueven y abren; Enter elige', () => {
    expect(comboboxKey(s({ open: false, active: -1 }), 'ArrowDown').state).toMatchObject({ open: true, active: 0 })
    expect(comboboxKey(s({ active: 2 }), 'ArrowDown').state.active).toBe(0)
    expect(comboboxKey(s({ active: 0 }), 'ArrowUp').state.active).toBe(2)
    expect(comboboxKey(s({ active: 1 }), 'Enter')).toMatchObject({ effect: 'select', handled: true })
    expect(comboboxKey(s({ open: false }), 'Enter').handled).toBe(false)
  })

  it('Esc: cierra la lista, después borra, y recién después deja pasar (diálogo)', () => {
    expect(comboboxKey(s(), 'Escape')).toMatchObject({ effect: 'close', handled: true })
    expect(comboboxKey(s({ open: false }), 'Escape')).toMatchObject({ effect: 'clear', handled: true })
    expect(comboboxKey(s({ open: false, hasQuery: false }), 'Escape').handled).toBe(false)
  })
})

describe('velocidad', () => {
  it('3.000 ítems: cada búsqueda en pocos milisegundos', () => {
    const big = Array.from({ length: 3000 }, (_, i) => ({ id: i, name: `Producto ${i} ${['milanesa', 'pizza', 'empanada', 'agua'][i % 4]}`, category: 'Varios', sold: i }))
    const prepared = prepareSearch(big, (p) => [p.name, p.category])
    runSearch(prepared, 'calentamiento') // primera pasada (JIT)
    const t0 = performance.now()
    for (const q of ['mila', 'pizza muz', 'milaneza', 'producto 2999']) runSearch(prepared, q, { limit: 20 })
    const per = (performance.now() - t0) / 4
    expect(per).toBeLessThan(50)
  })
})
