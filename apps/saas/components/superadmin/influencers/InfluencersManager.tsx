'use client'

// Superadmin → Influencers (04/12/2026): ranking, alta, condiciones globales y
// asignación manual. El detalle de cada influencer vive en /superadmin/influencers/[id].

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import { Download, Loader2, Megaphone, Plus, Settings2, UserPlus, X } from 'lucide-react'
import { cn } from '@/lib/utils'

interface Stats { clicks: number; visitors: number; registered: number; approved: number; installed: number; toCollectCents: number; collectedCents: number }
interface Row { id: string; name: string; email: string; code: string; status: 'active' | 'paused'; windowDays: number; commissionPercent: number; freeMonths: number; stats?: Stats }

export const money = (cents: number) => `$${Math.round(cents / 100).toLocaleString('es-AR')}`
const card = 'rounded-3xl border-2 border-border/60 bg-card p-5'
const field = 'min-h-11 w-full rounded-2xl border-2 border-border/60 bg-background px-3 text-sm font-medium outline-none focus:border-primary/50'
const label = 'text-[11px] font-bold uppercase tracking-wider text-muted-foreground'

export default function InfluencersManager() {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [creating, setCreating] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [showAssign, setShowAssign] = useState(false)

  // Recarga: cambia la versión y el effect vuelve a pedir los datos.
  const [version, setVersion] = useState(0)
  const load = useCallback(() => setVersion(v => v + 1), [])
  useEffect(() => {
    let alive = true
    fetch('/api/superadmin/influencers', { cache: 'no-store' })
      .then(async res => ({ ok: res.ok, data: await res.json().catch(() => ({})) }))
      .then(({ ok, data }) => {
        if (!alive) return
        if (ok) setRows(data.influencers)
        else toast.error(data.error ?? 'No se pudieron cargar los influencers')
      })
      .catch(() => alive && toast.error('No se pudieron cargar los influencers'))
    return () => { alive = false }
  }, [version])

  const totals = (rows ?? []).reduce((t, r) => ({
    installed: t.installed + (r.stats?.installed ?? 0),
    registered: t.registered + (r.stats?.registered ?? 0),
    toCollect: t.toCollect + (r.stats?.toCollectCents ?? 0),
    collected: t.collected + (r.stats?.collectedCents ?? 0),
  }), { installed: 0, registered: 0, toCollect: 0, collected: 0 })

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-foreground"><Megaphone size={22} /> Influencers</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Cada influencer tiene su link. Un comercio cuenta cuando está <b>aprobado</b> y conectado a una <b>cuenta real de Mercado Pago</b>.
            La comisión es su % de la implementación cobrada, con el dólar oficial del día.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setShowSettings(v => !v)} className="inline-flex min-h-11 items-center gap-2 rounded-2xl border-2 border-border/60 px-4 text-sm font-semibold"><Settings2 size={16} /> Condiciones</button>
          <button type="button" onClick={() => setShowAssign(v => !v)} className="inline-flex min-h-11 items-center gap-2 rounded-2xl border-2 border-border/60 px-4 text-sm font-semibold"><Plus size={16} /> Asignar comercio</button>
          <button type="button" onClick={() => window.location.assign('/api/superadmin/influencers/export')} className="inline-flex min-h-11 items-center gap-2 rounded-2xl border-2 border-border/60 px-4 text-sm font-semibold"><Download size={16} /> Exportar</button>
          <button type="button" onClick={() => setCreating(true)} className="inline-flex min-h-11 items-center gap-2 rounded-2xl bg-primary px-4 text-sm font-bold text-primary-foreground"><UserPlus size={16} /> Nuevo influencer</button>
        </div>
      </header>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi title="Comercios registrados" value={String(totals.registered)} />
        <Kpi title="Instalados" value={String(totals.installed)} strong />
        <Kpi title="A pagar" value={money(totals.toCollect)} />
        <Kpi title="Pagado" value={money(totals.collected)} />
      </div>

      {showSettings && <SettingsPanel onClose={() => setShowSettings(false)} />}
      {showAssign && rows && <AssignPanel influencers={rows} onClose={() => setShowAssign(false)} onDone={load} />}
      {creating && <CreatePanel onClose={() => setCreating(false)} onDone={() => { setCreating(false); load() }} />}

      <section className={card}>
        <h2 className="text-sm font-black">Ranking</h2>
        {!rows ? <Loader2 className="mt-4 animate-spin" size={18} /> : rows.length === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">Todavía no hay influencers. Creá el primero con «Nuevo influencer».</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead><tr className="text-left text-xs text-muted-foreground">
                <th className="py-2 pr-3">Influencer</th><th className="py-2 pr-3">Link</th><th className="py-2 pr-3 text-right">Clics</th>
                <th className="py-2 pr-3 text-right">Registrados</th><th className="py-2 pr-3 text-right">Instalados</th>
                <th className="py-2 pr-3 text-right">Conversión</th><th className="py-2 pr-3 text-right">A pagar</th><th className="py-2 text-right">Pagado</th>
              </tr></thead>
              <tbody>
                {rows.map(r => {
                  const s = r.stats
                  const conv = s && s.visitors > 0 ? Math.round((s.installed / s.visitors) * 1000) / 10 : 0
                  return (
                    <tr key={r.id} className="border-t border-border/40">
                      <td className="py-2.5 pr-3">
                        <Link href={`/superadmin/influencers/${r.id}`} className="font-bold text-foreground hover:text-primary">{r.name}</Link>
                        {r.status === 'paused' && <span className="ml-2 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-700">Pausado</span>}
                        <div className="text-xs text-muted-foreground">{r.windowDays} días · {r.commissionPercent}% de la implementación</div>
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-xs">/r/{r.code}</td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">{s?.clicks ?? 0}</td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">{s?.registered ?? 0}</td>
                      <td className="py-2.5 pr-3 text-right font-bold tabular-nums">{s?.installed ?? 0}</td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">{conv}%</td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">{money(s?.toCollectCents ?? 0)}</td>
                      <td className="py-2.5 text-right tabular-nums">{money(s?.collectedCents ?? 0)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}

function Kpi({ title, value, strong }: { title: string; value: string; strong?: boolean }) {
  return (
    <div className={cn('rounded-3xl border-2 p-4', strong ? 'border-primary/40 bg-primary/5' : 'border-border/60 bg-card')}>
      <div className={label}>{title}</div>
      <div className="mt-1 text-2xl font-black tabular-nums text-foreground">{value}</div>
    </div>
  )
}

function CreatePanel({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ name: '', email: '', phone: '', code: '', password: '', windowDays: 30, commissionPercent: 50, freeMonths: 0, welcomeMessage: '' })
  const [saving, setSaving] = useState(false)
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setF(p => ({ ...p, [k]: ['windowDays', 'commissionPercent', 'freeMonths'].includes(k) ? Number(e.target.value) : e.target.value }))
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    try {
      const res = await fetch('/api/superadmin/influencers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(f) })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error ?? 'No se pudo crear')
      toast.success(`Influencer creado. Su link: /r/${data.code}`)
      onDone()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error')
    } finally {
      setSaving(false)
    }
  }
  return (
    <form onSubmit={submit} className={cn(card, 'space-y-4')}>
      <div className="flex items-center justify-between"><h2 className="text-sm font-black">Nuevo influencer</h2><button type="button" onClick={onClose} aria-label="Cerrar"><X size={18} /></button></div>
      <div className="grid gap-3 md:grid-cols-2">
        <label className="space-y-1"><span className={label}>Nombre</span><input className={field} value={f.name} onChange={set('name')} required maxLength={100} /></label>
        <label className="space-y-1"><span className={label}>Email (para entrar a su panel)</span><input className={field} type="email" value={f.email} onChange={set('email')} required /></label>
        <label className="space-y-1"><span className={label}>Teléfono (opcional)</span><input className={field} value={f.phone} onChange={set('phone')} maxLength={30} /></label>
        <label className="space-y-1"><span className={label}>Código del link (opcional)</span><input className={field} value={f.code} onChange={set('code')} placeholder="Se arma con el nombre" maxLength={40} /></label>
        <label className="space-y-1"><span className={label}>Contraseña del panel</span><input className={field} type="text" value={f.password} onChange={set('password')} required minLength={8} placeholder="Mínimo 8 caracteres" /></label>
        <label className="space-y-1"><span className={label}>Ventana del link</span>
          <select className={field} value={f.windowDays} onChange={set('windowDays')}><option value={7}>7 días</option><option value={15}>15 días</option><option value={30}>30 días</option></select>
        </label>
        <label className="space-y-1"><span className={label}>% de la implementación</span><input className={field} type="number" min={0} max={100} value={f.commissionPercent} onChange={set('commissionPercent')} /></label>
        <label className="space-y-1"><span className={label}>Meses sin licencia para el comercio (informativo)</span><input className={field} type="number" min={0} max={12} value={f.freeMonths} onChange={set('freeMonths')} /></label>
      </div>
      <label className="block space-y-1"><span className={label}>Mensaje que ve el comercio al registrarse (opcional)</span>
        <textarea className={cn(field, 'min-h-20 py-2')} value={f.welcomeMessage} onChange={set('welcomeMessage')} maxLength={300} placeholder="Ej: ¡Bienvenido! Cualquier duda escribime." />
      </label>
      <p className="text-xs text-muted-foreground">Pasale al influencer su email y contraseña: entra en takeasygo.com/login y ve su panel.</p>
      <button type="submit" disabled={saving} className="inline-flex min-h-11 items-center gap-2 rounded-2xl bg-primary px-5 text-sm font-bold text-primary-foreground disabled:opacity-50">{saving && <Loader2 size={14} className="animate-spin" />} Crear influencer</button>
    </form>
  )
}

function SettingsPanel({ onClose }: { onClose: () => void }) {
  const [data, setData] = useState<{ fallbackUsdRate: number; eligiblePlans: string[]; plans: string[]; today: { rate: number; source: string } } | null>(null)
  const [saving, setSaving] = useState(false)
  useEffect(() => { fetch('/api/superadmin/influencers/settings', { cache: 'no-store' }).then(r => r.json()).then(setData).catch(() => toast.error('No se pudo cargar')) }, [])
  if (!data) return <div className={card}><Loader2 className="animate-spin" size={18} /></div>
  const toggle = (p: string) => setData(d => d && ({ ...d, eligiblePlans: d.eligiblePlans.includes(p) ? d.eligiblePlans.filter(x => x !== p) : [...d.eligiblePlans, p] }))
  const save = async () => {
    setSaving(true)
    try {
      const res = await fetch('/api/superadmin/influencers/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fallbackUsdRate: data.fallbackUsdRate, eligiblePlans: data.eligiblePlans }) })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.error ?? 'No se pudo guardar')
      toast.success('Condiciones guardadas')
      onClose()
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Error') } finally { setSaving(false) }
  }
  return (
    <section className={cn(card, 'space-y-4')}>
      <div className="flex items-center justify-between"><h2 className="text-sm font-black">Condiciones para todos los influencers</h2><button type="button" onClick={onClose} aria-label="Cerrar"><X size={18} /></button></div>
      <div className="rounded-2xl bg-muted/40 px-4 py-3 text-sm">
        Dólar de hoy: <b>${data.today.rate.toLocaleString('es-AR')}</b> {data.today.source === 'bna_oficial' ? '(oficial BNA)' : '(de respaldo: el oficial no respondió)'}
      </div>
      <label className="block max-w-xs space-y-1"><span className={label}>Dólar de respaldo (si el oficial no responde)</span>
        <input className={field} type="number" min={1} value={data.fallbackUsdRate} onChange={e => setData({ ...data, fallbackUsdRate: Number(e.target.value) })} />
      </label>
      <div className="space-y-2">
        <span className={label}>Planes que generan comisión</span>
        <div className="flex flex-wrap gap-2">
          {data.plans.map(p => (
            <button key={p} type="button" onClick={() => toggle(p)} className={cn('min-h-10 rounded-2xl border-2 px-3 text-sm font-semibold', data.eligiblePlans.includes(p) ? 'border-primary bg-primary/10 text-primary' : 'border-border/60')}>{p}</button>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">{data.eligiblePlans.length === 0 ? 'Ninguno marcado = todos los planes generan comisión.' : 'Solo los planes marcados generan comisión.'}</p>
      </div>
      <button type="button" onClick={save} disabled={saving} className="inline-flex min-h-11 items-center gap-2 rounded-2xl bg-primary px-5 text-sm font-bold text-primary-foreground disabled:opacity-50">{saving && <Loader2 size={14} className="animate-spin" />} Guardar</button>
    </section>
  )
}

function AssignPanel({ influencers, onClose, onDone }: { influencers: Row[]; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ influencerId: influencers[0]?.id ?? '', tenantSlug: '', reason: '' })
  const [saving, setSaving] = useState(false)
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    try {
      const res = await fetch('/api/superadmin/influencers/assign', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(f) })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error ?? 'No se pudo asignar')
      toast.success('Comercio asignado')
      onDone()
      onClose()
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Error') } finally { setSaving(false) }
  }
  return (
    <form onSubmit={submit} className={cn(card, 'space-y-3')}>
      <div className="flex items-center justify-between"><h2 className="text-sm font-black">Asignar un comercio a mano</h2><button type="button" onClick={onClose} aria-label="Cerrar"><X size={18} /></button></div>
      <div className="grid gap-3 md:grid-cols-3">
        <label className="space-y-1"><span className={label}>Influencer</span>
          <select className={field} value={f.influencerId} onChange={e => setF({ ...f, influencerId: e.target.value })}>{influencers.map(i => <option key={i.id} value={i.id}>{i.name}</option>)}</select>
        </label>
        <label className="space-y-1"><span className={label}>Slug del comercio</span><input className={field} value={f.tenantSlug} onChange={e => setF({ ...f, tenantSlug: e.target.value })} placeholder="ej. pizzeria-del-centro" required /></label>
        <label className="space-y-1"><span className={label}>Motivo</span><input className={field} value={f.reason} onChange={e => setF({ ...f, reason: e.target.value })} placeholder="Ej: pasó el contacto por WhatsApp" required minLength={3} /></label>
      </div>
      <p className="text-xs text-muted-foreground">Gana el primero: si el comercio ya tiene un influencer, no se reasigna. El influencer lo ve como «asignado por TakeasyGO».</p>
      <button type="submit" disabled={saving} className="inline-flex min-h-11 items-center gap-2 rounded-2xl bg-primary px-5 text-sm font-bold text-primary-foreground disabled:opacity-50">{saving && <Loader2 size={14} className="animate-spin" />} Asignar</button>
    </form>
  )
}
