'use client'

// Panel del influencer (04/12/2026): simple, claro y transparente.
//   1. Su link y su QR para copiar o descargar.
//   2. Cinco números: clics, registrados, instalados, a cobrar y cobrado.
//   3. El recorrido (de cada visita, cuántos llegaron a cada paso).
//   4. Sus comercios: nombre, rubro, fecha, estado, por qué y cuánto le generan.
// Sin datos personales de los comercios (email, teléfono, datos fiscales).

import { useRef, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { Check, Copy, Download, Info } from 'lucide-react'
import { cn } from '@/lib/utils'

type Status = 'registered' | 'approved' | 'installed' | 'expired' | 'rejected'
interface Row {
  id: string; business: string; vertical: string | null; registeredAt: string; status: Status; statusLabel: string; reason: string
  assignedByTakeasygo: boolean
  commission: { amountCents: number; percent: number; usdCents: number; usdRate: number; rateSource: string; rateDate: string } | null
  payout: { status: 'pending' | 'paid'; paidAt: string | null; method: string; reference: string } | null
}
interface Props {
  name: string
  link: string
  paused: boolean
  conditions: { windowDays: number; commissionPercent: number; freeMonths: number }
  stats: { clicks: number; visitors: number; registered: number; approved: number; installed: number; toCollectCents: number; collectedCents: number }
  rows: Row[]
}

const money = (cents: number) => `$${Math.round(cents / 100).toLocaleString('es-AR')}`
const TONE: Record<Status, string> = {
  registered: 'bg-slate-500/10 text-slate-700 dark:text-slate-300', approved: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  installed: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300', expired: 'bg-orange-500/15 text-orange-700 dark:text-orange-300',
  rejected: 'bg-red-500/10 text-red-700 dark:text-red-300',
}

export default function InfluencerPanel({ name, link, paused, conditions, stats, rows }: Props) {
  const [copied, setCopied] = useState(false)
  const qrRef = useRef<HTMLDivElement>(null)
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch { /* sin portapapeles */ }
  }
  const downloadQr = () => {
    const svg = qrRef.current?.querySelector('svg')
    if (!svg) return
    const blob = new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = 'qr-takeasygo.svg'
    a.click()
    URL.revokeObjectURL(a.href)
  }
  const funnel = [
    { label: 'Visitas únicas', value: stats.visitors },
    { label: 'Se registraron', value: stats.registered },
    { label: 'Aprobados', value: stats.approved },
    { label: 'Instalados', value: stats.installed },
  ]
  const top = Math.max(1, stats.visitors, stats.registered)

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-foreground">Hola, {name.split(' ')[0]}</h1>
        <p className="mt-1 text-sm text-muted-foreground">Acá ves cada comercio que llegó por tu link y lo que te genera.</p>
      </div>

      {paused && <div className="rounded-2xl border-2 border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-200">Tu link está pausado: los comercios nuevos que entren por él no cuentan hasta que lo reactivemos.</div>}

      {/* 1. Link y QR */}
      <section className="grid gap-4 rounded-3xl border-2 border-border/60 bg-card p-5 md:grid-cols-[1fr_auto]">
        <div className="min-w-0 space-y-3">
          <h2 className="text-sm font-black">Tu link</h2>
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-2xl bg-muted/50 px-3 py-2.5 text-sm">{link}</code>
            <button type="button" onClick={copy} className="inline-flex min-h-11 items-center gap-2 rounded-2xl bg-primary px-4 text-sm font-bold text-primary-foreground">
              {copied ? <Check size={16} /> : <Copy size={16} />} {copied ? 'Copiado' : 'Copiar'}
            </button>
          </div>
          <ul className="space-y-1 text-sm text-muted-foreground">
            <li>• Un comercio queda a tu nombre si se registra dentro de los <b className="text-foreground">{conditions.windowDays} días</b> desde que tocó tu link. Si ya había entrado por otro link antes, cuenta el primero.</li>
            <li>• Cuenta cuando TakeasyGO lo aprueba y conecta una <b className="text-foreground">cuenta real de Mercado Pago</b>.</li>
            <li>• Ganás el <b className="text-foreground">{conditions.commissionPercent}%</b> de la implementación que paga el comercio.</li>
            {conditions.freeMonths > 0 && <li>• El comercio recibe {conditions.freeMonths} {conditions.freeMonths === 1 ? 'mes' : 'meses'} sin licencia.</li>}
          </ul>
        </div>
        <div className="flex flex-col items-center gap-2">
          <div ref={qrRef} className="rounded-2xl bg-white p-3"><QRCodeSVG value={link} size={148} level="M" /></div>
          <button type="button" onClick={downloadQr} className="inline-flex min-h-10 items-center gap-1.5 rounded-2xl border-2 border-border/60 px-3 text-xs font-bold"><Download size={14} /> Descargar QR</button>
        </div>
      </section>

      {/* 2. Números */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Kpi title="Clics en tu link" value={String(stats.clicks)} />
        <Kpi title="Se registraron" value={String(stats.registered)} />
        <Kpi title="Instalados" value={String(stats.installed)} strong />
        <Kpi title="A cobrar" value={money(stats.toCollectCents)} />
        <Kpi title="Cobrado" value={money(stats.collectedCents)} />
      </div>

      {/* 3. Recorrido */}
      <section className="rounded-3xl border-2 border-border/60 bg-card p-5">
        <h2 className="text-sm font-black">Recorrido</h2>
        <div className="mt-3 space-y-2">
          {funnel.map(f => (
            <div key={f.label} className="grid grid-cols-[8.5rem_1fr_2.5rem] items-center gap-3 text-sm">
              <span className="text-muted-foreground">{f.label}</span>
              <div className="h-3 overflow-hidden rounded-full bg-muted/50"><div className="h-full rounded-full bg-primary" style={{ width: `${Math.round((f.value / top) * 100)}%` }} /></div>
              <span className="text-right font-bold tabular-nums">{f.value}</span>
            </div>
          ))}
        </div>
      </section>

      {/* 4. Comercios */}
      <section className="rounded-3xl border-2 border-border/60 bg-card p-5">
        <h2 className="text-sm font-black">Tus comercios</h2>
        {rows.length === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">Todavía no hay comercios. Compartí tu link: cuando uno se registre lo vas a ver acá al instante.</p>
        ) : (
          <ul className="mt-3 divide-y divide-border/50">
            {rows.map(r => (
              <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                <div className="min-w-0">
                  <div className="font-bold text-foreground">{r.business}</div>
                  <div className="text-xs text-muted-foreground">
                    {r.vertical ? `${r.vertical} · ` : ''}se registró el {new Date(r.registeredAt).toLocaleDateString('es-AR')}
                    {r.assignedByTakeasygo ? ' · asignado por TakeasyGO' : ''}
                  </div>
                  {r.reason && <div className="mt-1 flex items-start gap-1 text-xs text-muted-foreground"><Info size={12} className="mt-0.5 shrink-0" /> {r.reason}</div>}
                </div>
                <div className="text-right">
                  <span className={cn('inline-block rounded-full px-2.5 py-1 text-xs font-bold', TONE[r.status])}>{r.statusLabel}</span>
                  {r.commission && (
                    <div className="mt-1 text-sm">
                      <b>{money(r.commission.amountCents)}</b>{' '}
                      <span className="text-xs text-muted-foreground">(USD {(r.commission.usdCents / 100).toFixed(2)} · dólar {r.commission.rateSource === 'bna_oficial' ? 'oficial' : 'de referencia'} ${r.commission.usdRate.toLocaleString('es-AR')})</span>
                      <div className="text-xs text-muted-foreground">{r.payout?.status === 'paid' ? `Cobrado el ${new Date(r.payout.paidAt!).toLocaleDateString('es-AR')}${r.payout.method ? ` · ${r.payout.method}` : ''}` : 'A cobrar'}</div>
                    </div>
                  )}
                  {r.status === 'installed' && !r.commission && <div className="mt-1 text-xs text-muted-foreground">Falta registrar la implementación cobrada</div>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

function Kpi({ title, value, strong }: { title: string; value: string; strong?: boolean }) {
  return (
    <div className={cn('rounded-3xl border-2 p-4', strong ? 'border-primary/40 bg-primary/5' : 'border-border/60 bg-card')}>
      <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">{title}</div>
      <div className="mt-1 text-2xl font-black tabular-nums text-foreground">{value}</div>
    </div>
  )
}
