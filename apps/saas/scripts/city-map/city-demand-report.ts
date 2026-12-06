// ============================================================================
// city-demand-report.ts — Mapa de demanda de la ciudad (etapa 1, SOLO LECTURA)
// ============================================================================
// Lee los pedidos con envío de TODOS los comercios en los últimos N meses y
// arma, por barrio de CABA y partido del conurbano cercano:
//   · clientes únicos, recurrentes (2+ pedidos) y cruzados (2+ comercios)
//   · pedidos y facturación
//   · distancia de cada cliente a la sede que le vende (por comercio y sede)
//   · clientes compartidos entre pares de comercios
//   · focos en una grilla de 500 m
//
// No escribe nada en la base. No exporta direcciones, coordenadas de clientes
// ni teléfonos: solo totales, y todo conteo menor a 5 sale como «<5».
// La salida tiene nombres de comercios: se guarda FUERA del repo.
//
// Uso (desde apps/saas):
//   npx tsx scripts/city-map/city-demand-report.ts [--months 6] [--out <carpeta>]
// Por defecto: 6 meses y ~/takeasygo-respaldos/city-map/<fecha>/
// ============================================================================
import mongoose from 'mongoose'
import path from 'path'
import os from 'os'
import { mkdirSync, writeFileSync } from 'fs'
import { config } from 'dotenv'
import { buildCityDemandReport, DISTANCE_BUCKETS, type CityDemandReport } from '../../lib/city-map/core'
import { collectCityDemandInputs } from '../../lib/city-map/collect'

config({ path: path.join(__dirname, '../../.env.local') })

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] : undefined
}

const pesos = (cents: number) => `$${Math.round(cents / 100).toLocaleString('es-AR')}`
const show = (n: number | null) => (n === null ? '<5' : String(n))
const km = (n: number | null) => (n === null ? '—' : `${n.toFixed(1).replace('.', ',')} km`)
const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v)
  return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
const csv = (rows: unknown[][]) => '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\n') + '\n'

function writeOutputs(dir: string, report: CityDemandReport, months: number) {
  mkdirSync(dir, { recursive: true })
  const tenantName = new Map(report.tenants.map((t) => [t.tenantId, t.name]))

  writeFileSync(path.join(dir, 'informe.json'), JSON.stringify(report, null, 2))

  writeFileSync(path.join(dir, 'zonas.csv'), csv([
    ['zona', 'tipo', 'comuna', 'clientes', 'recurrentes', 'cruzados', 'pedidos', 'facturacion_pesos', 'distancia_promedio_km', 'comercios_principales'],
    ...report.zones.map((z) => [
      z.name, z.kind, z.comuna ?? '', show(z.customers), show(z.recurring), show(z.crossCustomers), z.orders,
      Math.round(z.revenueCents / 100), z.avgDistanceKm ?? '',
      z.byTenant.slice(0, 5).map((b) => `${tenantName.get(b.tenantId) ?? b.tenantId} (${b.customers})`).join(' · '),
    ]),
  ]))

  writeFileSync(path.join(dir, 'comercios.csv'), csv([
    ['comercio', 'clientes', 'recurrentes', 'pedidos', 'facturacion_pesos', 'dist_promedio_km', 'dist_mediana_km', 'dist_p75_km', 'dist_p90_km',
      ...DISTANCE_BUCKETS.map((b) => `clientes_${b.id}_km`), 'barrios_principales'],
    ...report.tenants.map((t) => [
      t.name, show(t.customers), show(t.recurring), t.orders, Math.round(t.revenueCents / 100),
      t.distance.avgKm ?? '', t.distance.p50Km ?? '', t.distance.p75Km ?? '', t.distance.p90Km ?? '',
      ...DISTANCE_BUCKETS.map((b) => show(t.distance.buckets[b.id])),
      t.topZones.slice(0, 5).map((z) => `${z.name} (${z.customers})`).join(' · '),
    ]),
  ]))

  writeFileSync(path.join(dir, 'sedes.csv'), csv([
    ['comercio', 'sede', 'clientes', 'dist_promedio_km', 'dist_mediana_km', 'dist_p90_km', ...DISTANCE_BUCKETS.map((b) => `clientes_${b.id}_km`)],
    ...report.tenants.flatMap((t) => t.locations.map((l) => [
      t.name, l.name, show(l.customers), l.distance.avgKm ?? '', l.distance.p50Km ?? '', l.distance.p90Km ?? '',
      ...DISTANCE_BUCKETS.map((b) => show(l.distance.buckets[b.id])),
    ])),
  ]))

  writeFileSync(path.join(dir, 'cruces.csv'), csv([
    ['comercio_a', 'comercio_b', 'clientes_compartidos'],
    ...report.pairs.map((p) => [p.nameA, p.nameB, show(p.sharedCustomers)]),
  ]))

  writeFileSync(path.join(dir, 'celdas.csv'), csv([
    ['celda', 'lat_centro', 'lng_centro', 'zona', 'clientes', 'recurrentes'],
    ...report.cells.map((c) => [c.key, c.center.lat.toFixed(5), c.center.lng.toFixed(5), c.zoneId, c.customers, c.recurring]),
  ]))

  const t = report.totals
  const top = report.zones.filter((z) => z.customers !== null).slice(0, 15)
  const md: string[] = [
    `# Mapa de demanda de la ciudad`,
    ``,
    `Período: ${report.from.toISOString().slice(0, 10)} a ${report.to.toISOString().slice(0, 10)} (${months} meses). Solo pedidos con envío.`,
    ``,
    `- Comercios con envíos: **${t.tenants}**`,
    `- Clientes únicos: **${t.customers}** · recurrentes (2+ pedidos): **${t.recurring}** · piden a 2+ comercios: **${t.crossCustomers}**`,
    `- Pedidos: **${t.orders}** · facturación: **${pesos(t.revenueCents)}**`,
    `- Pedidos descartados (sin cliente identificable o sin ubicación válida): ${t.skippedOrders}`,
    ``,
    `## Barrios y partidos con más clientes`,
    ``,
    `| # | Zona | Clientes | Recurrentes | Cruzados | Pedidos | Dist. prom. |`,
    `|---|---|---|---|---|---|---|`,
    ...top.map((z, i) => `| ${i + 1} | ${z.name}${z.kind === 'partido' ? ' (PBA)' : ''} | ${show(z.customers)} | ${show(z.recurring)} | ${show(z.crossCustomers)} | ${z.orders} | ${km(z.avgDistanceKm)} |`),
    ``,
    `## Distancia de los clientes a cada comercio`,
    ``,
    `| Comercio | Clientes | Mediana | 75 % vive a menos de | 90 % vive a menos de |`,
    `|---|---|---|---|---|`,
    ...report.tenants.map((c) => `| ${c.name} | ${show(c.customers)} | ${km(c.distance.p50Km)} | ${km(c.distance.p75Km)} | ${km(c.distance.p90Km)} |`),
    ``,
    `## Clientes compartidos entre comercios`,
    ``,
    ...(report.pairs.length
      ? report.pairs.slice(0, 15).map((p) => `- ${p.nameA} + ${p.nameB}: ${show(p.sharedCustomers)}`)
      : ['- Ningún cliente pidió a más de un comercio en el período.']),
    ``,
    `---`,
    `Conteos menores a ${report.minCustomers} se muestran como «<5» para que nadie pueda deducir dónde vive una persona.`,
    `Fuentes de límites: ${report.sources.join(' · ')}.`,
  ]
  writeFileSync(path.join(dir, 'resumen.md'), md.join('\n') + '\n')
}

async function run() {
  const months = Number(arg('months') ?? 6)
  if (!Number.isFinite(months) || months <= 0) throw new Error('--months inválido')
  const to = new Date()
  const from = new Date(to)
  from.setMonth(from.getMonth() - months)
  const outDir = arg('out') ?? path.join(os.homedir(), 'takeasygo-respaldos', 'city-map', to.toISOString().slice(0, 10))

  const uri = process.env.MONGODB_URI
  if (!uri) throw new Error('Falta MONGODB_URI (apps/saas/.env.local)')
  await mongoose.connect(uri)
  const db = mongoose.connection.db!

  const { orders, tenants, locations, skippedOrders } = await collectCityDemandInputs(db, { from, to })
  await mongoose.disconnect()

  const report = buildCityDemandReport({ orders, tenants, locations, from, to, skippedOrders })
  writeOutputs(outDir, report, months)

  const t = report.totals
  console.log(`Pedidos con envío: ${t.orders} · clientes: ${t.customers} · recurrentes: ${t.recurring} · cruzados: ${t.crossCustomers} · comercios: ${t.tenants} · descartados: ${t.skippedOrders}`)
  console.log(`Salida: ${outDir}`)
}

run().catch(async (err) => {
  console.error(err instanceof Error ? err.message : err)
  await mongoose.disconnect().catch(() => {})
  process.exit(1)
})
