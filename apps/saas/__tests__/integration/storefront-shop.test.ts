// ============================================================================
// storefront-shop.test.ts — Tienda de punta a punta (05/12/2026)
// ============================================================================
//   · Superadmin enciende/apaga la tienda (flags['storefront.tienda']) sin
//     pisar otras flags.
//   · Alta rápida de un comercio que no es gastronomía: lo cargado va al
//     catálogo (con variantes e insumos); lo que tiene adicionales queda en la
//     carta. Un restaurante sigue cargando en la carta.
//   · Migración de un comercio existente: simular no escribe; aplicar crea los
//     productos, deja la carta sin lo migrado y la sede muestra los productos.
//     Un ítem con receta de inventario no se toca.
// Datos ficticios.
// ============================================================================

import { describe, it, expect, beforeEach, vi } from 'vitest'
import mongoose from 'mongoose'
import { NextRequest } from 'next/server'
import './setup'

vi.mock('@/lib/mongoose', () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }))

import Tenant from '@/models/Tenant'
import User from '@/models/User'
import Location from '@/models/Location'
import Menu from '@/models/Menu'
import CatalogProduct from '@/models/CatalogProduct'
import InventorySKU from '@/models/InventorySKU'
import InventoryRecipe from '@/models/InventoryRecipe'
import { auth } from '@/lib/auth'
import { SUPERADMIN_DB_FIELDS, superAdminSession } from '../fixtures/superadmin-session'
import { PUT as tenantPut } from '@/app/api/superadmin/tenants/[tenantId]/route'
import { provisionTenant } from '@/lib/provisioning/provision'
import { migrateMenuToCatalog } from '@/lib/catalog/import-menu'
import { isShopStorefront } from '@/lib/storefront/templates'

const actor = { userId: null, name: 'Superadmin Test', email: 'sa@takeasygo.com' }
const deps = { geocode: vi.fn().mockResolvedValue({ lat: -34.6, lng: -58.4 }), sendInvite: vi.fn().mockResolvedValue(undefined), appUrl: 'https://app.test' }
let n = 0

async function signInSuperAdmin() {
  const sa = await User.create({ name: 'SA', email: `sa-${Math.random().toString(36).slice(2, 8)}@t.test`, password: 'x'.repeat(20), phone: `+54911${Math.floor(Math.random() * 1e8)}`, tenantId: null, ...SUPERADMIN_DB_FIELDS })
  vi.mocked(auth).mockResolvedValue(superAdminSession(String(sa._id)) as any)
}
const put = (body: unknown) => new NextRequest('http://localhost/api/superadmin/tenants/x', { method: 'PUT', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })

beforeEach(async () => {
  vi.clearAllMocks()
  deps.geocode.mockResolvedValue({ lat: -34.6, lng: -58.4 })
  await CatalogProduct.init()
  await InventorySKU.init()
})

describe('superadmin: interruptor de la tienda', () => {
  it('lo enciende y lo apaga sin tocar las otras flags', async () => {
    await signInSuperAdmin()
    const t = await Tenant.create({ name: 'Kiosco Uno', slug: `kiosco-uno-${++n}`, plan: 'full', isActive: true, status: 'active', vertical: 'kiosco', storefrontTemplate: 'retail' })
    await Tenant.collection.updateOne({ _id: t._id }, { $set: { flags: { 'inventory.v3': true } } })
    const sel = { vertical: 'kiosco', storefrontTemplate: 'retail', modules: ['catalog', 'inventory', 'delivery', 'takeaway'] }

    let res = await tenantPut(put({ verticalSelection: { ...sel, shopEnabled: true } }), { params: Promise.resolve({ tenantId: String(t._id) }) })
    expect(res.status).toBe(200)
    let doc = await Tenant.collection.findOne({ _id: t._id }) as any
    expect(doc.flags).toEqual({ 'inventory.v3': true, 'storefront.tienda': true })
    expect(isShopStorefront(doc)).toBe(true)

    res = await tenantPut(put({ verticalSelection: { ...sel, shopEnabled: false } }), { params: Promise.resolve({ tenantId: String(t._id) }) })
    expect(res.status).toBe(200)
    doc = await Tenant.collection.findOne({ _id: t._id }) as any
    expect(doc.flags).toEqual({ 'inventory.v3': true, 'storefront.tienda': false })
    expect(isShopStorefront(doc)).toBe(false)
  })

  it('sin shopEnabled en el envío no toca la flag', async () => {
    await signInSuperAdmin()
    const t = await Tenant.create({ name: 'Kiosco Dos', slug: `kiosco-dos-${++n}`, plan: 'full', isActive: true, status: 'active', vertical: 'kiosco' })
    await Tenant.collection.updateOne({ _id: t._id }, { $set: { flags: { 'storefront.tienda': true } } })
    const res = await tenantPut(put({ verticalSelection: { vertical: 'kiosco', storefrontTemplate: 'retail' } }), { params: Promise.resolve({ tenantId: String(t._id) }) })
    expect(res.status).toBe(200)
    const doc = await Tenant.collection.findOne({ _id: t._id }) as any
    expect(doc.flags['storefront.tienda']).toBe(true)
  })
})

const json = {
  version: 1,
  categories: [
    { name: 'Bebidas', items: [{ name: 'Agua mineral', price: 800 }, { name: 'Gaseosa', price: 1500 }] },
    {
      name: 'Golosinas',
      items: [
        { name: 'Chicle', price: 300 },
        { name: 'Alfajor', price: 1200, customizationGroups: [{ name: 'Extras', type: 'multiple', required: false, options: [{ name: 'Doble', extraPrice: 200 }, { name: 'Triple', extraPrice: 400 }] }] },
      ],
    },
  ],
}
const base = (over: Record<string, unknown> = {}) => ({
  idempotencyKey: `shop-${++n}-${Date.now()}`,
  name: `Kiosco Prueba ${n}`,
  owner: { name: 'Dueña', email: `duena${n}@example.com`, phone: '11 5555 0000' },
  locations: [{ address: 'Av. Siempre Viva 742, CABA' }],
  ...over,
})

describe('alta rápida: comercio que no es gastronomía', () => {
  it('lo cargado va al catálogo (con insumos); lo que tiene adicionales queda en la carta; tienda encendida', async () => {
    const r = await provisionTenant(base({ vertical: 'kiosco', storefrontTemplate: 'retail', shopEnabled: true, menu: { source: 'json', json: JSON.stringify(json) } }), actor, deps)
    expect(r.storeBase).toBe('tienda')
    const t = await Tenant.collection.findOne({ _id: new mongoose.Types.ObjectId(r.tenant.id) }) as any
    expect(t.flags).toEqual({ 'storefront.tienda': true })

    const products = await CatalogProduct.find({ tenantId: t._id }).lean() as any[]
    expect(products.map(p => p.name).sort()).toEqual(['Agua mineral', 'Chicle', 'Gaseosa'])
    const gaseosa = products.find(p => p.name === 'Gaseosa')
    expect(gaseosa.category).toBe('Bebidas')
    expect(gaseosa.variants[0].listPrice).toBe(150_000)
    expect(await InventorySKU.countDocuments({ tenantId: t._id, kind: 'merchandise' })).toBe(3)

    const menu = await Menu.findOne({ tenantId: t._id }).lean() as any
    const all = menu.categories.flatMap((c: any) => c.items.map((i: any) => ({ cat: c.name, name: i.name, catalog: Boolean(i.catalogLink?.productId) })))
    expect(all).toEqual(expect.arrayContaining([
      { cat: 'Bebidas', name: 'Agua mineral', catalog: true },
      { cat: 'Golosinas', name: 'Chicle', catalog: true },
      { cat: 'Golosinas', name: 'Alfajor', catalog: false },
    ]))
    expect(r.warnings.join(' ')).toMatch(/Alfajor/)
  })

  it('un restaurante sigue cargando en la carta (sin catálogo) y no puede encender la tienda', async () => {
    const r = await provisionTenant(base({ shopEnabled: true, menu: { source: 'json', json: JSON.stringify(json) } }), actor, deps)
    expect(r.storeBase).toBe('menu')
    expect(await CatalogProduct.countDocuments({ tenantId: r.tenant.id })).toBe(0)
    const t = await Tenant.collection.findOne({ _id: new mongoose.Types.ObjectId(r.tenant.id) }) as any
    expect(t.flags?.['storefront.tienda']).toBeUndefined()
    const menu = await Menu.findOne({ tenantId: r.tenant.id }).lean() as any
    expect(menu.categories.flatMap((c: any) => c.items)).toHaveLength(4)
  })
})

describe('migración de un comercio existente', () => {
  async function seed() {
    const t = await Tenant.create({ name: 'El Kiosco', slug: `el-kiosco-${++n}`, plan: 'high', isActive: true, status: 'active', vertical: 'kiosco', storefrontTemplate: 'retail' })
    const loc = await Location.create({ tenantId: t._id, name: 'Centro', slug: 'centro', address: 'Calle 1', isActive: true })
    const menu = await Menu.create({
      tenantId: t._id,
      locationId: loc._id,
      categories: [
        { name: 'Bebidas', sortOrder: 1, items: [{ name: 'Agua mineral', price: 80_000, takeawayPrice: 80_000, isAvailable: true }, { name: 'Gaseosa', price: 150_000, takeawayPrice: 150_000, isAvailable: true }] },
        { name: 'Accesorios', sortOrder: 2, description: 'Para el celu', items: [{ name: 'Cable USB', price: 500_000, takeawayPrice: 500_000, isAvailable: true, customizationGroups: [{ name: 'Largo', type: 'single', required: true, options: [{ name: '1 m', extraPrice: 0 }, { name: '2 m', extraPrice: 100_000 }] }] }] },
      ],
    })
    return { t, loc, menu }
  }

  it('simular no escribe nada', async () => {
    const { t } = await seed()
    const before = JSON.stringify((await Menu.findOne({ tenantId: t._id }).lean() as any).categories)
    const report = await migrateMenuToCatalog(t._id)
    expect(report.applied).toBe(false)
    expect(report.products.map(p => p.name)).toEqual(['Agua mineral', 'Gaseosa', 'Cable USB'])
    expect(report.products[2].variants.map(v => [v.name, v.listPrice])).toEqual([['1 m', 500_000], ['2 m', 600_000]])
    expect(await CatalogProduct.countDocuments({ tenantId: t._id })).toBe(0)
    expect(JSON.stringify((await Menu.findOne({ tenantId: t._id }).lean() as any).categories)).toBe(before)
  })

  it('aplicar: crea productos e insumos, la carta queda sin lo migrado y la sede muestra los productos en sus categorías', async () => {
    const { t, menu } = await seed()
    const accesoriosId = String((menu.toObject().categories as any[])[1]._id)
    const report = await migrateMenuToCatalog(t._id, { apply: true })
    expect(report.applied).toBe(true)
    expect(report.backup?.[0].categories).toHaveLength(2)

    expect(await CatalogProduct.countDocuments({ tenantId: t._id })).toBe(3)
    expect(await InventorySKU.countDocuments({ tenantId: t._id, kind: 'merchandise' })).toBe(4) // cable: 2 variantes

    const after = await Menu.findOne({ tenantId: t._id }).lean() as any
    const cats = after.categories
    expect(cats.every((c: any) => c.catalogCategory === true)).toBe(true)
    const accesorios = cats.find((c: any) => c.name === 'Accesorios')
    expect(String(accesorios._id)).toBe(accesoriosId) // conserva la categoría (orden, descripción)
    expect(accesorios.description).toBe('Para el celu')
    expect(accesorios.items[0].catalogLink.variantCodes).toHaveLength(2)
    const items = cats.flatMap((c: any) => c.items)
    expect(items.map((i: any) => i.name).sort()).toEqual(['Agua mineral', 'Cable USB', 'Gaseosa'])
    expect(items.every((i: any) => i.catalogLink?.productId)).toBe(true)
  })

  it('un ítem con receta de inventario queda en la carta', async () => {
    const { t, menu } = await seed()
    const agua = (menu.toObject().categories as any[])[0].items[0]
    await InventoryRecipe.collection.insertOne({ tenantId: t._id, recipeKey: `menu:${agua._id}`, menuItemId: String(agua._id), version: 1, items: [], active: true })
    const report = await migrateMenuToCatalog(t._id, { apply: true })
    expect(report.products.map(p => p.name)).toEqual(['Gaseosa', 'Cable USB'])
    expect(report.skipped.map(s => s.name)).toContain('Agua mineral')
    const after = await Menu.findOne({ tenantId: t._id }).lean() as any
    const bebidas = after.categories.filter((c: any) => c.name === 'Bebidas')
    // queda la de la carta (con el agua) y una del catálogo con la gaseosa
    expect(bebidas.find((c: any) => !c.catalogCategory).items.map((i: any) => i.name)).toEqual(['Agua mineral'])
    expect(bebidas.find((c: any) => c.catalogCategory).items.map((i: any) => i.name)).toEqual(['Gaseosa'])
  })
})
