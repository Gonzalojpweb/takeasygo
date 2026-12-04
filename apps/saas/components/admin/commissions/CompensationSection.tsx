'use client'

// ============================================================================
// «Descuentos en tus ventas» — sección de Comisiones (cobro automático, etapa 5)
// ============================================================================
// Se ve solo si el superadmin encendió la compensación. Explica en palabras
// simples qué se descuenta, por qué, cuánto por venta, cuánto falta y el
// detalle venta por venta (PLAN-COBRO-AUTOMATICO.md, 5.c).
// ============================================================================

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { HandCoins, Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'

interface CompensationView {
  enabled: boolean
  maxPercent?: number
  since?: string | null
  debt?: { subscriptionCents: number; commissionsCents: number; remainingCents: number }
  creditCents?: number
  compensatedCents?: number
  salesCount?: number
  entries?: Array<{ kind: 'sale' | 'credit' | 'reversal'; orderNumber: string | null; date: string; saleCents: number; compensatedCents: number }>
  transferLockThresholdCents?: number
  graceHours?: number
}

const pesos = (cents: number) => `$${(cents / 100).toLocaleString('es-AR', { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('es-AR', { day: 'numeric', month: 'short', timeZone: 'America/Argentina/Buenos_Aires' })

export default function CompensationSection({ tenantSlug }: { tenantSlug: string }) {
  const [data, setData] = useState<CompensationView | null>(null)

  useEffect(() => {
    fetch(`/api/${tenantSlug}/commissions/compensation`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then(setData)
      .catch(() => setData(null))
  }, [tenantSlug])

  if (data === null) return null
  if (!data.enabled) return null
  if (!data.debt) {
    return <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 size={16} className="animate-spin" /> Cargando…</div>
  }

  const pct = data.maxPercent ?? 20
  const remaining = data.debt.remainingCents
  const compensated = data.compensatedCents ?? 0
  const start = compensated + remaining
  const progress = start > 0 ? Math.min(100, Math.round((compensated / start) * 100)) : 100
  const ex = 1_000_000 // $10.000
  const exDebt = Math.round((ex * pct) / 100)
  const parts = [
    data.debt.commissionsCents > 0 ? `comisiones de pedidos por transferencia: ${pesos(data.debt.commissionsCents)}` : null,
    data.debt.subscriptionCents > 0 ? `tu plan mensual: ${pesos(data.debt.subscriptionCents)}` : null,
  ].filter(Boolean)

  return (
    <section aria-labelledby="compensation-title" className="space-y-5 rounded-2xl border-2 border-border bg-card p-5">
      <div className="flex items-start gap-3">
        <div className="rounded-xl bg-primary/10 p-2.5"><HandCoins size={20} className="text-primary" aria-hidden /></div>
        <div>
          <h2 id="compensation-title" className="text-lg font-black">Descuentos en tus ventas</h2>
          <p className="text-sm text-muted-foreground">Cómo se van pagando solas tus deudas con TakeasyGO.</p>
        </div>
      </div>

      {/* Qué está pasando */}
      {remaining > 0 ? (
        <p className="text-sm text-foreground">
          Tenés <b>{pesos(remaining)}</b> pendientes con TakeasyGO{parts.length ? <> ({parts.join(' y ')})</> : null}.
          Para que no tengas que hacer el pago a mano, <b>lo vamos descontando de a poco de tus ventas con Mercado Pago</b>.
        </p>
      ) : (
        <p className="rounded-xl border-2 border-emerald-500/30 bg-emerald-500/5 p-3 text-sm text-emerald-700">
          Hoy no debés nada: <b>no se descuenta nada de tus ventas</b>. Si en algún momento quedás debiendo, se descuenta solo como se explica abajo.
        </p>
      )}

      {/* Por qué y cuánto */}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border p-4 text-sm">
          <p className="mb-1 font-semibold">¿Por qué?</p>
          <p className="text-muted-foreground">Así tu tienda sigue funcionando sin cortes y no tenés que acordarte de pagar.</p>
        </div>
        <div className="rounded-xl border p-4 text-sm">
          <p className="mb-1 font-semibold">¿Cuánto por venta?</p>
          <p className="text-muted-foreground">
            Como máximo el <b className="text-foreground">{pct} %</b> de cada venta con Mercado Pago. Ejemplo: en una venta de {pesos(ex)}, hasta {pesos(exDebt)} van a la deuda; el resto de la venta te llega como siempre.
          </p>
        </div>
      </div>

      {/* Números */}
      {start > 0 && (
        <div className="space-y-3 rounded-xl border p-4">
          <dl className="grid gap-3 text-sm sm:grid-cols-3">
            <div><dt className="text-muted-foreground">Deuda al empezar</dt><dd className="text-xl font-black tabular-nums">{pesos(start)}</dd></div>
            <div><dt className="text-muted-foreground">Ya descontado</dt><dd className="text-xl font-black tabular-nums text-emerald-600">{pesos(compensated)}</dd><dd className="text-xs text-muted-foreground">en {data.salesCount ?? 0} {(data.salesCount ?? 0) === 1 ? 'venta' : 'ventas'}</dd></div>
            <div><dt className="text-muted-foreground">Te falta</dt><dd className="text-xl font-black tabular-nums">{pesos(remaining)}</dd></div>
          </dl>
          <div className="h-3 w-full overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} aria-label="Avance del pago de la deuda">
            <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${progress}%` }} />
          </div>
          <p className="text-xs text-muted-foreground">{progress} % pagado.</p>
        </div>
      )}

      {(data.creditCents ?? 0) > 0 && (
        <p className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3 text-sm text-emerald-700">
          Tenés <b>{pesos(data.creditCents ?? 0)}</b> a favor (se descontó de más). Se usa solo contra tu próxima deuda.
        </p>
      )}

      {/* Detalle venta por venta */}
      {(data.entries?.length ?? 0) > 0 && (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
              <tr>
                <th className="p-3">Fecha</th>
                <th className="p-3">Pedido</th>
                <th className="p-3 text-right">Venta</th>
                <th className="p-3 text-right">Fue a la deuda</th>
              </tr>
            </thead>
            <tbody>
              {data.entries!.map((e, i) => (
                <tr key={`${e.date}-${i}`} className="border-t">
                  <td className="p-3">{fmtDate(e.date)}</td>
                  <td className="p-3">
                    {e.kind === 'credit' ? 'Saldo a favor' : e.orderNumber ?? '—'}
                    {e.kind === 'reversal' && <span className="block text-xs text-amber-700">Pedido devuelto: el descuento se volvió a sumar a la deuda</span>}
                  </td>
                  <td className="p-3 text-right tabular-nums">{e.kind === 'credit' ? '—' : pesos(e.saleCents)}</td>
                  <td className={cn('p-3 text-right font-semibold tabular-nums', e.compensatedCents < 0 ? 'text-amber-700' : 'text-foreground')}>
                    {e.compensatedCents < 0 ? `−${pesos(-e.compensatedCents)}` : pesos(e.compensatedCents)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Terminar antes y qué pasa si no alcanza */}
      {remaining > 0 && (
        <div className="space-y-2 text-sm">
          <p className="font-semibold">¿Querés terminar antes?</p>
          <p className="text-muted-foreground">
            Podés pagar el resto cuando quieras: {data.debt.commissionsCents > 0 && <>las comisiones con el botón de pago de abajo</>}
            {data.debt.commissionsCents > 0 && data.debt.subscriptionCents > 0 && ' y '}
            {data.debt.subscriptionCents > 0 && <>el plan desde <Link href={`/${tenantSlug}/admin/billing`} className="font-semibold underline">Facturación</Link></>}.
            Lo que pagues deja de descontarse.
          </p>
          <p className="font-semibold">¿Y si no alcanza?</p>
          <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
            {data.debt.commissionsCents > 0 && (
              <li>Comisiones: si lo vencido supera {pesos(data.transferLockThresholdCents ?? 1_500_000)}, tus clientes no pueden pagarte por transferencia hasta que baje.</li>
            )}
            {data.debt.subscriptionCents > 0 && (
              <li>Plan mensual: si no se termina de pagar a las {data.graceHours ?? 48} horas del cobro fallido, tu tienda se pausa hasta que se pague.</li>
            )}
          </ul>
        </div>
      )}
    </section>
  )
}
