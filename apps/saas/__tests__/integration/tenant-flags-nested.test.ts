// ============================================================================
// tenant-flags-nested.test.ts — flags con punto en la clave (06/12/2026)
// ============================================================================
// El botón de Inventario V3 guardaba 'inventory.v3' con $set por ruta y Mongo
// lo dejaba anidado ({ inventory: { v3 } }); isFlagEnabled no lo encontraba.
// Ahora: se lee también la forma vieja, el botón guarda plano y limpia la
// vieja, y no se pisan las otras flags. Datos ficticios.
// ============================================================================

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import './setup'

vi.mock('@/lib/mongoose', () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }))

import Tenant from '@/models/Tenant'
import { auth } from '@/lib/auth'
import { FLAGS, getFlagMode, isFlagEnabled, readFlagValue } from '@/lib/feature-flags'
import { setTenantFlag, withoutNestedFlag } from '@/lib/feature-flags-server'
import { POST as toggleV3 } from '@/app/api/[tenant]/inventory/toggle-v3/route'

let n = 0
let tenant: any

beforeEach(async () => {
  vi.clearAllMocks()
  n++
  tenant = await Tenant.create({ slug: `resto-flags-${n}`, name: 'Resto', isActive: true, status: 'active', plan: 'full' })
})

describe('lectura de flags', () => {
  it('lee la clave plana y también la forma anidada heredada', () => {
    expect(isFlagEnabled({ flags: { 'inventory.v3': true } }, FLAGS.INVENTORY_V3)).toBe(true)
    expect(isFlagEnabled({ flags: { inventory: { v3: true } } as never }, FLAGS.INVENTORY_V3)).toBe(true)
    expect(getFlagMode({ flags: { multisede: { strictLocationId: 'log' } } as never }, FLAGS.STRICT_LOCATION_ID)).toBe('log')
  })

  it('si están las dos, manda la plana', () => {
    expect(readFlagValue({ flags: { 'inventory.v3': false, inventory: { v3: true } } as never }, FLAGS.INVENTORY_V3)).toBe(false)
  })

  it('un objeto no es un valor de flag', () => {
    expect(readFlagValue({ flags: { inventory: { v3: { raro: 1 } } } as never }, FLAGS.INVENTORY_V3)).toBeUndefined()
    expect(isFlagEnabled({ flags: {} }, FLAGS.INVENTORY_V3)).toBe(false)
  })

  it('limpiar la forma vieja conserva las hermanas', () => {
    expect(withoutNestedFlag({ inventory: { v3: true, otra: 1 }, x: 1 }, 'inventory.v3')).toEqual({ inventory: { otra: 1 }, x: 1 })
    expect(withoutNestedFlag({ inventory: { v3: true } }, 'inventory.v3')).toEqual({})
  })
})

describe('escritura de flags', () => {
  it('setTenantFlag guarda plano, limpia la forma vieja y no toca las demás', async () => {
    await Tenant.collection.updateOne({ _id: tenant._id }, { $set: { flags: { inventory: { v3: true }, 'storefront.tienda': true } } })
    const next = await setTenantFlag(tenant._id, FLAGS.INVENTORY_V3, false)
    expect(next).toEqual({ 'storefront.tienda': true, 'inventory.v3': false })
    const doc = await Tenant.collection.findOne({ _id: tenant._id }) as any
    expect(doc.flags).toEqual({ 'storefront.tienda': true, 'inventory.v3': false })
  })

  it('el botón de Inventario V3 guarda la flag plana y la app la reconoce', async () => {
    await Tenant.collection.updateOne({ _id: tenant._id }, { $set: { flags: { inventory: { v3: false }, 'config.layers': true } } })
    vi.mocked(auth).mockResolvedValue({ user: { id: 'adm', role: 'admin', tenantId: tenant._id.toString(), assignedLocations: [] }, expires: '' } as any)
    const res = await toggleV3(
      new NextRequest(`http://localhost/api/${tenant.slug}/inventory/toggle-v3`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: true }) }),
      { params: Promise.resolve({ tenant: tenant.slug }) },
    )
    expect(res.status).toBe(200)
    const doc = await Tenant.collection.findOne({ _id: tenant._id }) as any
    expect(doc.flags).toEqual({ 'config.layers': true, 'inventory.v3': true })
    expect(isFlagEnabled(doc, FLAGS.INVENTORY_V3)).toBe(true)
  })
})
