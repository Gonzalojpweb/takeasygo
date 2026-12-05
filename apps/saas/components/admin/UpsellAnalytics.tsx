'use client'

import { useMemo, useState } from 'react'
import { TrendingUp, ShoppingBag, Zap, DollarSign, ArrowUpRight, ArrowDownRight, UtensilsCrossed, ShoppingCart, Megaphone, Trophy } from 'lucide-react'
import { toPesos } from '@takeasygo/business/browser'
import { cn } from '@/lib/utils'

interface UpsellRow {
  name: string
  source: string
  adds: number
  conversions: number
  conversionRate: number
  revenue: number
}

/** Variación vs el período anterior. `null` = sin base comparable. */
export interface UpsellDeltas {
  adds: number | null
  conversions: number | null
  conversionRate: number | null
  revenue: number | null
}

interface Props {
  totalAdds: number
  totalConversions: number
  totalRevenue: number
  overallConversionRate: number
  /** Rango activo del filtro, ej. "últimos 7 días" o "2026-09-01 → 2026-09-30". */
  periodLabel: string
  /** Label del período con el que se compara. */
  prevLabel?: string
  deltas?: UpsellDeltas
  rows: UpsellRow[]
}

const SOURCE_LABELS: Record<string, string> = {
  upsell_sheet: 'Sugerencia del menú',
  checkout_banner: 'Banner del checkout',
  checkout_combos: 'Combinados del checkout',
  best_sellers: 'Catálogo',
}

// 04/12/2026: cada recomendación por separado, para ver cuál vende más.
//   · upsell_sheet:    la sugerencia que aparece en el menú al agregar un plato.
//   · checkout_combos: «Lo que otros combinaron con tu pedido», en el checkout
//                      (nuevo, desde el 04/12/2026).
//   · checkout_banner: el banner viejo del checkout (hasta el 03/12/2026);
//                      solo se muestra si tiene datos en el período.
const CHANNELS = [
  { source: 'upsell_sheet', title: 'Sugerencia en el menú', where: 'Al agregar un plato, en la carta', icon: UtensilsCrossed, color: '#f74211' },
  { source: 'checkout_combos', title: 'Combinados en el checkout', where: '«Lo que otros combinaron con tu pedido»', icon: ShoppingCart, color: '#7c3aed' },
  { source: 'checkout_banner', title: 'Banner del checkout (anterior)', where: 'Reemplazado el 04/12/2026', icon: Megaphone, color: '#64748b' },
] as const

interface ChannelStats { adds: number; conversions: number; revenue: number; conversionRate: number; products: number }

function channelStats(rows: UpsellRow[], source: string): ChannelStats {
  const mine = rows.filter((r) => r.source === source)
  const adds = mine.reduce((s, r) => s + r.adds, 0)
  const conversions = mine.reduce((s, r) => s + r.conversions, 0)
  const revenue = mine.reduce((s, r) => s + r.revenue, 0)
  return { adds, conversions, revenue, conversionRate: adds > 0 ? Math.round((conversions / adds) * 100) : 0, products: mine.length }
}

export default function UpsellAnalytics({
  totalAdds,
  totalConversions,
  totalRevenue,
  overallConversionRate,
  periodLabel,
  prevLabel,
  deltas,
  rows,
}: Props) {
  const [filter, setFilter] = useState<string>('all')
  const channels = useMemo(() => {
    const list = CHANNELS.map((c) => ({ ...c, stats: channelStats(rows, c.source) }))
      // El banner viejo solo aparece si tiene datos; las dos vigentes, siempre.
      .filter((c) => c.source !== 'checkout_banner' || c.stats.adds > 0 || c.stats.conversions > 0)
    const totalRev = list.reduce((s, c) => s + c.stats.revenue, 0)
    const best = [...list].sort((a, b) => b.stats.revenue - a.stats.revenue || b.stats.conversionRate - a.stats.conversionRate)[0]
    return { list, totalRev, bestSource: best && best.stats.revenue > 0 ? best.source : null }
  }, [rows])
  const visibleRows = filter === 'all' ? rows : rows.filter((r) => r.source === filter)

  if (totalAdds === 0) {
    return (
      <div className="rounded-2xl border border-dashed p-8 text-center text-muted-foreground text-sm">
        <Zap size={28} className="mx-auto mb-3 opacity-30" />
        <p className="font-semibold">Sin datos de upselling aún</p>
        <p className="mt-1 opacity-60">
          Los datos aparecerán cuando los clientes agreguen productos sugeridos durante {periodLabel}.
        </p>
      </div>
    )
  }

  const hasDeltas = Boolean(
    deltas &&
      (deltas.adds !== null ||
        deltas.conversions !== null ||
        deltas.revenue !== null ||
        deltas.conversionRate !== null)
  )

  return (
    <div className="space-y-4">
      {/* KPI cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <KpiCard
          icon={<ShoppingBag size={16} />}
          label="Agregados via upsell"
          value={totalAdds.toLocaleString('es-AR')}
          sub={periodLabel}
          delta={deltas?.adds ?? null}
        />
        <KpiCard
          icon={<TrendingUp size={16} />}
          label="Convertidos (pagados)"
          value={totalConversions.toLocaleString('es-AR')}
          sub="órdenes aprobadas"
          delta={deltas?.conversions ?? null}
        />
        <KpiCard
          icon={<Zap size={16} />}
          label="Tasa de conversión"
          value={`${overallConversionRate}%`}
          sub="agregado → pagado"
          highlight={overallConversionRate >= 50}
          delta={deltas?.conversionRate ?? null}
          deltaUnit="pts"
        />
        <KpiCard
          icon={<DollarSign size={16} />}
          label="Revenue upsell"
          value={`$${toPesos(totalRevenue).toLocaleString('es-AR')}`}
          sub="de órdenes aprobadas"
          delta={deltas?.revenue ?? null}
        />
      </div>

      {hasDeltas && prevLabel && (
        <p className="text-[11px] text-muted-foreground -mt-1">Variación contra {prevLabel}</p>
      )}

      {/* ¿Qué recomendación vende más? */}
      <div className="rounded-2xl border overflow-hidden">
        <div className="px-4 py-3 border-b bg-muted/30">
          <p className="text-xs font-bold uppercase tracking-widest text-muted-foreground">¿Qué recomendación vende más?</p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">Lo que se agregó desde cada recomendación y cuánto terminó pagado · {periodLabel}</p>
        </div>
        <div className={cn('grid gap-px bg-border', channels.list.length >= 3 ? 'md:grid-cols-3' : 'md:grid-cols-2')}>
          {channels.list.map((c) => {
            const Icon = c.icon
            const share = channels.totalRev > 0 ? Math.round((c.stats.revenue / channels.totalRev) * 100) : 0
            const isBest = channels.bestSource === c.source
            const empty = c.stats.adds === 0 && c.stats.conversions === 0
            return (
              <div key={c.source} className="relative bg-card p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl" style={{ background: `${c.color}14`, color: c.color }}>
                      <Icon size={17} />
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-bold leading-tight">{c.title}</p>
                      <p className="text-[11px] text-muted-foreground truncate">{c.where}</p>
                    </div>
                  </div>
                  {isBest && (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] font-black text-amber-700">
                      <Trophy size={11} /> La que más vende
                    </span>
                  )}
                </div>

                {empty ? (
                  <p className="mt-4 text-xs text-muted-foreground">Todavía sin ventas en este período.</p>
                ) : (
                  <>
                    <p className="mt-4 text-2xl font-black tracking-tight tabular-nums">${toPesos(c.stats.revenue).toLocaleString('es-AR')}</p>
                    <p className="text-[11px] text-muted-foreground">vendido (órdenes pagadas)</p>
                    <div className="mt-3 h-2 overflow-hidden rounded-full bg-muted" aria-label={`${share}% de lo vendido por recomendaciones`}>
                      <div className="h-full rounded-full transition-all" style={{ width: `${share}%`, background: c.color }} />
                    </div>
                    <p className="mt-1 text-[11px] text-muted-foreground">{share}% de lo vendido por recomendaciones</p>
                    <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                      <div className="rounded-lg bg-muted/40 py-1.5">
                        <p className="text-[10px] text-muted-foreground">Agregados</p>
                        <p className="text-sm font-bold tabular-nums">{c.stats.adds}</p>
                      </div>
                      <div className="rounded-lg bg-muted/40 py-1.5">
                        <p className="text-[10px] text-muted-foreground">Pagados</p>
                        <p className="text-sm font-bold tabular-nums">{c.stats.conversions}</p>
                      </div>
                      <div className="rounded-lg bg-muted/40 py-1.5">
                        <p className="text-[10px] text-muted-foreground">Conversión</p>
                        <p className="text-sm font-bold tabular-nums" style={{ color: c.stats.conversionRate >= 50 ? '#22c55e' : undefined }}>{c.stats.conversionRate}%</p>
                      </div>
                    </div>
                  </>
                )}
              </div>
            )
          })}
        </div>
      </div>

      {/* Tabla por ítem */}
      {rows.length > 0 && (
        <div className="rounded-2xl border overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b bg-muted/30">
            <p className="text-xs font-bold uppercase tracking-widest text-muted-foreground">
              Detalle por producto
            </p>
            <div className="flex flex-wrap gap-1.5">
              {[{ source: 'all', title: 'Todas' }, ...channels.list.map((c) => ({ source: c.source, title: SOURCE_LABELS[c.source] ?? c.title }))].map((f) => (
                <button
                  key={f.source}
                  type="button"
                  onClick={() => setFilter(f.source)}
                  className={cn(
                    'rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors',
                    filter === f.source ? 'border-foreground bg-foreground text-background' : 'border-border text-muted-foreground hover:bg-muted',
                  )}
                >
                  {f.title}
                </button>
              ))}
            </div>
          </div>
          <div className="divide-y">
            {visibleRows.length === 0 && (
              <p className="px-4 py-6 text-center text-xs text-muted-foreground">Sin productos de esta recomendación en el período.</p>
            )}
            {visibleRows.slice(0, 10).map((row, i) => (
              <div key={i} className="flex items-center gap-3 px-4 py-3">
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold truncate">{row.name}</p>
                  <span
                    className="inline-block text-xs px-1.5 py-0.5 rounded-full mt-0.5 font-medium"
                    style={(() => {
                      const ch = CHANNELS.find((c) => c.source === row.source)
                      return ch ? { background: `${ch.color}14`, color: ch.color } : undefined
                    })()}
                  >
                    {SOURCE_LABELS[row.source] ?? row.source}
                  </span>
                </div>
                <div className="flex items-center gap-4 text-right flex-shrink-0">
                  <div className="hidden sm:block">
                    <p className="text-xs text-muted-foreground">Agregados</p>
                    <p className="text-sm font-bold">{row.adds}</p>
                  </div>
                  <div className="hidden sm:block">
                    <p className="text-xs text-muted-foreground">Pagados</p>
                    <p className="text-sm font-bold">{row.conversions}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Conversión</p>
                    <p
                      className="text-sm font-bold"
                      style={{ color: row.conversionRate >= 50 ? '#22c55e' : undefined }}
                    >
                      {row.conversionRate}%
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Revenue</p>
                    <p className="text-sm font-bold">${toPesos(row.revenue).toLocaleString('es-AR')}</p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function KpiCard({
  icon,
  label,
  value,
  sub,
  highlight = false,
  delta = null,
  deltaUnit = 'pct',
}: {
  icon: React.ReactNode
  label: string
  value: string
  sub: string
  highlight?: boolean
  /** Variación vs el período anterior; `null` no renderiza la pill. */
  delta?: number | null
  deltaUnit?: 'pct' | 'pts'
}) {
  const showDelta = typeof delta === 'number' && Number.isFinite(delta)
  return (
    <div className="rounded-2xl border p-4 space-y-1">
      <div className="flex items-center gap-1.5 text-muted-foreground text-xs font-medium">
        {icon}
        {label}
      </div>
      <div className="flex items-start justify-between gap-2">
        <p
          className="text-2xl font-black tracking-tight"
          style={highlight ? { color: '#22c55e' } : undefined}
        >
          {value}
        </p>
        {showDelta && (
          <span
            className={cn(
              'mt-0.5 inline-flex shrink-0 items-center gap-0.5 rounded-full border px-1.5 py-0.5 text-[10px] font-black tabular-nums',
              delta > 0 && 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20',
              delta < 0 && 'bg-red-500/10 text-red-600 border-red-500/20',
              delta === 0 && 'bg-muted text-muted-foreground border-border'
            )}
          >
            {delta !== 0 &&
              (delta > 0 ? <ArrowUpRight size={11} strokeWidth={3} /> : <ArrowDownRight size={11} strokeWidth={3} />)}
            {delta > 0 ? '+' : ''}
            {delta}
            {deltaUnit === 'pts' ? ' pts' : '%'}
          </span>
        )}
      </div>
      <p className="text-xs text-muted-foreground">{sub}</p>
    </div>
  )
}
