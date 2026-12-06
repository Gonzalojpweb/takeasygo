'use client'

// ── Mapa de la ciudad (superadmin) ──────────────────────────────────────────
// Dónde se concentran los clientes de la red, cuántos repiten, cuántos piden a
// más de un comercio, a qué distancia viven de cada comercio y en qué barrios
// hay muchos clientes y pocas sedes (por dónde crecer). Todo sale de una foto
// agregada (CityDemandSnapshot): ningún dato personal llega hasta acá.

import { useMemo, useState, useTransition, useRef } from 'react'
import dynamic from 'next/dynamic'
import { useRouter } from 'next/navigation'
import { Loader2, MapPinned, RefreshCw, Repeat, Shuffle, Store, Users } from 'lucide-react'
import { toast } from 'sonner'
import { DISTANCE_BUCKETS, type CityDemandReport, type ZoneRow } from '@/lib/city-map/core'
import { cn } from '@/lib/utils'
import type { ZoneValue } from './CityDemandMap'

const CityDemandMap = dynamic(() => import('./CityDemandMap'), {
  ssr: false,
  loading: () => <div className="h-[460px] w-full animate-pulse rounded-2xl border border-border bg-muted/40" />,
})

export interface SnapshotProps {
  id: string
  months: number
  createdAt: string
  createdBy: string
  report: CityDemandReport
}

type Metric = 'customers' | 'recurring' | 'crossCustomers'
const METRICS: { id: Metric; label: string }[] = [
  { id: 'customers', label: 'Clientes' },
  { id: 'recurring', label: 'Recurrentes' },
  { id: 'crossCustomers', label: 'Piden a 2+ comercios' },
]
const PERIODS = [3, 6, 12] as const

const fmt = (n: number) => n.toLocaleString('es-AR')
const show = (n: number | null | undefined) => (n == null ? '<5' : fmt(n))
const km = (n: number | null | undefined) => (n == null ? '—' : `${n.toFixed(1).replace('.', ',')} km`)
const pesos = (cents: number) => `$${fmt(Math.round(cents / 100))}`
const date = (iso: string) => new Date(iso).toLocaleString('es-AR', { dateStyle: 'medium', timeStyle: 'short' })

export default function CityDemandDashboard({ current, previous }: { current: SnapshotProps | null; previous: SnapshotProps | null }) {
  const router = useRouter()
  const [months, setMonths] = useState<number>(current?.months ?? 6)
  const [generating, setGenerating] = useState(false)
  const [, startTransition] = useTransition()
  const [metric, setMetric] = useState<Metric>('customers')
  const [tenantFilter, setTenantFilter] = useState<string>('')
  const [showCells, setShowCells] = useState(false)
  const [selectedZoneId, setSelectedZoneId] = useState<string | null>(null)

  // Un clic a la vez: el doble clic mandaba dos pedidos y el segundo chocaba
  // con el límite de una foto por minuto.
  const inFlight = useRef(false)
  async function generate() {
    if (inFlight.current) return
    inFlight.current = true
    setGenerating(true)
    try {
      const res = await fetch('/api/superadmin/city-map', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ months }),
      })
      const data = await res.json().catch(() => ({}))
      // 06/12/2026: un segundo clic dentro del mismo minuto (doble clic) no es
      // un error: la foto ya se generó y se muestra la última.
      if (res.status === 429 && data.code === 'too_soon') {
        toast.info('La foto se actualizó hace menos de un minuto: ya estás viendo la última.')
        startTransition(() => router.refresh())
        return
      }
      if (!res.ok) throw new Error(data.error ?? 'No se pudo generar la foto')
      toast.success(`Foto actualizada: ${fmt(data.snapshot?.totals?.customers ?? 0)} clientes`)
      startTransition(() => router.refresh())
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo generar la foto')
    } finally {
      inFlight.current = false
      setGenerating(false)
    }
  }

  const report = current?.report ?? null
  const tenantName = useMemo(() => new Map((report?.tenants ?? []).map((t) => [t.tenantId, t.name])), [report])
  const previousZones = useMemo(() => new Map((previous?.report.zones ?? []).map((z) => [z.zoneId, z])), [previous])

  /** Valor de una zona según la métrica y el comercio elegidos. */
  const zoneValue = (z: ZoneRow): number | null => {
    if (tenantFilter) return z.byTenant.find((b) => b.tenantId === tenantFilter)?.customers ?? null
    return z[metric]
  }
  const metricLabel = tenantFilter ? `clientes de ${tenantName.get(tenantFilter) ?? 'el comercio'}` : METRICS.find((m) => m.id === metric)!.label.toLowerCase()

  const { values, max, ranking } = useMemo(() => {
    const v: Record<string, ZoneValue> = {}
    let mx = 0
    const rows = (report?.zones ?? []).filter((z) => z.kind !== 'fuera')
    for (const z of rows) {
      const n = zoneValue(z)
      if (n != null) mx = Math.max(mx, n)
      v[z.zoneId] = { value: n, label: n == null ? `Menos de ${report?.minCustomers ?? 5} ${metricLabel}` : `${fmt(n)} ${metricLabel}` }
    }
    const sorted = [...(report?.zones ?? [])].sort((a, b) => (zoneValue(b) ?? 0) - (zoneValue(a) ?? 0) || (b.customers ?? 0) - (a.customers ?? 0))
    return { values: v, max: mx, ranking: sorted }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [report, metric, tenantFilter])

  const selectedZone = selectedZoneId ? report?.zones.find((z) => z.zoneId === selectedZoneId) ?? null : null

  if (!current || !report) {
    return (
      <div className="space-y-6">
        <Header months={months} setMonths={setMonths} generating={generating} onGenerate={generate} current={null} />
        <div className="rounded-2xl border border-dashed border-border bg-card p-10 text-center">
          <MapPinned className="mx-auto mb-3 text-primary" size={32} />
          <p className="font-semibold text-foreground">Todavía no hay ninguna foto del mapa.</p>
          <p className="mt-1 text-sm text-muted-foreground">Tocá «Actualizar» para leer los pedidos con envío de toda la red y armar la primera.</p>
        </div>
      </div>
    )
  }

  const t = report.totals
  const prevT = previous?.report.totals
  const delta = (now: number, before: number | undefined) => (before === undefined ? null : now - before)
  const kpis = [
    { label: 'Clientes', value: t.customers, delta: delta(t.customers, prevT?.customers), icon: Users, sub: `${fmt(t.orders)} pedidos · ${pesos(t.revenueCents)}` },
    { label: 'Recurrentes (2+ pedidos)', value: t.recurring, delta: delta(t.recurring, prevT?.recurring), icon: Repeat, sub: t.customers ? `${Math.round((t.recurring / t.customers) * 100)} % de los clientes` : '' },
    { label: 'Piden a 2+ comercios', value: t.crossCustomers, delta: delta(t.crossCustomers, prevT?.crossCustomers), icon: Shuffle, sub: 'Base del consumo cruzado' },
    { label: 'Comercios con envíos', value: t.tenants, delta: delta(t.tenants, prevT?.tenants), icon: Store, sub: `${fmt(report.coverage.reduce((s, c) => s + c.locations, 0))} sedes ubicadas en el área` },
  ]

  return (
    <div className="space-y-6">
      <Header months={months} setMonths={setMonths} generating={generating} onGenerate={generate} current={current} />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {kpis.map((k) => (
          <div key={k.label} className="rounded-2xl border border-border bg-card p-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
              <k.icon size={14} className="text-primary" />
              {k.label}
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-2xl font-bold text-foreground">{fmt(k.value)}</span>
              {k.delta !== null && k.delta !== 0 && (
                <span className={cn('text-xs font-semibold', k.delta > 0 ? 'text-emerald-600' : 'text-rose-600')}>
                  {k.delta > 0 ? '+' : ''}{fmt(k.delta)}
                </span>
              )}
            </div>
            {k.sub && <div className="mt-0.5 text-xs text-muted-foreground">{k.sub}</div>}
          </div>
        ))}
      </div>

      {/* Filtros del mapa */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex gap-1 rounded-xl border border-border bg-muted/40 p-1" role="group" aria-label="Qué mostrar">
          {METRICS.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => { setMetric(m.id); setTenantFilter('') }}
              className={cn(
                'rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors',
                !tenantFilter && metric === m.id ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
              )}
              aria-pressed={!tenantFilter && metric === m.id}
            >
              {m.label}
            </button>
          ))}
        </div>
        <select
          value={tenantFilter}
          onChange={(e) => setTenantFilter(e.target.value)}
          className="rounded-xl border border-border bg-background px-3 py-2 text-sm"
          aria-label="Comercio"
        >
          <option value="">Toda la red</option>
          {report.tenants.filter((x) => x.customers !== null).map((x) => (
            <option key={x.tenantId} value={x.tenantId}>{x.name}</option>
          ))}
        </select>
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          <input type="checkbox" checked={showCells} onChange={(e) => setShowCells(e.target.checked)} className="accent-primary" />
          Focos de {report.gridMeters} m ({report.cells.length})
        </label>
      </div>

      <div className="grid gap-4 xl:grid-cols-[1fr_340px]">
        <CityDemandMap
          values={values}
          max={max}
          cells={report.cells}
          showCells={showCells}
          selectedZoneId={selectedZoneId}
          onSelectZone={setSelectedZoneId}
        />
        <ZoneDetail zone={selectedZone} previous={selectedZone ? previousZones.get(selectedZone.zoneId) ?? null : null} tenantName={tenantName} onClose={() => setSelectedZoneId(null)} />
      </div>

      {/* Ranking */}
      <Section title="Barrios y partidos" hint={`Ordenado por ${metricLabel}. La variación compara con la foto anterior.`}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr className="border-b border-border">
                <th className="py-2 pr-3 font-semibold">Zona</th>
                <th className="py-2 pr-3 text-right font-semibold">Clientes</th>
                <th className="py-2 pr-3 text-right font-semibold">Var.</th>
                <th className="py-2 pr-3 text-right font-semibold">Recurrentes</th>
                <th className="py-2 pr-3 text-right font-semibold">2+ comercios</th>
                <th className="py-2 pr-3 text-right font-semibold">Pedidos</th>
                <th className="py-2 pr-3 text-right font-semibold">Sedes de la red</th>
                <th className="py-2 pr-3 text-right font-semibold">Dist. prom.</th>
                <th className="py-2 font-semibold">Comercios que más le venden</th>
              </tr>
            </thead>
            <tbody>
              {ranking.map((z) => {
                const before = previousZones.get(z.zoneId)
                const d = z.customers != null && before?.customers != null ? z.customers - before.customers : null
                return (
                  <tr
                    key={z.zoneId}
                    className={cn('cursor-pointer border-b border-border/60 hover:bg-muted/40', selectedZoneId === z.zoneId && 'bg-primary/5')}
                    onClick={() => setSelectedZoneId(z.kind === 'fuera' ? null : z.zoneId)}
                  >
                    <td className="py-2 pr-3 font-medium text-foreground">
                      {z.name}
                      {z.kind === 'partido' && <span className="ml-1 text-xs text-muted-foreground">PBA</span>}
                      {z.comuna && <span className="ml-1 text-xs text-muted-foreground">C{z.comuna}</span>}
                    </td>
                    <td className="py-2 pr-3 text-right font-semibold">{show(z.customers)}</td>
                    <td className={cn('py-2 pr-3 text-right text-xs font-semibold', d == null || d === 0 ? 'text-muted-foreground' : d > 0 ? 'text-emerald-600' : 'text-rose-600')}>
                      {d == null ? '—' : d === 0 ? '=' : `${d > 0 ? '+' : ''}${d}`}
                    </td>
                    <td className="py-2 pr-3 text-right">{show(z.recurring)}</td>
                    <td className="py-2 pr-3 text-right">{show(z.crossCustomers)}</td>
                    <td className="py-2 pr-3 text-right">{fmt(z.orders)}</td>
                    <td className="py-2 pr-3 text-right">{z.kind === 'fuera' ? '—' : z.networkLocations}</td>
                    <td className="py-2 pr-3 text-right">{km(z.avgDistanceKm)}</td>
                    <td className="py-2 text-xs text-muted-foreground">
                      {z.byTenant.slice(0, 3).map((b) => `${tenantName.get(b.tenantId) ?? '—'} (${b.customers})`).join(' · ') || '—'}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </Section>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Huecos de la red */}
        <Section title="Dónde crecer" hint="Zonas con muchos clientes y pocas sedes de la red (clientes por sede, contando una más).">
          {report.gaps.length === 0 ? (
            <Empty text="Todavía no hay zonas con 5 clientes o más." />
          ) : (
            <ol className="space-y-2">
              {report.gaps.slice(0, 10).map((g, i) => (
                <li key={g.zoneId}>
                  <button type="button" onClick={() => setSelectedZoneId(g.zoneId)} className="flex w-full items-center gap-3 rounded-xl px-2 py-1.5 text-left hover:bg-muted/40">
                    <span className="w-5 text-right text-xs font-bold text-muted-foreground">{i + 1}</span>
                    <span className="flex-1 text-sm font-medium text-foreground">{g.name}{g.kind === 'partido' && <span className="ml-1 text-xs text-muted-foreground">PBA</span>}</span>
                    <span className="text-xs text-muted-foreground">{fmt(g.customers)} clientes · {g.networkLocations} {g.networkLocations === 1 ? 'sede' : 'sedes'}</span>
                  </button>
                </li>
              ))}
            </ol>
          )}
        </Section>

        {/* Cruces */}
        <Section title="Clientes compartidos" hint="Pares de comercios con clientes que pidieron a los dos.">
          {report.pairs.length === 0 ? (
            <Empty text="Ningún cliente pidió a más de un comercio en el período." />
          ) : (
            <ul className="space-y-1.5 text-sm">
              {report.pairs.slice(0, 12).map((p) => (
                <li key={`${p.tenantA}-${p.tenantB}`} className="flex items-center justify-between gap-3">
                  <span className="text-foreground">{p.nameA} <span className="text-muted-foreground">+</span> {p.nameB}</span>
                  <span className="font-semibold">{show(p.sharedCustomers)}</span>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>

      {/* Distancias */}
      <Section title="Distancia de los clientes a cada comercio" hint="Desde la zona habitual de cada cliente hasta la sede que más le vendió.">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr className="border-b border-border">
                <th className="py-2 pr-3 font-semibold">Comercio</th>
                <th className="py-2 pr-3 text-right font-semibold">Clientes</th>
                <th className="py-2 pr-3 text-right font-semibold">Mediana</th>
                <th className="py-2 pr-3 text-right font-semibold">75 %</th>
                <th className="py-2 pr-3 text-right font-semibold">90 %</th>
                <th className="py-2 font-semibold">Clientes por distancia</th>
              </tr>
            </thead>
            <tbody>
              {report.tenants.map((x) => (
                <tr key={x.tenantId} className="border-b border-border/60">
                  <td className="py-2 pr-3 font-medium text-foreground">
                    {x.name}
                    {x.locations.length > 1 && <span className="ml-1 text-xs text-muted-foreground">{x.locations.length} sedes</span>}
                  </td>
                  <td className="py-2 pr-3 text-right font-semibold">{show(x.customers)}</td>
                  <td className="py-2 pr-3 text-right">{km(x.distance.p50Km)}</td>
                  <td className="py-2 pr-3 text-right">{km(x.distance.p75Km)}</td>
                  <td className="py-2 pr-3 text-right">{km(x.distance.p90Km)}</td>
                  <td className="py-2">
                    <DistanceBar buckets={x.distance.buckets} total={x.distance.customers} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-3 flex flex-wrap gap-3 text-xs text-muted-foreground">
          {DISTANCE_BUCKETS.map((b, i) => (
            <span key={b.id} className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: BUCKET_COLORS[i] }} />{b.label}</span>
          ))}
        </div>
      </Section>

      <p className="text-xs text-muted-foreground">
        Solo pedidos con envío (retiro y salón no tienen dirección): la zona de cada cliente es donde recibe sus pedidos.
        Ningún dato personal se guarda ni se muestra: conteos menores a {report.minCustomers} aparecen como «&lt;5».
        Pedidos sin cliente identificable o sin ubicación válida: {fmt(t.skippedOrders)}.
        Límites: {report.sources.join(' · ')}.
      </p>
    </div>
  )
}

const BUCKET_COLORS = ['#C2360B', '#F7663A', '#FF9C78', '#FFC7B2', '#D9D3EA', '#A9A3C2']

function DistanceBar({ buckets, total }: { buckets: Record<string, number | null>; total: number }) {
  if (total < 5) return <span className="text-xs text-muted-foreground">Menos de 5 clientes</span>
  const known = DISTANCE_BUCKETS.map((b) => buckets[b.id] ?? 0)
  const sum = known.reduce((s, n) => s + n, 0) || 1
  return (
    <div className="flex h-3 w-full min-w-[160px] overflow-hidden rounded-full bg-muted" title={DISTANCE_BUCKETS.map((b) => `${b.label}: ${show(buckets[b.id])}`).join(' · ')}>
      {known.map((n, i) => n > 0 && <div key={i} style={{ width: `${(n / sum) * 100}%`, background: BUCKET_COLORS[i] }} />)}
    </div>
  )
}

function Header({ months, setMonths, generating, onGenerate, current }: {
  months: number
  setMonths: (m: number) => void
  generating: boolean
  onGenerate: () => void
  current: SnapshotProps | null
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-foreground">
          <MapPinned size={24} className="text-primary" />
          Mapa de la ciudad
        </h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Dónde se concentran los clientes de la red por barrio de CABA y partido del conurbano cercano: para el consumo cruzado y para decidir por dónde crecer.
        </p>
        {current && (
          <p className="mt-1 text-xs text-muted-foreground">
            Foto del {date(current.createdAt)} · últimos {current.months} meses · generada por {current.createdBy}
          </p>
        )}
      </div>
      <div className="flex items-center gap-2">
        <div className="flex gap-1 rounded-xl border border-border bg-muted/40 p-1" role="group" aria-label="Período">
          {PERIODS.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setMonths(p)}
              className={cn('rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors', p === months ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground')}
              aria-pressed={p === months}
            >
              {p} meses
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={onGenerate}
          disabled={generating}
          className="flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition-opacity disabled:opacity-60"
        >
          {generating ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />}
          {generating ? 'Leyendo la red…' : 'Actualizar'}
        </button>
      </div>
    </div>
  )
}

function ZoneDetail({ zone, previous, tenantName, onClose }: {
  zone: ZoneRow | null
  previous: ZoneRow | null
  tenantName: Map<string, string>
  onClose: () => void
}) {
  if (!zone) {
    return (
      <div className="rounded-2xl border border-border bg-card p-5 text-sm text-muted-foreground">
        Tocá un barrio en el mapa o en la tabla para ver su detalle.
      </div>
    )
  }
  const rows: [string, string][] = [
    ['Clientes', show(zone.customers)],
    ['Foto anterior', previous ? show(previous.customers) : '—'],
    ['Recurrentes', show(zone.recurring)],
    ['Piden a 2+ comercios', show(zone.crossCustomers)],
    ['Pedidos', fmt(zone.orders)],
    ['Facturación', pesos(zone.revenueCents)],
    ['Distancia promedio a sus comercios', km(zone.avgDistanceKm)],
    ['Sedes de la red en la zona', String(zone.networkLocations)],
  ]
  return (
    <div className="rounded-2xl border border-border bg-card p-5">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-lg font-bold text-foreground">{zone.name}</h3>
          <p className="text-xs text-muted-foreground">{zone.kind === 'partido' ? 'Partido del conurbano' : `Barrio de CABA${zone.comuna ? ` · Comuna ${zone.comuna}` : ''}`}</p>
        </div>
        <button type="button" onClick={onClose} className="text-xs font-semibold text-muted-foreground hover:text-foreground">Cerrar</button>
      </div>
      <dl className="mt-4 space-y-1.5 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-3">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="font-semibold text-foreground">{v}</dd>
          </div>
        ))}
      </dl>
      <h4 className="mt-4 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Comercios que le venden</h4>
      {zone.byTenant.length === 0 ? (
        <p className="mt-1 text-sm text-muted-foreground">Ningún comercio llega a 5 clientes en la zona.</p>
      ) : (
        <ul className="mt-1 space-y-1 text-sm">
          {zone.byTenant.map((b) => (
            <li key={b.tenantId} className="flex justify-between gap-3">
              <span className="text-foreground">{tenantName.get(b.tenantId) ?? '—'}</span>
              <span className="font-semibold">{fmt(b.customers)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-border bg-card p-5">
      <h2 className="text-base font-bold text-foreground">{title}</h2>
      {hint && <p className="mb-3 mt-0.5 text-xs text-muted-foreground">{hint}</p>}
      {children}
    </section>
  )
}

function Empty({ text }: { text: string }) {
  return <p className="text-sm text-muted-foreground">{text}</p>
}
