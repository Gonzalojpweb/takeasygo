// ============================================================================
// Índice ciego de clientes (06/12/2026): huellas sin datos en claro que
// permiten buscar por comienzo de palabra, final del teléfono y email.
// Datos ficticios.
// ============================================================================

import { describe, it, expect, beforeEach } from 'vitest'

const KEY_A = Buffer.alloc(32, 7).toString('base64')
const KEY_B = Buffer.alloc(32, 9).toString('base64')

beforeEach(() => { process.env.ENCRYPTION_KEY = KEY_A })

async function lib() {
  return import('@/lib/search/blind-index')
}

const cliente = { name: 'José María Pérez', phone: '+54 9 11 5555-1234', email: 'Jose.Perez@Example.com' }

describe('índice ciego', () => {
  it('las huellas no contienen el dato (son hex de 16) y son estables', async () => {
    const { customerSearchTokens } = await lib()
    const t1 = customerSearchTokens(cliente)
    const t2 = customerSearchTokens(cliente)
    expect(t1).toEqual(t2)
    expect(t1.every(t => /^[0-9a-f]{16}$/.test(t))).toBe(true)
    const joined = t1.join(' ')
    for (const plain of ['jose', 'perez', '1234', 'example']) expect(joined).not.toContain(plain)
  })

  it('encuentra por comienzo de palabra, sin tildes ni mayúsculas, en cualquier orden', async () => {
    const { customerSearchTokens, customerQueryTokens } = await lib()
    const stored = new Set(customerSearchTokens(cliente))
    const has = (q: string) => { const t = customerQueryTokens(q); return t.length > 0 && t.every(x => stored.has(x)) }
    expect(has('jose')).toBe(true)
    expect(has('JOSÉ')).toBe(true)
    expect(has('pere')).toBe(true)
    expect(has('perez jose')).toBe(true)
    expect(has('mar')).toBe(true)
    expect(has('ana')).toBe(false)
    expect(has('erez')).toBe(false) // solo comienzos, no «contiene»
  })

  it('teléfono: el final o el número entero, con o sin +54 9', async () => {
    const { customerSearchTokens, customerQueryTokens } = await lib()
    const stored = new Set(customerSearchTokens(cliente))
    const has = (q: string) => { const t = customerQueryTokens(q); return t.length > 0 && t.every(x => stored.has(x)) }
    expect(has('1234')).toBe(true)
    expect(has('5555 1234')).toBe(true)
    expect(has('11 5555-1234')).toBe(true)
    expect(has('+54 9 11 5555 1234')).toBe(true)
    expect(has('jose 1234')).toBe(true) // nombre + final del teléfono
    expect(has('5555')).toBe(false) // el medio del número no
    expect(customerQueryTokens('12')).toEqual([]) // muy corto: nada buscable
  })

  it('email completo o comienzo de la parte local', async () => {
    const { customerSearchTokens, customerQueryTokens } = await lib()
    const stored = new Set(customerSearchTokens(cliente))
    const has = (q: string) => { const t = customerQueryTokens(q); return t.length > 0 && t.every(x => stored.has(x)) }
    expect(has('jose.perez@example.com')).toBe(true)
    expect(has('jose@')).toBe(true)
    expect(has('otra@example.com')).toBe(false)
  })

  it('con otra clave las huellas son otras (sin la clave no se pueden calcular)', async () => {
    const { customerSearchTokens } = await lib()
    const a = customerSearchTokens(cliente)
    process.env.ENCRYPTION_KEY = KEY_B
    const b = customerSearchTokens(cliente)
    expect(a.some(t => b.includes(t))).toBe(false)
  })

  it('filtro de Mongo: $all de las huellas; null si no hay nada buscable', async () => {
    const { customerTokenFilter } = await lib()
    expect(customerTokenFilter('jose perez')?.searchTokens.$all).toHaveLength(2)
    expect(customerTokenFilter('a')).toBeNull()
  })
})
