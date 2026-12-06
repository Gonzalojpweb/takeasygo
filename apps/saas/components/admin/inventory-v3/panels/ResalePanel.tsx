'use client'

// ============================================================================
// Productos de reventa — «se vende tal cual», en bloque
// ============================================================================
// Bebidas, golosinas, cigarrillos, accesorios: no llevan receta. Se tildan,
// opcionalmente se carga cuánto cuesta cada unidad, y cada venta pasa a
// descontar 1 unidad de su stock, con costo y margen. El motor es el de las
// recetas (POST /inventory/resale): nada se pisa si ya había receta.
// ============================================================================

import { filterBySearch } from '@takeasygo/business/browser'
import { useMemo, useState } from 'react'
import { PackageCheck, Search } from 'lucide-react'
import { invApi } from '../data/api'
import { useResource } from '../data/useResource'
import type { RecipesData } from '../data/types'
import { EmptyBlock, ErrorBlock, LoadingBlock, Notice, Panel, Spinner, btnGhost, btnPrimary, btnSecondary, inputClass } from '../ui'
import { initialResaleSelection, resaleCandidates } from '@/lib/inventory/ui/resale'
import { parsePesosToCents } from '@/lib/inventory/ui/fields'
import { pesos } from '@/lib/inventory/ui/format'
import type { PanelProps } from './PanelHost'

interface ResaleResult {
  results: Array<{ menuItemId: string; name: string; status: 'linked' | 'skipped_has_recipe' | 'skipped_catalog' | 'not_found'; recipes: number }>
  linked: number
}

export default function ResalePanel({ ctx, onClose, onChanged, menuItemIds }: Omit<PanelProps, 'onSwitch'> & { onSwitch?: PanelProps['onSwitch']; menuItemIds: string[] | null }) {
  const view = useResource(`${ctx.tenantSlug}|resale-panel|${ctx.location.id}`, (signal) =>
    invApi<RecipesData>(ctx.tenantSlug, `recipes?locationId=${ctx.location.id}`, { signal }),
  )
  if (view.status === 'loading') {
    return (
      <Panel open onOpenChange={(o) => !o && onClose()} title="Productos de reventa">
        <LoadingBlock label="Cargando la carta" />
      </Panel>
    )
  }
  if (view.status === 'error' && !view.data) {
    return (
      <Panel open onOpenChange={(o) => !o && onClose()} title="Productos de reventa">
        <ErrorBlock error={view.error} onRetry={view.reload} what="la carta" />
      </Panel>
    )
  }
  return <Picker ctx={ctx} data={view.data!} requested={menuItemIds} onClose={onClose} onChanged={() => { onChanged(); view.reload() }} />
}

function Picker({ ctx, data, requested, onClose, onChanged }: { ctx: PanelProps['ctx']; data: RecipesData; requested: string[] | null; onClose: () => void; onChanged: () => void }) {
  const candidates = useMemo(() => resaleCandidates(data.items), [data.items])
  const [selected, setSelected] = useState<Set<string>>(() => initialResaleSelection(data.items, ctx.gastronomic, requested))
  const [costs, setCosts] = useState<Record<string, string>>({})
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<ResaleResult | null>(null)

  const q = query.trim().toLowerCase()
  // 06/12/2026: búsqueda compartida (sin tildes, por palabras; errores de tipeo si nada coincide).
  const visible = filterBySearch(candidates, q, (c) => [c.name, { text: c.categoryName, weight: 0.6 }])
  const byCategory = useMemo(() => {
    const m = new Map<string, typeof visible>()
    for (const c of visible) m.set(c.categoryName, [...(m.get(c.categoryName) ?? []), c])
    return [...m]
  }, [visible])

  const costKey = (menuItemId: string, variant: string | null) => `${menuItemId}|${variant ?? ''}`
  const invalidCost = Object.entries(costs).find(([, v]) => v.trim() && parsePesosToCents(v) === null)

  function toggle(id: string) {
    setSelected((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  }

  async function submit() {
    if (invalidCost) {
      setError('Revisá los costos: hay uno que no es un número.')
      return
    }
    setBusy(true)
    setError(null)
    const items = candidates
      .filter((c) => selected.has(c.menuItemId))
      .map((c) => {
        const base = parsePesosToCents(costs[costKey(c.menuItemId, null)] ?? '')
        const variantCosts: Record<string, number> = {}
        for (const v of c.variantStates) {
          const cents = parsePesosToCents(costs[costKey(c.menuItemId, v.name)] ?? '')
          if (cents !== null && cents > 0) variantCosts[v.name] = cents
        }
        return { menuItemId: c.menuItemId, unitCostCents: base && base > 0 ? base : null, ...(Object.keys(variantCosts).length ? { variantCosts } : {}) }
      })
    const res = await invApi<ResaleResult>(ctx.tenantSlug, 'resale', { method: 'POST', body: { locationId: ctx.location.id, items } })
    setBusy(false)
    if (!res.ok) {
      setError(res.error.message)
      return
    }
    setDone(res.data)
    onChanged()
    ctx.refreshCatalog()
  }

  if (done) {
    const skipped = done.results.filter((r) => r.status !== 'linked')
    return (
      <Panel open onOpenChange={(o) => !o && onClose()} title="Productos de reventa" footer={<button type="button" className={btnPrimary} onClick={onClose}>Listo</button>}>
        <div className="space-y-4">
          <Notice tone="success">
            {done.linked === 1 ? '1 producto quedó vinculado.' : `${done.linked} productos quedaron vinculados.`} Cada venta descuenta 1 unidad de su stock.
          </Notice>
          {skipped.length > 0 && (
            <Notice tone="info">
              {skipped.length === 1 ? '1 ítem no se tocó' : `${skipped.length} ítems no se tocaron`} porque ya tenían receta.
            </Notice>
          )}
          <div className="rounded-2xl border-2 border-border p-4 text-sm">
            <p className="font-bold">Lo que sigue</p>
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-muted-foreground">
              <li>Hacé el conteo inicial: cuántas unidades tenés hoy de cada uno («Productos» → Contar).</li>
              <li>Cuando llegue mercadería, registrala con su costo: el margen se actualiza solo.</li>
              <li>Mirá «Rentabilidad» para ver margen, ganancia y cuánto te queda de cada producto.</li>
            </ol>
          </div>
        </div>
      </Panel>
    )
  }

  return (
    <Panel
      open
      onOpenChange={(o) => !o && onClose()}
      title="Productos que se venden tal cual"
      description="Cada venta descuenta 1 unidad de su stock, con su costo y su margen."
      wide
      footer={
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={btnPrimary} disabled={busy || selected.size === 0} onClick={submit}>
            {busy && <Spinner label="Vinculando" />} Vincular {selected.size > 0 ? `${selected.size} ${selected.size === 1 ? 'producto' : 'productos'}` : ''}
          </button>
          <button type="button" className={btnGhost} onClick={onClose}>
            Cancelar
          </button>
        </div>
      }
    >
      <div className="space-y-5">
        {error && <Notice tone="error">{error}</Notice>}
        {candidates.length === 0 ? (
          <EmptyBlock icon={<PackageCheck size={28} />} title="No hay ítems pendientes">
            Todo lo de la carta ya tiene receta o es un producto del catálogo (esos descuentan solos).
          </EmptyBlock>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              {ctx.gastronomic
                ? 'Tildá lo que no se cocina: bebidas, golosinas, cigarrillos. Los platos llevan receta (no los tildes acá).'
                : 'Tildá los productos que vendés. El costo es opcional: si lo cargás, ves el margen desde hoy; si no, se toma de la primera compra que registres.'}
            </p>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="relative flex-1">
                <label htmlFor="resale-search" className="sr-only">Buscar</label>
                <Search size={18} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <input id="resale-search" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar producto o categoría…" className={`${inputClass} pl-10`} />
              </div>
              <button type="button" className={btnSecondary} onClick={() => setSelected(new Set(visible.map((c) => c.menuItemId)))}>
                Tildar {q ? 'los visibles' : 'todos'}
              </button>
              <button type="button" className={btnGhost} onClick={() => setSelected(new Set())}>
                Ninguno
              </button>
            </div>
            {byCategory.map(([category, list]) => (
              <fieldset key={category} className="space-y-2">
                <legend className="text-sm font-black">{category}</legend>
                <ul className="divide-y divide-border overflow-hidden rounded-2xl border-2 border-border">
                  {list.map((c) => {
                    const on = selected.has(c.menuItemId)
                    return (
                      <li key={c.menuItemId} className="px-4 py-3">
                        <label className="flex min-h-11 cursor-pointer items-center gap-3">
                          <input type="checkbox" className="size-5" checked={on} onChange={() => toggle(c.menuItemId)} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-bold">{c.name}</span>
                            <span className="block text-sm text-muted-foreground">
                              Precio {pesos(c.priceCents)}
                              {c.variantStates.length > 0 && ` · ${c.variantStates.length} variantes (cada una con su stock)`}
                            </span>
                          </span>
                          {on && c.variantStates.length === 0 && (
                            <CostInput id={costKey(c.menuItemId, null)} value={costs[costKey(c.menuItemId, null)] ?? ''} price={c.priceCents} onChange={(v) => setCosts({ ...costs, [costKey(c.menuItemId, null)]: v })} />
                          )}
                        </label>
                        {on && c.variantStates.length > 0 && (
                          <div className="mt-2 space-y-2 pl-8">
                            {c.variantStates.map((v) => (
                              <div key={v.name} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                                <span className="min-w-0 flex-1 truncate">{v.name} · {pesos(v.priceCents || c.priceCents)}</span>
                                <CostInput id={costKey(c.menuItemId, v.name)} value={costs[costKey(c.menuItemId, v.name)] ?? ''} price={v.priceCents || c.priceCents} onChange={(val) => setCosts({ ...costs, [costKey(c.menuItemId, v.name)]: val })} />
                              </div>
                            ))}
                          </div>
                        )}
                      </li>
                    )
                  })}
                </ul>
              </fieldset>
            ))}
          </>
        )}
      </div>
    </Panel>
  )
}

/** Costo por unidad con el margen al lado (en vivo). */
function CostInput({ id, value, price, onChange }: { id: string; value: string; price: number; onChange: (v: string) => void }) {
  const cents = value.trim() ? parsePesosToCents(value) : null
  const margin = cents !== null && cents > 0 && price > 0 ? Math.round(((price - cents) / price) * 1000) / 10 : null
  return (
    <span className="flex items-center gap-2">
      <label htmlFor={`cost-${id}`} className="sr-only">Costo por unidad</label>
      <input
        id={`cost-${id}`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onClick={(e) => e.stopPropagation()}
        inputMode="decimal"
        placeholder="Costo $"
        className={`${inputClass} w-28`}
        aria-invalid={value.trim() !== '' && cents === null}
      />
      <span className={`w-16 text-right text-xs font-bold tabular-nums ${margin !== null && margin < 0 ? 'text-red-700 dark:text-red-300' : 'text-muted-foreground'}`}>
        {margin === null ? '' : `${margin.toLocaleString('es-AR', { maximumFractionDigits: 1 })} %`}
      </span>
    </span>
  )
}
