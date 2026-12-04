'use client'

// Superadmin → detalle de un influencer (04/12/2026): condiciones editables y
// sus comercios con las acciones (verificar Mercado Pago, reactivar, rechazar,
// cargar la implementación cobrada y marcar la comisión como pagada).

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import { ArrowLeft, Copy, Loader2, RefreshCw } from 'lucide-react'
import { cn } from '@/lib/utils'
import { money } from './InfluencersManager'

type Status = 'registered' | 'approved' | 'installed' | 'expired' | 'rejected'
interface Row {
  id: string; business: string; slug: string; plan: string; registeredAt: string; status: Status; statusLabel: string; reason: string
  source: 'link' | 'lead' | 'manual'; clickedAt: string | null; windowDays: number
  mp: { real: boolean | null; detail: string; checkedAt: string | null } | null
  implementation: { amountCents: number } | null
  commission: { amountCents: number; percent: number; usdCents: number; usdRate: number; rateSource: string } | null
  payout: { status: 'pending' | 'paid'; paidAt: string | null; method: string; reference: string } | null
  manual: { by: string; reason: string } | null
  history: Array<{ at: string; by: string; action: string; detail: string }>
}
interface Data {
  influencer: { id: string; name: string; email: string; phone: string; code: string; status: 'active' | 'paused'; windowDays: number; commissionPercent: number; freeMonths: number; welcomeMessage: string; notes: string }
  stats: { clicks: number; visitors: number; registered: number; approved: number; installed: number; toCollectCents: number; collectedCents: number }
  rows: Row[]
}

const card = 'rounded-3xl border-2 border-border/60 bg-card p-5'
const field = 'min-h-11 w-full rounded-2xl border-2 border-border/60 bg-background px-3 text-sm font-medium outline-none focus:border-primary/50'
const label = 'text-[11px] font-bold uppercase tracking-wider text-muted-foreground'
const TONE: Record<Status, string> = {
  registered: 'bg-slate-500/10 text-slate-700', approved: 'bg-amber-500/15 text-amber-700', installed: 'bg-emerald-500/15 text-emerald-700',
  expired: 'bg-orange-500/15 text-orange-700', rejected: 'bg-red-500/10 text-red-700',
}

export default function InfluencerDetail({ id }: { id: string }) {
  const [data, setData] = useState<Data | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  // Recarga: cambia la versión y el effect vuelve a pedir los datos.
  const [version, setVersion] = useState(0)
  const load = useCallback(async () => setVersion(v => v + 1), [])
  useEffect(() => {
    let alive = true
    fetch(`/api/superadmin/influencers/${id}`, { cache: 'no-store' })
      .then(async res => ({ ok: res.ok, body: await res.json().catch(() => ({})) }))
      .then(({ ok, body }) => {
        if (!alive) return
        if (ok) setData(body)
        else toast.error(body.error ?? 'No se pudo cargar')
      })
      .catch(() => alive && toast.error('No se pudo cargar'))
    return () => { alive = false }
  }, [id, version])

  const act = async (rowId: string, payload: Record<string, unknown>, ok: string) => {
    setBusy(rowId)
    try {
      const res = await fetch(`/api/superadmin/influencers/attributions/${rowId}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.error ?? 'No se pudo')
      toast.success(ok)
      await load()
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Error') } finally { setBusy(null) }
  }

  if (!data) return <Loader2 className="animate-spin" size={20} />
  const { influencer: inf, stats } = data
  const link = typeof window !== 'undefined' ? `${window.location.origin}/r/${inf.code}` : `/r/${inf.code}`

  return (
    <div className="space-y-5">
      <Link href="/superadmin/influencers" className="inline-flex items-center gap-1 text-sm font-semibold text-muted-foreground hover:text-foreground"><ArrowLeft size={14} /> Influencers</Link>
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-foreground">{inf.name}</h1>
          <p className="text-sm text-muted-foreground">{inf.email}{inf.phone ? ` · ${inf.phone}` : ''}</p>
        </div>
        <button type="button" onClick={() => { navigator.clipboard?.writeText(link); toast.success('Link copiado') }} className="inline-flex min-h-11 items-center gap-2 rounded-2xl border-2 border-border/60 px-4 font-mono text-sm"><Copy size={14} /> {link}</button>
      </header>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
        {[['Clics', stats.clicks], ['Visitantes', stats.visitors], ['Registrados', stats.registered], ['Instalados', stats.installed], ['A pagar', money(stats.toCollectCents)], ['Pagado', money(stats.collectedCents)]].map(([t, v]) => (
          <div key={String(t)} className="rounded-3xl border-2 border-border/60 bg-card p-4"><div className={label}>{t}</div><div className="mt-1 text-xl font-black tabular-nums">{v}</div></div>
        ))}
      </div>

      <Conditions inf={inf} onSaved={load} />

      <section className={card}>
        <h2 className="text-sm font-black">Comercios</h2>
        {data.rows.length === 0 ? <p className="mt-3 text-sm text-muted-foreground">Todavía ningún comercio llegó por su link.</p> : (
          <div className="mt-3 space-y-3">
            {data.rows.map(r => (
              <article key={r.id} className="rounded-2xl border border-border/60 p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="font-bold">{r.business} <span className="font-mono text-xs text-muted-foreground">/{r.slug} · {r.plan}</span></div>
                    <div className="text-xs text-muted-foreground">
                      {r.source === 'manual' ? `Asignado por ${r.manual?.by ?? 'TakeasyGO'}: ${r.manual?.reason ?? ''}` : r.source === 'lead' ? 'Formulario de precios' : 'Link'}
                      {' · '}registrado el {new Date(r.registeredAt).toLocaleDateString('es-AR')}
                      {r.clickedAt ? ` · clic el ${new Date(r.clickedAt).toLocaleDateString('es-AR')} (ventana ${r.windowDays} días)` : ''}
                    </div>
                  </div>
                  <span className={cn('rounded-full px-2.5 py-1 text-xs font-bold', TONE[r.status])}>{r.statusLabel}</span>
                </div>
                {r.reason && <p className="mt-2 text-sm text-red-700">{r.reason}</p>}
                {r.mp?.checkedAt && <p className="mt-1 text-xs text-muted-foreground">Mercado Pago: {r.mp.detail} (verificado el {new Date(r.mp.checkedAt).toLocaleString('es-AR')})</p>}
                {r.commission && (
                  <p className="mt-2 text-sm">
                    Implementación {money(r.implementation?.amountCents ?? 0)} · comisión {r.commission.percent}% = <b>{money(r.commission.amountCents)}</b>
                    {' '}(USD {(r.commission.usdCents / 100).toFixed(2)} al dólar {r.commission.rateSource === 'bna_oficial' ? 'oficial' : 'de respaldo'} ${r.commission.usdRate})
                    {' · '}{r.payout?.status === 'paid' ? `Pagada el ${new Date(r.payout.paidAt!).toLocaleDateString('es-AR')} por ${r.payout.method}${r.payout.reference ? ` (${r.payout.reference})` : ''}` : 'A pagar'}
                  </p>
                )}
                <RowActions row={r} busy={busy === r.id} act={(p, ok) => act(r.id, p, ok)} />
                {r.history.length > 0 && (
                  <details className="mt-2 text-xs text-muted-foreground"><summary className="cursor-pointer">Historial</summary>
                    <ul className="mt-1 space-y-0.5">{r.history.map((h, i) => <li key={i}>{new Date(h.at).toLocaleString('es-AR')} · {h.by} · {h.action}{h.detail ? ` — ${h.detail}` : ''}</li>)}</ul>
                  </details>
                )}
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}

function RowActions({ row, busy, act }: { row: Row; busy: boolean; act: (p: Record<string, unknown>, ok: string) => void }) {
  const [impl, setImpl] = useState('')
  const [method, setMethod] = useState('Transferencia')
  const [reference, setReference] = useState('')
  const btn = 'inline-flex min-h-10 items-center gap-1.5 rounded-2xl border-2 border-border/60 px-3 text-xs font-bold disabled:opacity-50'
  if (busy) return <Loader2 className="mt-3 animate-spin" size={16} />
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      {(row.status === 'registered' || row.status === 'approved') && <button type="button" className={btn} onClick={() => act({ action: 'verify' }, 'Estado actualizado')}><RefreshCw size={12} /> Verificar aprobación y Mercado Pago</button>}
      {row.status === 'expired' && <button type="button" className={btn} onClick={() => act({ action: 'reactivate' }, 'Atribución reactivada')}>Reactivar link vencido</button>}
      {row.status === 'installed' && row.payout?.status !== 'paid' && (
        <span className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-muted-foreground">Implementación cobrada:</span>
          {[3_500_000, 6_000_000].map(v => <button key={v} type="button" className={btn} onClick={() => act({ action: 'implementation', amountCents: v }, 'Comisión calculada')}>{money(v)}</button>)}
          <input className="min-h-10 w-28 rounded-2xl border-2 border-border/60 bg-background px-2 text-xs" inputMode="numeric" placeholder="Otro $" value={impl} onChange={e => setImpl(e.target.value.replace(/\D/g, ''))} />
          {impl && <button type="button" className={btn} onClick={() => act({ action: 'implementation', amountCents: Number(impl) * 100 }, 'Comisión calculada')}>Cargar</button>}
        </span>
      )}
      {row.commission && row.payout?.status === 'pending' && (
        <span className="flex flex-wrap items-center gap-2">
          <input className="min-h-10 w-36 rounded-2xl border-2 border-border/60 bg-background px-2 text-xs" value={method} onChange={e => setMethod(e.target.value)} aria-label="Medio de pago" />
          <input className="min-h-10 w-40 rounded-2xl border-2 border-border/60 bg-background px-2 text-xs" value={reference} onChange={e => setReference(e.target.value)} placeholder="Comprobante (opcional)" />
          <button type="button" className={cn(btn, 'border-emerald-500/50 text-emerald-700')} onClick={() => act({ action: 'paid', method, reference }, 'Marcada como pagada')}>Marcar pagada</button>
        </span>
      )}
      {row.status !== 'rejected' && row.payout?.status !== 'paid' && (
        <button type="button" className={cn(btn, 'border-red-500/30 text-red-700')} onClick={() => {
          const reason = window.prompt('¿Por qué no cuenta este comercio?')
          if (reason) act({ action: 'reject', reason }, 'Marcado como «no cuenta»')
        }}>No cuenta</button>
      )}
    </div>
  )
}

function Conditions({ inf, onSaved }: { inf: Data['influencer']; onSaved: () => void }) {
  const [f, setF] = useState({ windowDays: inf.windowDays, commissionPercent: inf.commissionPercent, freeMonths: inf.freeMonths, welcomeMessage: inf.welcomeMessage, notes: inf.notes, status: inf.status, password: '' })
  const [saving, setSaving] = useState(false)
  const save = async () => {
    setSaving(true)
    try {
      const res = await fetch(`/api/superadmin/influencers/${inf.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(f) })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.error ?? 'No se pudo guardar')
      toast.success('Guardado')
      setF(p => ({ ...p, password: '' }))
      onSaved()
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Error') } finally { setSaving(false) }
  }
  return (
    <section className={cn(card, 'space-y-3')}>
      <h2 className="text-sm font-black">Condiciones de {inf.name}</h2>
      <div className="grid gap-3 md:grid-cols-4">
        <label className="space-y-1"><span className={label}>Ventana del link</span>
          <select className={field} value={f.windowDays} onChange={e => setF({ ...f, windowDays: Number(e.target.value) })}><option value={7}>7 días</option><option value={15}>15 días</option><option value={30}>30 días</option></select>
        </label>
        <label className="space-y-1"><span className={label}>% de la implementación</span><input className={field} type="number" min={0} max={100} value={f.commissionPercent} onChange={e => setF({ ...f, commissionPercent: Number(e.target.value) })} /></label>
        <label className="space-y-1"><span className={label}>Meses sin licencia (informativo)</span><input className={field} type="number" min={0} max={12} value={f.freeMonths} onChange={e => setF({ ...f, freeMonths: Number(e.target.value) })} /></label>
        <label className="space-y-1"><span className={label}>Estado</span>
          <select className={field} value={f.status} onChange={e => setF({ ...f, status: e.target.value as 'active' | 'paused' })}><option value="active">Activo</option><option value="paused">Pausado (el link deja de contar)</option></select>
        </label>
      </div>
      <label className="block space-y-1"><span className={label}>Mensaje para el comercio</span><textarea className={cn(field, 'min-h-16 py-2')} value={f.welcomeMessage} maxLength={300} onChange={e => setF({ ...f, welcomeMessage: e.target.value })} /></label>
      <div className="grid gap-3 md:grid-cols-2">
        <label className="space-y-1"><span className={label}>Notas internas (no las ve)</span><input className={field} value={f.notes} onChange={e => setF({ ...f, notes: e.target.value })} maxLength={1000} /></label>
        <label className="space-y-1"><span className={label}>Nueva contraseña del panel (opcional)</span><input className={field} value={f.password} onChange={e => setF({ ...f, password: e.target.value })} minLength={8} placeholder="Dejalo vacío para no cambiarla" /></label>
      </div>
      <p className="text-xs text-muted-foreground">Los cambios valen para los comercios que lleguen desde ahora; las comisiones ya calculadas no cambian.</p>
      <button type="button" onClick={save} disabled={saving} className="inline-flex min-h-11 items-center gap-2 rounded-2xl bg-primary px-5 text-sm font-bold text-primary-foreground disabled:opacity-50">{saving && <Loader2 size={14} className="animate-spin" />} Guardar condiciones</button>
    </section>
  )
}
