// ============================================================================
// search-server.test.ts — búsqueda en el servidor (06/12/2026)
// ============================================================================
// Socios del Club: todas las palabras, sin tildes ni mayúsculas, en cualquier
// orden; y NUNCA devuelve socios de otro comercio. Datos ficticios.
// ============================================================================

import { describe, it, expect, beforeEach, vi } from 'vitest'
import mongoose from 'mongoose'
import { NextRequest } from 'next/server'
import './setup'

vi.mock('@/lib/mongoose', () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }))

import Tenant from '@/models/Tenant'
import LoyaltyMember from '@/models/LoyaltyMember'
import { auth } from '@/lib/auth'
import { GET as listMembers } from '@/app/api/[tenant]/loyalty/members/route'
import { mongoSearchFilter } from '@/lib/search/server'

let a: any
let b: any
let n = 0

async function member(t: any, name: string, email = '') {
  return LoyaltyMember.collection.insertOne({
    tenantId: t._id, locationId: null, name, email, status: 'active',
    loyalty: { points: 0 }, wallet: { publicId: new mongoose.Types.ObjectId().toString() },
    createdAt: new Date(), updatedAt: new Date(),
  })
}
const search = async (t: any, q: string) => {
  vi.mocked(auth).mockResolvedValue({ user: { id: 'adm', role: 'admin', tenantId: t._id.toString(), assignedLocations: [] }, expires: '' } as any)
  const res = await listMembers(
    new NextRequest(`http://localhost/api/${t.slug}/loyalty/members?search=${encodeURIComponent(q)}`),
    { params: Promise.resolve({ tenant: t.slug }) },
  )
  expect(res.status).toBe(200)
  return ((await res.json()).members ?? []).map((m: any) => m.name).sort()
}

beforeEach(async () => {
  vi.clearAllMocks()
  n++
  a = await Tenant.create({ slug: `comercio-a-${n}`, name: 'Comercio A', isActive: true, status: 'active', plan: 'full' })
  b = await Tenant.create({ slug: `comercio-b-${n}`, name: 'Comercio B', isActive: true, status: 'active', plan: 'full' })
  await member(a, 'José Pérez', 'jose@example.com')
  await member(a, 'María Núñez')
  await member(a, 'Ana Gómez')
  await member(b, 'José Pérez', 'otro@example.com')
})

describe('socios del Club — búsqueda en el servidor', () => {
  it('sin tildes ni mayúsculas: «jose perez», «JOSÉ» y «perez jose» encuentran lo mismo', async () => {
    expect(await search(a, 'jose perez')).toEqual(['José Pérez'])
    expect(await search(a, 'JOSÉ')).toEqual(['José Pérez'])
    expect(await search(a, 'perez jose')).toEqual(['José Pérez'])
    expect(await search(a, 'nunez')).toEqual(['María Núñez'])
  })

  it('nunca devuelve socios de otro comercio', async () => {
    expect(await search(a, 'jose')).toEqual(['José Pérez'])
    expect(await search(b, 'jose')).toEqual(['José Pérez'])
    expect(await search(b, 'maria')).toEqual([])
    expect(await search(b, 'example')).toEqual(['José Pérez'])
  })

  it('caracteres especiales no rompen la consulta (los signos se ignoran)', async () => {
    expect(await search(a, '.*')).toHaveLength(3) // sin palabras = sin filtro
    expect(await search(a, 'jo(se')).toEqual(['José Pérez']) // = «jo se»
    expect(await search(a, 'xq[z')).toEqual([])
  })
})

describe('filtro de servidor', () => {
  it('una condición por palabra, cada una en alguno de los campos', () => {
    const f = mongoSearchFilter('Jose perez', ['name', 'email'])!
    expect(f.$and).toHaveLength(2)
    expect(f.$and[0].$or.map(o => Object.keys(o)[0])).toEqual(['name', 'email'])
    expect(mongoSearchFilter('   ', ['name'])).toBeNull()
  })
})
