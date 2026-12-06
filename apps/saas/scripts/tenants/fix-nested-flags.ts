/**
 * Pasa a formato plano las flags de comercio guardadas anidadas (06/12/2026).
 *
 * El botón de Inventario V3 guardaba 'inventory.v3' con $set por ruta y Mongo
 * lo dejaba como { inventory: { v3: true } }. La app ya lee las dos formas
 * (lib/feature-flags.ts → readFlagValue) y el botón ya guarda bien
 * (lib/feature-flags-server.ts); este script ordena los datos viejos.
 *
 * Uso (desde apps/saas):
 *   npx tsx --env-file=.env.local scripts/tenants/fix-nested-flags.ts           → SIMULA (muestra)
 *   npx tsx --env-file=.env.local scripts/tenants/fix-nested-flags.ts --apply   → corrige
 *
 * Seguridad: solo toca claves conocidas (FLAGS). Si existen la plana y la
 * anidada, gana la plana (es la que la app usaba). No toca otros campos. No
 * imprime nombres de comercios. No crea índices al conectarse.
 */

import mongoose from 'mongoose'
import { connectDB } from '../../lib/mongoose'
import { FLAGS } from '@/lib/feature-flags'
import { withoutNestedFlag } from '@/lib/feature-flags-server'

mongoose.set('autoIndex', false)

const APPLY = process.argv.includes('--apply')
const KNOWN = Object.values(FLAGS) as string[]

function nestedValue(flags: Record<string, unknown>, key: string): unknown {
  let node: unknown = flags
  for (const part of key.split('.')) {
    if (!node || typeof node !== 'object') return undefined
    node = (node as Record<string, unknown>)[part]
  }
  return node !== null && typeof node === 'object' ? undefined : node
}

async function main() {
  console.log(`\n=== Flags anidadas → planas · ${APPLY ? 'CORREGIR' : 'SIMULACIÓN (agregá --apply)'} ===`)
  await connectDB()
  const tenants = mongoose.connection.db!.collection('tenants')
  const docs = await tenants.find({ flags: { $type: 'object' } }, { projection: { flags: 1 } }).toArray()
  let changed = 0
  for (const d of docs) {
    const flags = (d.flags ?? {}) as Record<string, unknown>
    let next = { ...flags }
    const moved: string[] = []
    for (const key of KNOWN) {
      if (!key.includes('.')) continue
      const nested = nestedValue(flags, key)
      if (nested === undefined) continue
      next = withoutNestedFlag(next, key)
      if (flags[key] === undefined) next[key] = nested
      moved.push(`${key}=${JSON.stringify(flags[key] ?? nested)}`)
    }
    if (moved.length === 0) continue
    changed++
    console.log(`  comercio …${String(d._id).slice(-6)}: ${moved.join(', ')}`)
    if (APPLY) await tenants.updateOne({ _id: d._id }, { $set: { flags: next } })
  }
  console.log(`${APPLY ? 'Corregidos' : 'A corregir'}: ${changed} comercio(s).`)
}

main()
  .catch((err) => {
    console.error('ERROR:', (err as Error)?.message ?? err)
    process.exitCode = 1
  })
  .finally(() => mongoose.disconnect())
