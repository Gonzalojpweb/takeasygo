// ============================================================================
// inventory-resale.test.ts — inventario completo para todos los rubros
// ============================================================================
// · Catálogo comercial: el costo de compra queda en el insumo de mercadería y
//   la rentabilidad muestra margen, costo de reventa y stock por producto.
// · Carta de un kiosco (alta rápida, sin catálogo): «se vende tal cual» crea
//   el stock por unidad, la venta descuenta 1 y aparece el margen.
// · Gastronomía: un plato con receta sigue siendo plato (food cost).
// Datos ficticios.
// ============================================================================

import { describe, it, expect, beforeEach, vi } from 'vitest'
import mongoose from 'mongoose'
import { NextRequest } from 'next/server'
import './setup'

vi.mock('@/lib/mongoose', () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }))

import Tenant from '@/models/Tenant'
import Location from '@/models/Location'
import Menu from '@/models/Menu'
import CatalogProduct from '@/models/CatalogProduct'
import InventorySKU from '@/models/InventorySKU'
import InventoryRecipe from '@/models/InventoryRecipe'
import InventoryState from '@/models/InventoryState'
import { auth } from '@/lib/auth'
import { syncOrderConsumption } from '@/lib/inventory/sales'
import { dishCostsForLocation } from '@/lib/inventory/read'
import { POST as productPost } from '@/app/api/[tenant]/catalog/products/route'
import { PUT as productPut } from '@/app/api/[tenant]/catalog/products/[productId]/route'
import { POST as setupPost } from '@/app/api/[tenant]/inventory/setup/route'
import { POST as countsPost } from '@/app/api/[tenant]/inventory/counts/route'
import { POST as skusPost } from '@/app/api/[tenant]/inventory/skus/route'
import { PUT as recipesPut, GET as recipesGet } from '@/app/api/[tenant]/inventory/recipes/route'
import { POST as resalePost } from '@/app/api/[tenant]/inventory/resale/route'
import { GET as profitGet } from '@/app/api/[tenant]/inventory/profitability/route'

const SLUG = 'kiosco-demo'
let tenant: any
let loc: any
const ADMIN_ID = 'admin-1'

function as(user: Record<string, unknown>) {
  vi.mocked(auth).mockResolvedValue({ user: { tenantId: tenant._id.toString(), assignedLocations: [], ...user }, expires: '' } as any)
}
const req = (method: string, path: string, body?: unknown) =>
  new NextRequest(`http://localhost/api/${SLUG}/${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
const P = { params: Promise.resolve({ tenant: SLUG }) }
const PP = (productId: string) => ({ params: Promise.resolve({ tenant: SLUG, productId }) })

async function activate() {
  const setup = await (await setupPost(req('POST', 'inventory/setup', { locationId: String(loc._id), skus: [] }), P)).json()
  return setup.storageLocationId as string
}
async function count(skuId: string, storageId: string, qty: number) {
  const c = await countsPost(req('POST', 'inventory/counts', { skuId, storageLocationId: storageId, observedQuantity: qty, unit: 'unit', observationMethod: 'visual_count' }), P)
  expect([200, 201]).toContain(c.status)
}
const profit = async () => (await profitGet(req('GET', `inventory/profitability?locationId=${loc._id}`), P)).json()
const mu = async (skuId: string, storageId: string) => ((await InventoryState.findOne({ skuId, storageLocationId: storageId }).lean()) as any)?.mu

/** Carta como la deja el alta rápida: categorías e ítems sin catálogo ni recetas. */
async function kioscoMenu() {
  const ids = { alfajor: new mongoose.Types.ObjectId(), gaseosa: new mongoose.Types.ObjectId(), cafe: new mongoose.Types.ObjectId() }
  await Menu.create({
    tenantId: tenant._id,
    locationId: loc._id,
    categories: [
      { _id: new mongoose.Types.ObjectId(), name: 'GOLOSINAS', items: [{ _id: ids.alfajor, name: 'Alfajor triple', price: 150_000 }] },
      {
        _id: new mongoose.Types.ObjectId(),
        name: 'BEBIDAS',
        items: [{ _id: ids.gaseosa, name: 'Gaseosa', price: 200_000, variants: [{ name: 'Lata 354 ml', price: 200_000 }, { name: 'Botella 1,5 l', price: 350_000 }] }],
      },
      { _id: new mongoose.Types.ObjectId(), name: 'CAFETERÍA', items: [{ _id: ids.cafe, name: 'Café con leche', price: 250_000 }] },
    ],
  })
  return { alfajor: String(ids.alfajor), gaseosa: String(ids.gaseosa), cafe: String(ids.cafe) }
}

beforeEach(async () => {
  vi.clearAllMocks()
  await CatalogProduct.init()
  await InventorySKU.init()
  tenant = await Tenant.create({ slug: SLUG, name: 'Kiosco Demo', isActive: true, status: 'active', plan: 'full', vertical: 'kiosco' })
  loc = await Location.create({ tenantId: tenant._id, slug: 'centro', name: 'Centro', address: 'Calle Falsa 123', isActive: true })
  as({ id: ADMIN_ID, role: 'admin' })
})

describe('catálogo comercial: costo, margen y stock', () => {
  const cargador = (cost: number | null) => ({
    name: 'Cargador USB-C',
    category: 'Accesorios',
    variants: [{ code: 'CAR-20W', listPrice: 1_000_000, ...(cost === null ? {} : { costCents: cost }) }],
  })

  it('el costo de compra queda en el insumo y la rentabilidad lo muestra como reventa, con stock', async () => {
    const storageId = await activate()
    const res = await productPost(req('POST', 'catalog/products', cargador(600_000)), P)
    expect(res.status).toBe(201)
    const { product } = await res.json()
    expect(product.variants[0].costCents).toBe(600_000)
    const sku = (await InventorySKU.findOne({ tenantId: tenant._id, catalogVariantId: product.variants[0]._id }).lean()) as any
    expect(sku.lastUnitCostCents).toBe(600_000)
    await count(String(sku._id), storageId, 12)

    const data = await profit()
    expect(data.rows).toHaveLength(1)
    const row = data.rows[0]
    expect(row.kind).toBe('resale')
    expect(row.costCents).toBe(600_000)
    expect(row.marginCents).toBe(400_000)
    expect(row.marginPct).toBe(40)
    expect(row.status).toBe('healthy') // 60 % de costo es sano en reventa (en cocina sería «costo alto»)
    expect(row.stockSkuId).toBe(String(sku._id))
    expect(row.stockUnits).toBe(12)
    expect(row.stockNeverCounted).toBe(false)
    expect(data.summary.byKind).toEqual({ dish: 0, resale: 1, service: 0 })
  })

  it('editar el costo en el catálogo actualiza el insumo; sin costo, la fila queda «faltan costos»', async () => {
    const { product } = await (await productPost(req('POST', 'catalog/products', cargador(null)), P)).json()
    expect((await profit()).rows[0].status).toBe('incomplete')

    const body = { ...cargador(700_000), variants: [{ id: product.variants[0]._id, code: 'CAR-20W', listPrice: 1_000_000, costCents: 700_000 }] }
    expect((await productPut(req('PUT', `catalog/products/${product._id}`, body), PP(product._id))).status).toBe(200)
    const sku = (await InventorySKU.findOne({ tenantId: tenant._id, catalogVariantId: product.variants[0]._id }).lean()) as any
    expect(sku.lastUnitCostCents).toBe(700_000)
    const row = (await profit()).rows[0]
    expect(row.costCents).toBe(700_000)
    expect(row.marginPct).toBe(30)
  })

  it('un costo de reventa mayor al 90 % se marca como margen bajo; los servicios no entran en inventario', async () => {
    await productPost(req('POST', 'catalog/products', cargador(950_000)), P)
    await productPost(req('POST', 'catalog/products', { kind: 'service', name: 'Cambio de pantalla', category: 'Servicio técnico', variants: [{ code: 'SRV-PANT', listPrice: 5_000_000 }] }), P)
    const data = await profit()
    expect(data.rows.map((r: any) => r.name)).toEqual(['Cargador USB-C'])
    expect(data.rows[0].status).toBe('high')
    const recipes = await (await recipesGet(req('GET', `inventory/recipes?locationId=${loc._id}`), P)).json()
    expect(recipes.items.map((i: any) => i.name)).toEqual(['Cargador USB-C'])
    expect(recipes.items[0]).toMatchObject({ source: 'catalog', kind: 'resale', coverage: 'needs_counts' })
  })

  it('«Actualizar precios» recibe el costo de los productos del catálogo', async () => {
    await productPost(req('POST', 'catalog/products', cargador(600_000)), P)
    const costs = await dishCostsForLocation(String(tenant._id), String(loc._id))
    expect([...costs.values()]).toEqual([600_000])
  })
})

describe('carta sin catálogo (alta rápida): «se vende tal cual»', () => {
  it('vincula ítems y variantes, la venta descuenta 1 unidad y aparece el margen', async () => {
    const storageId = await activate()
    const ids = await kioscoMenu()
    const res = await resalePost(
      req('POST', 'inventory/resale', {
        locationId: String(loc._id),
        items: [
          { menuItemId: ids.alfajor, unitCostCents: 90_000 },
          { menuItemId: ids.gaseosa, variantCosts: { 'Lata 354 ml': 120_000, 'Botella 1,5 l': 210_000 } },
        ],
      }),
      P,
    )
    expect(res.status).toBe(200)
    const out = await res.json()
    expect(out.linked).toBe(2)
    expect(out.results.find((r: any) => r.menuItemId === ids.gaseosa).recipes).toBe(3) // base + 2 variantes

    const skus = await InventorySKU.find({ tenantId: tenant._id, kind: 'merchandise' }).lean()
    expect(skus.map((s: any) => s.name).sort()).toEqual(['Alfajor triple', 'Gaseosa · Botella 1,5 l', 'Gaseosa · Lata 354 ml'])
    expect(skus.every((s: any) => s.canonicalUnit === 'unit')).toBe(true)
    const lata = skus.find((s: any) => s.name === 'Gaseosa · Lata 354 ml') as any
    const alfajor = skus.find((s: any) => s.name === 'Alfajor triple') as any
    await count(String(lata._id), storageId, 24)
    await count(String(alfajor._id), storageId, 30)

    const order = {
      _id: new mongoose.Types.ObjectId(),
      tenantId: tenant._id,
      locationId: loc._id,
      orderNumber: 'K-1',
      status: 'confirmed',
      statusTimestamps: { confirmedAt: new Date() },
      items: [
        { _id: new mongoose.Types.ObjectId(), menuItemId: ids.gaseosa, name: 'Gaseosa', quantity: 3, selectedVariant: { name: 'Lata 354 ml' } },
        { _id: new mongoose.Types.ObjectId(), menuItemId: ids.alfajor, name: 'Alfajor triple', quantity: 2 },
      ],
    }
    const r = await syncOrderConsumption(order)
    expect(r.unmappedLines).toBe(0)
    expect(await mu(String(lata._id), storageId)).toBeCloseTo(21, 6)
    expect(await mu(String(alfajor._id), storageId)).toBeCloseTo(28, 6)

    const data = await profit()
    const byLabel = new Map(data.rows.map((x: any) => [x.variantName ? `${x.name} · ${x.variantName}` : x.name, x]))
    expect(byLabel.get('Alfajor triple')).toMatchObject({ kind: 'resale', costCents: 90_000, marginCents: 60_000, marginPct: 40, stockUnits: 28 })
    expect(byLabel.get('Gaseosa · Lata 354 ml')).toMatchObject({ kind: 'resale', costCents: 120_000, marginPct: 40, stockUnits: 21 })
    expect(byLabel.get('Gaseosa · Botella 1,5 l')).toMatchObject({ kind: 'resale', costCents: 210_000, marginPct: 40, stockNeverCounted: true })
    // El café no se vinculó: sigue pendiente (sin receta).
    expect(byLabel.get('Café con leche')).toMatchObject({ kind: 'dish', status: 'no_recipe' })
  })

  it('no pisa una receta cargada y reutiliza un insumo por unidad con el mismo nombre', async () => {
    await activate()
    const ids = await kioscoMenu()
    const leche = (await (await skusPost(req('POST', 'inventory/skus', { name: 'Leche', category: 'dairy', canonicalUnit: 'l', lastUnitCostCents: 150_000 }), P)).json()).sku._id
    await recipesPut(req('PUT', 'inventory/recipes', { kind: 'dish', locationId: String(loc._id), menuItemId: ids.cafe, name: 'Café con leche', items: [{ skuId: leche, quantity: 200, unit: 'ml' }] }), P)
    const existing = (await (await skusPost(req('POST', 'inventory/skus', { name: 'Alfajor triple', category: 'other', canonicalUnit: 'unit', lastUnitCostCents: 0 }), P)).json()).sku._id

    const out = await (await resalePost(req('POST', 'inventory/resale', { locationId: String(loc._id), items: [{ menuItemId: ids.cafe }, { menuItemId: ids.alfajor, unitCostCents: 95_000 }] }), P)).json()
    expect(out.results.map((r: any) => r.status)).toEqual(['skipped_has_recipe', 'linked'])
    const recipe = (await InventoryRecipe.findOne({ tenantId: tenant._id, menuItemId: ids.alfajor, isCurrent: true }).lean()) as any
    expect(String(recipe.items[0].skuId)).toBe(existing)
    // Costo de referencia cargado porque el insumo no tenía.
    expect(((await InventorySKU.findById(existing).lean()) as any).lastUnitCostCents).toBe(95_000)
    // El café sigue con su receta de leche.
    const data = await profit()
    expect(data.rows.find((r: any) => r.name === 'Café con leche').kind).toBe('dish')
  })

  it('un ingrediente que se mide en litros no se usa como producto: se crea uno «(unidad)»', async () => {
    await activate()
    const ids = await kioscoMenu()
    await skusPost(req('POST', 'inventory/skus', { name: 'Alfajor triple', category: 'other', canonicalUnit: 'kg' }), P)
    await resalePost(req('POST', 'inventory/resale', { locationId: String(loc._id), items: [{ menuItemId: ids.alfajor }] }), P)
    const unit = (await InventorySKU.findOne({ tenantId: tenant._id, name: 'Alfajor triple (unidad)' }).lean()) as any
    expect(unit).toMatchObject({ canonicalUnit: 'unit', kind: 'merchandise' })
  })

  it('el cajero no puede vincular (lo hace back office)', async () => {
    await activate()
    const ids = await kioscoMenu()
    as({ id: 'cajero-1', role: 'cashier' })
    const res = await resalePost(req('POST', 'inventory/resale', { locationId: String(loc._id), items: [{ menuItemId: ids.alfajor }] }), P)
    expect(res.status).toBe(403)
  })
})

describe('gastronomía sigue igual', () => {
  it('un plato con receta de ingredientes es «plato» y se mide con food cost', async () => {
    await activate()
    const ids = await kioscoMenu()
    const carne = (await (await skusPost(req('POST', 'inventory/skus', { name: 'Leche entera', category: 'dairy', canonicalUnit: 'l', lastUnitCostCents: 200_000 }), P)).json()).sku._id
    await recipesPut(req('PUT', 'inventory/recipes', { kind: 'dish', locationId: String(loc._id), menuItemId: ids.cafe, name: 'Café con leche', items: [{ skuId: carne, quantity: 500, unit: 'ml' }] }), P)
    const row = (await profit()).rows.find((r: any) => r.name === 'Café con leche')
    // $1.000 de costo sobre $2.500: 40 % → en cocina es «costo alto».
    expect(row).toMatchObject({ kind: 'dish', costCents: 100_000, foodCostPct: 40, status: 'high' })
  })
})
