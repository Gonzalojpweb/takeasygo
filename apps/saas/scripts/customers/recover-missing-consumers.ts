/**
 * Recupera los clientes que no se guardaron en el CRM (06/12/2026).
 *
 * Del 13/10 al arreglo, cada alta NUEVA de cliente fallaba (índice inválido
 * { tenantIds, tags }, ver models/Consumer.ts): los pedidos se hicieron, pero
 * el cliente no quedó en el CRM ni en la búsqueda del POS. Los clientes que ya
 * existían sí se actualizaron. Este script crea SOLO los que faltan, a partir
 * de sus pedidos, cifrados y con las huellas del índice ciego.
 *
 * Uso (desde apps/saas; correr DESPUÉS de fix-consumer-indexes.ts --apply):
 *   npx tsx --env-file=.env.local scripts/customers/recover-missing-consumers.ts           → SIMULA (cuenta)
 *   npx tsx --env-file=.env.local scripts/customers/recover-missing-consumers.ts --apply   → crea los que faltan
 *   … --since=2026-10-01   (por defecto desde el 12/10/2026)
 *
 * Seguridad:
 *   - Por defecto NO escribe. Sin datos personales en la salida (solo números).
 *   - Idempotente: crea con $setOnInsert; un cliente que ya existe no se toca
 *     (no se duplican compras ni gasto). Se puede volver a correr.
 *   - Totales: todos los pedidos de ese cliente que no se cancelaron.
 *   - No crea índices al conectarse.
 */

import mongoose from 'mongoose'
import { connectDB } from '../../lib/mongoose'
import Order from '@/models/Order'
import Consumer from '@/models/Consumer'
import { encrypt, hashEmail, safeDecrypt } from '@/lib/crypto'
import { customerSearchTokens } from '@/lib/search/blind-index'

mongoose.set('autoIndex', false)

const APPLY = process.argv.includes('--apply')
const SINCE = new Date(process.argv.find(a => a.startsWith('--since='))?.split('=')[1] ?? '2026-10-12T00:00:00Z')

type OrderDoc = {
  _id: mongoose.Types.ObjectId
  tenantId?: mongoose.Types.ObjectId
  total?: number
  status?: string
  createdAt: Date
  customer?: { name?: string; phone?: string; email?: string; phoneHash?: string | null }
}

interface Draft {
  phoneHash: string
  emailHash: string
  name: string
  phone: string
  email: string
  tenantIds: Set<string>
  totalOrders: number
  totalSpent: number
  firstOrderAt: Date | null
  lastOrderAt: Date | null
}

const keyOf = (phoneHash: string, emailHash: string) => (phoneHash ? `p:${phoneHash}` : emailHash ? `e:${emailHash}` : '')

async function main() {
  console.log(`\n=== Recuperar clientes del CRM · desde ${SINCE.toISOString().slice(0, 10)} · ${APPLY ? 'CREAR' : 'SIMULACIÓN (agregá --apply)'} ===`)
  await connectDB()

  // 1. Clientes de los pedidos del período.
  const recent = await Order.find({ createdAt: { $gte: SINCE } })
    .select('customer.phoneHash customer.email')
    .lean<OrderDoc[]>()
  const phoneHashes = new Set<string>()
  const emailHashes = new Set<string>()
  for (const o of recent) {
    const ph = o.customer?.phoneHash || ''
    const eh = ph ? '' : hashEmail(safeDecrypt(o.customer?.email ?? ''))
    if (ph) phoneHashes.add(ph)
    else if (eh) emailHashes.add(eh)
  }

  // 2. Los que ya existen en el CRM no se tocan.
  const existing = await Consumer.find({ $or: [{ phoneHash: { $in: [...phoneHashes] } }, { emailHash: { $in: [...emailHashes] } }] })
    .select('phoneHash emailHash')
    .lean<Array<{ phoneHash?: string | null; emailHash?: string | null }>>()
  for (const c of existing) {
    if (c.phoneHash) phoneHashes.delete(c.phoneHash)
    if (c.emailHash) emailHashes.delete(c.emailHash)
  }
  const missingPhone = [...phoneHashes]
  console.log(`Pedidos del período: ${recent.length} · clientes que faltan en el CRM: ${missingPhone.length + emailHashes.size}`)
  if (missingPhone.length + emailHashes.size === 0) {
    console.log('No falta ninguno.')
    return
  }

  // 3. Todos los pedidos de los que faltan (para los totales completos).
  const orders = await Order.find({
    $or: [
      ...(missingPhone.length ? [{ 'customer.phoneHash': { $in: missingPhone } }] : []),
      ...(emailHashes.size ? [{ createdAt: { $gte: SINCE }, 'customer.phoneHash': { $in: [null, ''] } }] : []),
    ],
  })
    .select('customer tenantId total status createdAt')
    .sort({ createdAt: 1 })
    .lean<OrderDoc[]>()

  const drafts = new Map<string, Draft>()
  for (const o of orders) {
    const ph = o.customer?.phoneHash || ''
    const email = safeDecrypt(o.customer?.email ?? '')
    const eh = hashEmail(email)
    const key = keyOf(ph, ph ? '' : eh)
    if (!key) continue
    if (!ph && !emailHashes.has(eh)) continue // por email: solo los que faltan
    let d = drafts.get(key)
    if (!d) {
      d = { phoneHash: ph, emailHash: eh, name: '', phone: '', email: '', tenantIds: new Set(), totalOrders: 0, totalSpent: 0, firstOrderAt: null, lastOrderAt: null }
      drafts.set(key, d)
    }
    // Los datos del pedido más reciente pisan a los anteriores.
    const name = safeDecrypt(o.customer?.name ?? '')
    const phone = safeDecrypt(o.customer?.phone ?? '')
    if (name) d.name = name
    if (phone) d.phone = phone
    if (email) d.email = email
    if (o.tenantId) d.tenantIds.add(String(o.tenantId))
    if (o.status !== 'cancelled') {
      d.totalOrders++
      d.totalSpent += o.total || 0
    }
    if (!d.firstOrderAt || o.createdAt < d.firstOrderAt) d.firstOrderAt = o.createdAt
    if (!d.lastOrderAt || o.createdAt > d.lastOrderAt) d.lastOrderAt = o.createdAt
  }

  const byTenantCount = new Map<string, number>()
  for (const d of drafts.values()) for (const t of d.tenantIds) byTenantCount.set(t, (byTenantCount.get(t) ?? 0) + 1)
  console.log(`A crear: ${drafts.size} clientes · en ${byTenantCount.size} comercios`)
  if (!APPLY) {
    console.log('Simulación: no se escribió nada.')
    return
  }

  let created = 0
  let skipped = 0
  for (const d of drafts.values()) {
    // La clave va en el filtro (y de ahí al documento nuevo); no se repite en el $setOnInsert.
    const filter = d.phoneHash ? { phoneHash: d.phoneHash } : { emailHash: d.emailHash }
    const doc: Record<string, unknown> = {
      name: encrypt(d.name),
      email: d.email ? encrypt(d.email) : '',
      phone: d.phone ? encrypt(d.phone) : '',
      ...(d.phoneHash && d.emailHash ? { emailHash: d.emailHash } : {}),
      ...(!d.phoneHash ? { phoneHash: null } : {}),
      tenantIds: [...d.tenantIds].map(id => new mongoose.Types.ObjectId(id)),
      totalOrders: d.totalOrders,
      totalSpent: d.totalSpent,
      firstOrderAt: d.firstOrderAt,
      lastOrderAt: d.lastOrderAt,
      isLoyaltyMember: false,
      isCorporate: false,
      source: 'backfill',
      searchTokens: customerSearchTokens({ name: d.name, phone: d.phone, email: d.email }),
    }
    try {
      const r = await Consumer.updateOne(filter, { $setOnInsert: doc }, { upsert: true })
      if (r.upsertedCount) created++
    } catch (err) {
      // Email ya usado por otro cliente (índice único) u otro choque: se saltea.
      skipped++
      if ((err as { code?: number })?.code !== 11000) console.warn('  salteado:', (err as Error)?.message)
    }
  }
  console.log(`Listo: ${created} clientes creados · ${skipped} salteados (los que ya existían no se tocaron).`)
}

main()
  .catch((err) => {
    console.error('ERROR:', (err as Error)?.message ?? err)
    process.exitCode = 1
  })
  .finally(() => mongoose.disconnect())
