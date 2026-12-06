/**
 * Completa el índice ciego de búsqueda (searchTokens) en los clientes que ya
 * existen. 06/12/2026 — ver lib/search/blind-index.ts.
 *
 * Uso (desde apps/saas):
 *   npx tsx --env-file=.env.local scripts/customers/backfill-search-tokens.ts                 → SIMULA (no escribe)
 *   npx tsx --env-file=.env.local scripts/customers/backfill-search-tokens.ts --apply         → completa huellas
 *   npx tsx --env-file=.env.local scripts/customers/backfill-search-tokens.ts --apply --clear-plain
 *        → además borra nameSearchToken (nombre normalizado EN CLARO que guardaba el POS)
 *
 * Seguridad:
 *   - Por defecto NO escribe: cuenta cuántos clientes no tienen huellas.
 *   - Solo agrega huellas ($addToSet) y, con --clear-plain, vacía
 *     nameSearchToken. No toca nombre, teléfono ni email (cifrados o no).
 *   - No imprime datos personales. Necesita ENCRYPTION_KEY (descifra en memoria).
 *   - De a lotes de 200, se puede cortar y volver a correr (idempotente).
 */

import mongoose from 'mongoose'
import { connectDB } from '../../lib/mongoose'
import Consumer from '@/models/Consumer'
import { safeDecrypt } from '@/lib/crypto'
import { customerSearchTokens } from '@/lib/search/blind-index'

// La simulación solo lee: Mongoose no crea índices al conectarse (los crea
// la app al desplegar, o este script con --apply cuando corresponde).
mongoose.set('autoIndex', false)

const APPLY = process.argv.includes('--apply')
const CLEAR_PLAIN = process.argv.includes('--clear-plain')
const BATCH = 200

type Doc = { _id: mongoose.Types.ObjectId; name?: string; phone?: string; email?: string; searchTokens?: string[]; nameSearchToken?: string }

async function main() {
  console.log('\n=== Índice ciego de clientes ===')
  console.log(`Modo: ${APPLY ? `COMPLETAR${CLEAR_PLAIN ? ' + borrar nombre en claro' : ''}` : 'SIMULACIÓN (agregá --apply para escribir)'}`)
  await connectDB()

  const total = await Consumer.countDocuments({})
  const missing = await Consumer.countDocuments({ $or: [{ searchTokens: { $exists: false } }, { searchTokens: { $size: 0 } }] })
  const plain = await Consumer.collection.countDocuments({ nameSearchToken: { $nin: [null, ''] } })
  console.log(`Clientes: ${total} · sin huellas: ${missing} · con nombre en claro (nameSearchToken): ${plain}`)
  if (!APPLY) {
    console.log('Simulación: no se escribió nada.')
    return
  }

  let done = 0
  let lastId: mongoose.Types.ObjectId | null = null
  for (;;) {
    const filter: Record<string, unknown> = lastId ? { _id: { $gt: lastId } } : {}
    const docs = await Consumer.find(filter).sort({ _id: 1 }).limit(BATCH).select('name phone email nameSearchToken').lean<Doc[]>()
    if (docs.length === 0) break
    const ops = docs.map((d) => {
      const tokens = customerSearchTokens({ name: safeDecrypt(d.name ?? ''), phone: safeDecrypt(d.phone ?? ''), email: safeDecrypt(d.email ?? '') })
      const update: Record<string, unknown> = {}
      if (tokens.length) update.$addToSet = { searchTokens: { $each: tokens } }
      return Object.keys(update).length ? { updateOne: { filter: { _id: d._id }, update } } : null
    }).filter(Boolean) as mongoose.AnyBulkWriteOperation[]
    if (ops.length) await Consumer.bulkWrite(ops, { ordered: false })
    done += docs.length
    lastId = docs[docs.length - 1]._id
    console.log(`  ${done}/${total}`)
  }
  // Nombre en claro heredado del POS: directo sobre la colección. El modelo del
  // SaaS no declara nameSearchToken y Mongoose (strict) descartaba el $set en
  // silencio (06/12/2026: la primera corrida dejó los 66). Solo en clientes que
  // ya tienen huellas, para no quitarle al POS la única forma de encontrarlos.
  if (CLEAR_PLAIN) {
    const r = await Consumer.collection.updateMany(
      { nameSearchToken: { $nin: [null, ''] }, 'searchTokens.0': { $exists: true } },
      { $set: { nameSearchToken: '' } },
    )
    console.log(`Nombres en claro borrados: ${r.modifiedCount}`)
  }
  const plainLeft = await Consumer.collection.countDocuments({ nameSearchToken: { $nin: [null, ''] } })
  if (CLEAR_PLAIN) console.log(`Quedan con nombre en claro: ${plainLeft}`)
  const stillMissing = await Consumer.countDocuments({ $or: [{ searchTokens: { $exists: false } }, { searchTokens: { $size: 0 } }] })
  console.log(`Listo. Sin huellas (sin nombre, teléfono ni email legibles): ${stillMissing}`)
}

main()
  .catch((err) => {
    console.error('ERROR:', (err as Error)?.message ?? err)
    process.exitCode = 1
  })
  .finally(() => mongoose.disconnect())
