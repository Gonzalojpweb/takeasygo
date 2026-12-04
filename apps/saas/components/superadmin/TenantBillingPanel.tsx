'use client'

// ============================================================================
// Cobro automático — panel del superadmin (rama automatico, 03/12/2026)
// ============================================================================
// Día de cobro y monto mensual por comercio, interruptor del cobro automático
// e interruptor de la compensación (descontar deudas de las ventas con
// Mercado Pago, con tope por venta). Ver apps/saas/PLAN-COBRO-AUTOMATICO.md.
// ============================================================================

import { useCallback, useEffect, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { CalendarClock, Loader2, Save } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import MpAccountsCheck from '@/components/superadmin/MpAccountsCheck'

interface BillingView {
  hold: { active: boolean; since: string | null; posBlockPending: boolean; posBlockedAt: string | null; extendedUntil: string | null }
  tenant: { id: string; name: string; slug: string; plan: string }
  billing: {
    chargeDay: number | null
    monthlyAmountCents: number | null
    autoCharge: boolean
    compensation: { enabled: boolean; maxPercent: number; enabledAt: string | null }
    updatedAt: string | null
  }
  nextDueAt: string | null
  planReferenceAmount: number | null
  authorization: {
    status: string | null
    payerEmail: string | null
    chargeDay: number | null
    amountCents: number | null
    authorizedAt: string | null
    needsReauth: boolean
    lastSyncError: string | null
  }
  charges: Array<{ cycleKey: string; dueAt: string; amountCents: number; status: string; reminderSentAt: string | null; paidAt: string | null }>
}

const STATUS_LABEL: Record<string, string> = {
  scheduled: 'Programado',
  processing: 'Cobrando',
  approved: 'Cobrado',
  rejected: 'Rechazado',
  recycling: 'Reintentando',
  failed: 'Sin cobrar',
  paid_manual: 'Cobrado a mano',
  cancelled: 'Anulado',
}

const AUTH_LABEL: Record<string, { text: string; tone: string }> = {
  none: { text: 'Sin autorizar: el comercio todavía no autorizó en Mercado Pago', tone: 'text-muted-foreground' },
  pending: { text: 'Link creado: falta que el comercio confirme en Mercado Pago', tone: 'text-amber-600' },
  authorized: { text: 'Autorizado: Mercado Pago cobra solo cada mes', tone: 'text-emerald-600' },
  paused: { text: 'Pausado en Mercado Pago', tone: 'text-amber-600' },
  cancelled: { text: 'Cancelado', tone: 'text-red-600' },
}

const DAYS = Array.from({ length: 28 }, (_, i) => i + 1)
const pesos = (cents: number) => `$${(cents / 100).toLocaleString('es-AR', { maximumFractionDigits: 2 })}`
const fmtDate = (iso: string) => new Date(iso).toLocaleString('es-AR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Argentina/Buenos_Aires' })

function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={cn('relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors', on ? 'bg-emerald-500' : 'bg-muted-foreground/20')}
    >
      <span className={cn('inline-block h-5 w-5 rounded-full bg-white shadow transition-transform', on ? 'translate-x-6' : 'translate-x-0.5')} />
    </button>
  )
}

export default function TenantBillingPanel({ tenantId }: { tenantId: string }) {
  const [data, setData] = useState<BillingView | null>(null)
  const [chargeDay, setChargeDay] = useState('')
  const [amount, setAmount] = useState('')
  const [autoCharge, setAutoCharge] = useState(false)
  const [compOn, setCompOn] = useState(false)
  const [compPercent, setCompPercent] = useState('20')
  const [saving, setSaving] = useState(false)
  const [holdBusy, setHoldBusy] = useState<string | null>(null)

  const apply = useCallback((v: BillingView) => {
    setData(v)
    setChargeDay(v.billing.chargeDay ? String(v.billing.chargeDay) : '')
    setAmount(v.billing.monthlyAmountCents != null ? String(v.billing.monthlyAmountCents / 100) : '')
    setAutoCharge(v.billing.autoCharge)
    setCompOn(v.billing.compensation.enabled)
    setCompPercent(String(v.billing.compensation.maxPercent))
  }, [])

  useEffect(() => {
    fetch(`/api/superadmin/tenants/${tenantId}/billing`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('No se pudo cargar'))))
      .then(apply)
      .catch(() => toast.error('No se pudo cargar el cobro automático'))
  }, [tenantId, apply])

  async function save() {
    setSaving(true)
    try {
      const res = await fetch(`/api/superadmin/tenants/${tenantId}/billing`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          billing: {
            chargeDay: chargeDay === '' ? null : Number(chargeDay),
            monthlyAmount: amount === '' ? null : Number(amount),
            autoCharge,
            compensation: { enabled: compOn, maxPercent: compPercent === '' ? null : Number(compPercent) },
          },
        }),
      })
      const body = await res.json()
      if (!res.ok) throw new Error(body.error || 'No se pudo guardar')
      apply(body)
      toast.success('Cobro automático guardado')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo guardar')
    } finally {
      setSaving(false)
    }
  }

  async function holdAction(action: 'mark_paid' | 'extend') {
    setHoldBusy(action)
    try {
      const res = await fetch(`/api/superadmin/tenants/${tenantId}/billing/hold`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, hours: 48 }),
      })
      const body = await res.json()
      if (!res.ok) throw new Error(body.error || 'No se pudo aplicar')
      toast.success(action === 'mark_paid' ? 'Marcado como cobrado: la tienda se reactivó' : 'Prórroga de 48 h aplicada')
      const v = await fetch(`/api/superadmin/tenants/${tenantId}/billing`, { cache: 'no-store' }).then((r) => r.json())
      apply(v)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo aplicar')
    } finally {
      setHoldBusy(null)
    }
  }

  if (!data) {
    return (
      <Card className="mb-6">
        <CardContent className="flex items-center gap-2 py-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Cargando cobro automático…</CardContent>
      </Card>
    )
  }

  const pct = Number(compPercent) || 20
  const example = 10_000

  return (
    <Card className="mb-6">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><CalendarClock className="h-4 w-4" /> Cobro automático</CardTitle>
        <p className="text-sm text-muted-foreground">
          Día y monto del plan mensual de este comercio. Solo el superadmin lo ve y lo cambia.
        </p>
      </CardHeader>
      <CardContent className="space-y-5">
        {data.hold.active && (
          <div className="space-y-2 rounded-xl border-2 border-red-500/40 bg-red-500/5 p-4 text-sm">
            <p className="font-bold text-red-700">Pausado por falta de pago{data.hold.since ? ` desde el ${fmtDate(data.hold.since)}` : ''}</p>
            <p className="text-muted-foreground">
              Tienda cerrada para los clientes; el admin solo entra a Facturación.{' '}
              {data.hold.posBlockedAt ? `POS bloqueado desde el ${fmtDate(data.hold.posBlockedAt)}.` : data.hold.posBlockPending ? 'El POS se bloquea en el próximo cierre de caja.' : ''}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => holdAction('mark_paid')} disabled={!!holdBusy} className="gap-2">
                {holdBusy === 'mark_paid' && <Loader2 className="h-4 w-4 animate-spin" />} Marcar cobrado
              </Button>
              <Button size="sm" variant="outline" onClick={() => holdAction('extend')} disabled={!!holdBusy} className="gap-2">
                {holdBusy === 'extend' && <Loader2 className="h-4 w-4 animate-spin" />} Dar prórroga de 48 h
              </Button>
            </div>
          </div>
        )}
        {!data.hold.active && data.hold.extendedUntil && new Date(data.hold.extendedUntil) > new Date() && (
          <p className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-sm text-amber-700">
            Con prórroga hasta el {fmtDate(data.hold.extendedUntil)}: no se pausa antes de esa fecha.
          </p>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="space-y-1.5">
            <span className="block text-sm font-semibold">Día de cobro</span>
            <select
              value={chargeDay}
              onChange={(e) => setChargeDay(e.target.value)}
              className="w-full rounded-lg border bg-background px-3 py-2 text-sm"
            >
              <option value="">Sin día fijado</option>
              {DAYS.map((d) => <option key={d} value={d}>Día {d} de cada mes</option>)}
            </select>
            <span className="block text-xs text-muted-foreground">Del 1 al 28, así existe en todos los meses. Se cobra a las 00:00 (hora de Argentina).</span>
          </label>
          <label className="space-y-1.5">
            <span className="block text-sm font-semibold">Monto mensual ($)</span>
            <input
              type="number"
              inputMode="decimal"
              min={0}
              step="1"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="Ej: 60000"
              className="w-full rounded-lg border bg-background px-3 py-2 text-sm"
            />
            <span className="block text-xs text-muted-foreground">
              {data.planReferenceAmount != null ? (
                <>
                  Precio de lista del plan: {pesos(data.planReferenceAmount * 100)}.{' '}
                  <button type="button" className="font-semibold underline" onClick={() => setAmount(String(data.planReferenceAmount))}>Usar este</button>
                </>
              ) : 'Este plan no tiene precio de lista cargado: poné el monto acordado.'}
              {' '}Incluí el POS o precios especiales si corresponde.
            </span>
          </label>
        </div>

        <label className="flex items-start justify-between gap-4 rounded-xl border p-4">
          <span>
            <span className="block font-semibold">Cobro automático del plan</span>
            <span className="block text-xs text-muted-foreground">
              Avisa al comercio 24 h antes (mail y panel), cobra el día elegido y, si no se puede cobrar, pausa la tienda a las 48 h.
              El comercio lo autoriza una vez desde Facturación. La pausa por falta de pago se suma en la próxima etapa.
            </span>
          </span>
          <Switch on={autoCharge} onChange={setAutoCharge} label="Cobro automático del plan" />
        </label>

        <div className="space-y-3 rounded-xl border p-4">
          <label className="flex items-start justify-between gap-4">
            <span>
              <span className="block font-semibold">Descontar deudas de las ventas con Mercado Pago</span>
              <span className="block text-xs text-muted-foreground">
                Si el comercio debe comisiones de transferencia o el plan, se descuenta de sus ventas con Mercado Pago (de cualquiera de sus cuentas), como máximo el % de abajo de cada venta.
                Solo con cuentas que sirven (semáforo de arriba). Al encenderlo se le avisa al comercio, que ve todo explicado en Comisiones → «Descuentos en tus ventas».
              </span>
            </span>
            <Switch on={compOn} onChange={setCompOn} label="Descontar deudas de las ventas con Mercado Pago" />
          </label>
          <div className={cn('flex flex-wrap items-center gap-3', !compOn && 'pointer-events-none opacity-50')} aria-disabled={!compOn}>
            <label className="flex items-center gap-2 text-sm">
              Máximo por venta
              <input
                type="number"
                min={1}
                max={100}
                value={compPercent}
                onChange={(e) => setCompPercent(e.target.value)}
                className="w-20 rounded-lg border bg-background px-2 py-1.5 text-sm"
              />
              %
            </label>
            <span className="text-xs text-muted-foreground">
              Ejemplo: en una venta de {pesos(example * 100)}, hasta {pesos(Math.round(example * pct))} van a la deuda y {pesos(Math.round(example * (100 - pct)))} le llegan al comercio.
            </span>
          </div>
        </div>

        <MpAccountsCheck tenantId={tenantId} />

        {data.billing.autoCharge && (() => {
          const a = data.authorization
          const label = a.needsReauth
            ? { text: 'Cambió el día de cobro: el comercio tiene que volver a autorizar (ya se le avisó)', tone: 'text-amber-600' }
            : AUTH_LABEL[a.status ?? 'none'] ?? AUTH_LABEL.none
          return (
            <div className="space-y-1 rounded-xl border p-4 text-sm">
              <p className="font-semibold">Autorización en Mercado Pago</p>
              <p className={label.tone}>{label.text}</p>
              {a.payerEmail && <p className="text-xs text-muted-foreground">Cuenta que paga: {a.payerEmail}{a.authorizedAt ? ` · autorizó el ${fmtDate(a.authorizedAt)}` : ''}</p>}
              {a.status === 'authorized' && a.chargeDay && a.amountCents != null && (
                <p className="text-xs text-muted-foreground">En Mercado Pago: día {a.chargeDay} · {pesos(a.amountCents)}</p>
              )}
              {a.lastSyncError && <p className="text-xs text-red-600">Último error con Mercado Pago: {a.lastSyncError}</p>}
              <p className="text-xs text-muted-foreground">
                El comercio autoriza desde Facturación en su panel. Si cambiás el monto se actualiza solo; si cambiás el día, tiene que volver a autorizar.
              </p>
            </div>
          )
        })()}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">
            {data.nextDueAt ? <>Próximo vencimiento: <b className="text-foreground">{fmtDate(data.nextDueAt)}</b></> : 'Sin día de cobro fijado.'}
          </p>
          <Button onClick={save} disabled={saving} className="gap-2">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Guardar
          </Button>
        </div>

        {data.charges.length > 0 && (
          <div className="overflow-x-auto rounded-xl border">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="p-3">Mes</th>
                  <th className="p-3">Vence</th>
                  <th className="p-3 text-right">Monto</th>
                  <th className="p-3">Estado</th>
                  <th className="p-3">Aviso 24 h</th>
                </tr>
              </thead>
              <tbody>
                {data.charges.map((c) => (
                  <tr key={c.cycleKey} className="border-t">
                    <td className="p-3 font-semibold">{c.cycleKey}</td>
                    <td className="p-3">{fmtDate(c.dueAt)}</td>
                    <td className="p-3 text-right tabular-nums">{pesos(c.amountCents)}</td>
                    <td className="p-3">{STATUS_LABEL[c.status] ?? c.status}</td>
                    <td className="p-3">{c.reminderSentAt ? fmtDate(c.reminderSentAt) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
