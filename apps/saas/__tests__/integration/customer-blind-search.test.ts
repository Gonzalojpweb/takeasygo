// ============================================================================
// customer-blind-search.test.ts — buscar clientes cifrados (06/12/2026)
// ============================================================================
// El cliente que entra por un pedido se guarda cifrado y con huellas; el CRM
// lo encuentra por nombre, final del teléfono o email sin datos en claro, y
// nunca devuelve clientes de otro comercio. La API interna (Sync/POS) exige
// el secreto compartido. Datos ficticios.
// ============================================================================

import { describe, it, expect, beforeEach, vi } from 'vitest'
import mongoose from 'mongoose'
import { NextRequest } from 'next/server'
import './setup'

vi.mock('@/lib/mongoose', () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }))

import Tenant from '@/models/Tenant'
import Consumer from '@/models/Consumer'
import { auth } from '@/lib/auth'
import { hashPhone } from '@/lib/crypto'
import { GET as crmGet } from '@/app/api/[tenant]/crm/customers/route'
import { POST as tokensPost } from '@/app/api/internal/search-tokens/route'

let a: any
let b: any
let n = 0

async function pedido(t: any, name: string, phone: string, email = '') {
  // El setup de integración simula @/lib/consumer: acá se usa el real.
  const { upsertConsumerFromOrder } = await vi.importActual<typeof import('@/lib/consumer')>('@/lib/consumer')
  await upsertConsumerFromOrder({
    name, email, phone, phoneHash: hashPhone(phone), tenantId: t._id,
    total: 1_000_000, createdAt: new Date(), source: 'checkout',
  })
}
async function buscar(t: any, q: string): Promise<number> {
  vi.mocked(auth).mockResolvedValue({ user: { id: 'adm', role: 'admin', tenantId: t._id.toString(), assignedLocations: [] }, expires: '' } as any)
  const res = await crmGet(new NextRequest(`http://localhost/api/${t.slug}/crm/customers?search=${encodeURIComponent(q)}`), { params: Promise.resolve({ tenant: t.slug }) })
  expect(res.status).toBe(200)
  const body = await res.json()
  return (body.consumers ?? body.customers ?? body.items ?? []).length
}

beforeEach(async () => {
  vi.clearAllMocks()
  // Clave AES-256 válida (32 bytes en base64) para cifrar en esta prueba.
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 3).toString('base64')
  n++
  await Consumer.init()
  a = await Tenant.create({ slug: `kiosco-a-${n}`, name: 'A', isActive: true, status: 'active', plan: 'full' })
  b = await Tenant.create({ slug: `kiosco-b-${n}`, name: 'B', isActive: true, status: 'active', plan: 'full' })
  await pedido(a, 'José Pérez', `11 5555-${String(1000 + n).slice(-4)}`, `jose${n}@example.com`)
  await pedido(b, 'Ana Gómez', `11 4444-${String(2000 + n).slice(-4)}`)
})

describe('cliente guardado desde un pedido', () => {
  it('queda cifrado y con huellas (sin nombre ni teléfono en claro)', async () => {
    const doc = await Consumer.collection.findOne({ tenantIds: a._id }) as any
    expect(doc.name).not.toContain('José')
    expect(doc.phone).not.toContain('5555')
    expect(Array.isArray(doc.searchTokens) && doc.searchTokens.length).toBeGreaterThan(5)
    expect(doc.searchTokens.join(' ')).not.toMatch(/jose|perez|5555/)
  })
})

describe('CRM: buscar clientes cifrados', () => {
  it('por nombre (sin tildes, en cualquier orden), final del teléfono y email', async () => {
    expect(await buscar(a, 'jose')).toBe(1)
    expect(await buscar(a, 'PÉREZ jo')).toBe(1)
    expect(await buscar(a, String(1000 + n).slice(-4))).toBe(1)
    expect(await buscar(a, `jose${n}@example.com`)).toBe(1)
    expect(await buscar(a, 'ana')).toBe(0)
  })

  it('nunca devuelve clientes de otro comercio', async () => {
    expect(await buscar(b, 'jose')).toBe(0)
    expect(await buscar(b, 'ana gomez')).toBe(1)
  })
})

describe('API interna de huellas (Sync / POS)', () => {
  const post = (body: unknown, bearer?: string) => tokensPost(new NextRequest('http://localhost/api/internal/search-tokens', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) },
    body: JSON.stringify(body),
  }))

  it('sin el secreto compartido: 401', async () => {
    process.env.INTERNAL_API_SECRET = 'secreto-de-prueba'
    expect((await post({ query: 'jose' })).status).toBe(401)
    expect((await post({ query: 'jose' }, 'otro')).status).toBe(401)
  })

  it('con el secreto: huellas de búsqueda y de clientes', async () => {
    process.env.INTERNAL_API_SECRET = 'secreto-de-prueba'
    const q = await post({ query: 'jose perez' }, 'secreto-de-prueba')
    expect(q.status).toBe(200)
    expect((await q.json()).tokens).toHaveLength(2)
    const c = await post({ customers: [{ name: 'José Pérez', phone: '11 5555 1234' }] }, 'secreto-de-prueba')
    const { tokens } = await c.json()
    expect(tokens[0].length).toBeGreaterThan(5)
  })
})

void mongoose
