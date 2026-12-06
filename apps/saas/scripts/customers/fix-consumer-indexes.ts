/**
 * Corrige los índices de la colección consumers (06/12/2026).
 *
 * Problema: el índice compuesto { tenantIds: 1, tags: 1 } (13/10/2026) junta
 * dos listas y MongoDB no lo permite («cannot index parallel arrays»): toda
 * alta nueva de cliente fallaba. El código ya no lo declara (models/Consumer.ts);
 * este script lo borra de la base y crea los índices nuevos.
 *
 * Uso (desde apps/saas):
 *   npx tsx --env-file=.env.local scripts/customers/fix-consumer-indexes.ts           → SIMULA (muestra)
 *   npx tsx --env-file=.env.local scripts/customers/fix-consumer-indexes.ts --apply   → corrige
 *
 * Seguridad: no toca documentos. Borrar un índice se deshace volviéndolo a
 * crear. Solo borra tenantIds_1_tags_1; crea { tags: 1 } y { searchTokens: 1 }.
 */

import mongoose from 'mongoose'
import { connectDB } from '../../lib/mongoose'

// La simulación solo lee: Mongoose no crea índices al conectarse (los crea
// la app al desplegar, o este script con --apply cuando corresponde).
mongoose.set('autoIndex', false)

const APPLY = process.argv.includes('--apply')
const BAD = 'tenantIds_1_tags_1'

async function main() {
  console.log(`\n=== Índices de consumers · ${APPLY ? 'CORREGIR' : 'SIMULACIÓN (agregá --apply)'} ===`)
  await connectDB()
  const coll = mongoose.connection.db!.collection('consumers')
  const before = await coll.indexes()
  for (const i of before) console.log(`  ${i.name} ${JSON.stringify(i.key)}`)
  const hasBad = before.some(i => i.name === BAD)
  const hasTags = before.some(i => JSON.stringify(i.key) === '{"tags":1}')
  const hasTokens = before.some(i => JSON.stringify(i.key) === '{"searchTokens":1}')
  console.log(`\nA borrar: ${hasBad ? BAD : '(ninguno)'} · a crear: ${[!hasTags && 'tags_1', !hasTokens && 'searchTokens_1'].filter(Boolean).join(', ') || '(ninguno)'}`)
  if (!APPLY) {
    console.log('Simulación: no se cambió nada.')
    return
  }
  if (hasBad) await coll.dropIndex(BAD)
  if (!hasTags) await coll.createIndex({ tags: 1 })
  if (!hasTokens) await coll.createIndex({ searchTokens: 1 })
  console.log('Listo.')
}

main()
  .catch((err) => {
    console.error('ERROR:', (err as Error)?.message ?? err)
    process.exitCode = 1
  })
  .finally(() => mongoose.disconnect())
