/**
 * Pasa la carta de un comercio (que no es gastronomía) a su Catálogo.
 * Etapa 3 de la Tienda (05/12/2026). Reglas: lib/catalog/from-menu.ts.
 *
 * Uso (desde apps/saas):
 *   npx tsx --env-file=.env.local scripts/catalog/migrate-menu-to-catalog.ts --tenant=<slug>           → SIMULA (no escribe)
 *   npx tsx --env-file=.env.local scripts/catalog/migrate-menu-to-catalog.ts --tenant=<slug> --apply   → migra
 *
 * Seguridad:
 *   - Por defecto NO escribe: muestra qué productos se crearían, con qué
 *     códigos y precios, y qué queda en la carta y por qué.
 *   - Con --apply, ANTES de tocar nada guarda un respaldo de las cartas en
 *     ~/takeasygo-respaldos/<fecha>-carta-a-catalogo-<slug>.json (fuera del repo).
 *   - Productos: todos o ninguno (si uno falla, se borra lo creado y la carta
 *     no se toca). Ítems con receta de inventario no se pasan.
 *   - Solo comercios que no son gastronomía (rubro sin carta), salvo --force.
 *   - Todo filtrado por tenantId. Queda registrado en la auditoría.
 */

import fs from 'fs'
import os from 'os'
import path from 'path'
import mongoose from 'mongoose'
import { connectDB } from '../../lib/mongoose'
import Tenant from '@/models/Tenant'
import Order from '@/models/Order'
import { getVertical } from '@/lib/verticals'
import { migrateMenuToCatalog } from '@/lib/catalog/import-menu'
import { logAudit } from '@/lib/audit'

// La simulación solo lee: Mongoose no crea índices al conectarse (los crea
// la app al desplegar, o este script con --apply cuando corresponde).
mongoose.set('autoIndex', false)

const APPLY = process.argv.includes('--apply')
const FORCE = process.argv.includes('--force')
const TENANT_SLUG = process.argv.find(a => a.startsWith('--tenant='))?.split('=')[1]?.trim()

const ars = (cents: number) => `$${(cents / 100).toLocaleString('es-AR')}`

async function main() {
  if (!TENANT_SLUG) {
    console.error('Falta --tenant=<slug>')
    process.exit(2)
  }
  console.log(`\n=== Carta → Catálogo · ${TENANT_SLUG} ===`)
  console.log(`Modo: ${APPLY ? 'MIGRAR (escribe)' : 'SIMULACIÓN (agregá --apply para migrar)'}\n`)

  await connectDB()
  const tenant = await Tenant.findOne({ slug: TENANT_SLUG }).select('_id slug vertical').lean<{ _id: mongoose.Types.ObjectId; slug: string; vertical?: string | null }>()
  if (!tenant) {
    console.error('No existe ese comercio.')
    process.exit(2)
  }
  const vertical = getVertical(tenant.vertical)
  if (vertical.gastronomic && !FORCE) {
    console.error(`El comercio es de gastronomía (${vertical.label}): su carta se queda como está. Usá --force solo si estás seguro.`)
    process.exit(2)
  }

  const report = await migrateMenuToCatalog(tenant._id, {
    apply: false,
    kind: vertical.id === 'servicios' ? 'service' : 'product',
    countOrders: (ids) => Order.countDocuments({ tenantId: tenant._id, 'items.menuItemId': { $in: ids } }),
  })

  console.log(`Sedes: ${report.locations}`)
  console.log(`Productos a crear: ${report.products.length}`)
  for (const p of report.products) {
    const vs = p.variants.map(v => `${v.name || 'única'} ${ars(v.listPrice)} [${v.code}]${v.offers ? ` (${v.offers} sedes con precio/disponibilidad propia)` : ''}`).join(' · ')
    console.log(`  · ${p.category} › ${p.name}: ${vs}`)
  }
  if (report.skipped.length) {
    console.log(`\nQuedan en la carta: ${report.skipped.length}`)
    for (const s of report.skipped) console.log(`  · ${s.category} › ${s.name}: ${s.reason}`)
  }
  console.log(`\nPedidos que nombran estos ítems: ${report.ordersReferencing} (conservan su nombre y precio; los reportes por plato los muestran aparte de los productos nuevos).`)

  if (!APPLY) {
    console.log('\nSimulación: no se escribió nada.')
    return
  }
  if (report.products.length === 0) {
    console.log('\nNada para migrar.')
    return
  }

  // Respaldo ANTES de escribir (fuera del repo).
  const dir = path.join(os.homedir(), 'takeasygo-respaldos')
  fs.mkdirSync(dir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const Menu = (await import('@/models/Menu')).default
  const menus = await Menu.find({ tenantId: tenant._id }).lean()
  const backupFile = path.join(dir, `${stamp}-carta-a-catalogo-${tenant.slug}.json`)
  fs.writeFileSync(backupFile, JSON.stringify({ tenantId: String(tenant._id), slug: tenant.slug, at: new Date().toISOString(), menus }, null, 2))
  console.log(`\nRespaldo: ${backupFile}`)

  const applied = await migrateMenuToCatalog(tenant._id, {
    apply: true,
    kind: vertical.id === 'servicios' ? 'service' : 'product',
  })
  console.log(`Listo: ${applied.products.length} productos creados · cartas proyectadas: ${applied.sync?.menus ?? 0} · ítems en la tienda: ${applied.sync?.items ?? 0}`)

  await logAudit({
    tenantId: String(tenant._id),
    action: 'catalog.menu_migrated',
    entity: 'catalog_product',
    entityId: String(tenant._id),
    userId: null,
    userName: 'script migrate-menu-to-catalog',
    userRole: 'superadmin',
    details: { products: applied.products.length, skipped: applied.skipped.length, backupFile: path.basename(backupFile) },
  }).catch((err: unknown) => console.warn('Auditoría no registrada:', (err as Error)?.message))
}

main()
  .catch((err) => {
    console.error('ERROR:', err)
    process.exitCode = 1
  })
  .finally(() => mongoose.disconnect())
