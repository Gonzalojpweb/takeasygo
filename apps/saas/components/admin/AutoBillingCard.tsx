'use client'

// ============================================================================
// Cobro automático — lo que ve el admin del comercio en Facturación
// ============================================================================
// Rama automatico (PLAN-COBRO-AUTOMATICO.md, etapa 2). El día y el monto los
// fija TakeasyGO; el comercio solo autoriza el cobro en Mercado Pago (una
// vez). Textos simples, sin palabras técnicas.
// ============================================================================

import { useCallback, useEffect, useState } from 'react'
import { CalendarClock, CheckCircle2, AlertCircle, Loader2, ExternalLink, PauseCircle, CreditCard } from 'lucide-react'
import { cn } from '@/lib/utils'

interface AutoView {
  hold: { active: boolean; since: string | null; posBlocked: boolean; posBlockPending: boolean }
  payable: { cycleKey: string; amountCents: number; status: string; graceEndsAt: string | null } | null
  enabled: boolean
  chargeDay: number | null
  monthlyAmountCents: number | null
  nextDueAt: string | null
  authorization: { status: string | null; payerEmail: string | null; authorizedAt: string | null; needsReauth: boolean }
  charges: Array<{ cycleKey: string; dueAt: string; amountCents: number; status: string; paidAt: string | null }>
}

const CHARGE_LABEL: Record<string, { text: string; tone: string }> = {
  scheduled: { text: 'Programado', tone: 'text-muted-foreground' },
  processing: { text: 'Cobrando', tone: 'text-amber-600' },
  approved: { text: 'Pagado', tone: 'text-emerald-600' },
  rejected: { text: 'No se pudo cobrar', tone: 'text-red-600' },
  recycling: { text: 'Reintentando el cobro', tone: 'text-amber-600' },
  failed: { text: 'Sin pagar', tone: 'text-red-600' },
  paid_manual: { text: 'Pagado', tone: 'text-emerald-600' },
}

const fmtDateTime = (iso: string) => new Date(iso).toLocaleString('es-AR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'America/Argentina/Buenos_Aires' })
const pesos = (cents: number) => `$${(cents / 100).toLocaleString('es-AR', { maximumFractionDigits: 2 })}`
const fmtDay = (iso: string) => new Date(iso).toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Argentina/Buenos_Aires' })
const fmtMonth = (key: string) => {
  const [y, m] = key.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString('es-AR', { month: 'long', year: 'numeric', timeZone: 'UTC' })
}

export default function AutoBillingCard({
  tenantSlug,
  planLabel,
  defaultEmail,
  justAuthorized,
  justPaid = false,
  supportWhatsapp,
}: {
  tenantSlug: string
  planLabel: string
  defaultEmail: string | null
  justAuthorized: boolean
  /** Volvió del checkout de «Pagar ahora» con el pago aprobado. */
  justPaid?: boolean
  supportWhatsapp: string | null
}) {
  const [data, setData] = useState<AutoView | null>(null)
  const [email, setEmail] = useState(defaultEmail ?? '')
  const [loading, setLoading] = useState(false)
  const [paying, setPaying] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    fetch(`/api/${tenantSlug}/billing/auto`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('No se pudo cargar'))))
      .then((v: AutoView) => {
        setData(v)
        if (v.authorization.payerEmail) setEmail(v.authorization.payerEmail)
      })
      .catch(() => setError('No pudimos cargar tu cobro automático. Probá de nuevo en un rato.'))
  }, [tenantSlug])

  useEffect(() => { load() }, [load])

  async function authorize() {
    setError(null)
    setLoading(true)
    try {
      const res = await fetch(`/api/${tenantSlug}/billing/auto`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ payerEmail: email }),
      })
      const body = await res.json()
      if (!res.ok) throw new Error(body.error || 'No se pudo crear la autorización')
      window.location.href = body.initPoint
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo crear la autorización')
      setLoading(false)
    }
  }

  async function payNow() {
    setError(null)
    setPaying(true)
    try {
      const res = await fetch(`/api/${tenantSlug}/billing/pay`, { method: 'POST' })
      const body = await res.json()
      if (!res.ok) throw new Error(body.error || 'No se pudo crear el link de pago')
      window.location.href = body.initPoint
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo crear el link de pago')
      setPaying(false)
    }
  }

  if (!data) {
    return (
      <div className="flex items-center gap-2 rounded-2xl border-2 border-border/60 bg-card p-6 text-sm text-muted-foreground">
        {error ? <><AlertCircle size={16} /> {error}</> : <><Loader2 size={16} className="animate-spin" /> Cargando…</>}
      </div>
    )
  }

  const a = data.authorization
  const authorized = a.status === 'authorized' && !a.needsReauth
  const pending = a.status === 'pending' && !a.needsReauth

  const payButton = (label: string) => (
    <button
      type="button"
      onClick={payNow}
      disabled={paying}
      className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-primary px-5 text-sm font-bold text-primary-foreground disabled:opacity-60"
    >
      {paying ? <Loader2 size={16} className="animate-spin" /> : <CreditCard size={16} />} {label}
    </button>
  )

  return (
    <div className="space-y-6">
      {justPaid && !data.hold.active && (
        <p className="rounded-2xl border-2 border-emerald-500/30 bg-emerald-500/5 p-4 text-sm text-emerald-700">
          ¡Gracias! Recibimos tu pago. Si todavía ves algún aviso, recargá la página en unos minutos.
        </p>
      )}

      {data.hold.active ? (
        <div className="space-y-3 rounded-2xl border-2 border-red-500/40 bg-red-500/5 p-6">
          <div className="flex items-center gap-2 text-red-700">
            <PauseCircle size={22} />
            <p className="text-lg font-black">Reactivá tu cuenta</p>
          </div>
          <p className="text-sm text-foreground">
            No pudimos cobrar tu plan{data.payable ? <> de <b>{pesos(data.payable.amountCents)}</b></> : null} y pasaron 48 horas.
            Por eso <b>tu tienda está pausada</b>: tus clientes no pueden hacer pedidos ni reservas nuevas. Los pedidos que ya estaban hechos se pueden seguir viendo.
          </p>
          {data.hold.posBlocked && (
            <p className="text-sm text-foreground"><b>Tu POS también está bloqueado</b> (se bloqueó después del último cierre de caja).</p>
          )}
          {data.hold.posBlockPending && (
            <p className="text-sm text-foreground">Tu POS sigue funcionando hasta el próximo cierre de caja. Después de cerrar la caja se bloquea hasta que se pague.</p>
          )}
          <p className="text-sm text-foreground">
            Pagá ahora con Mercado Pago: <b>apenas se acredita, tu tienda y tu POS vuelven a funcionar solos</b>. No hace falta que nos escribas.
          </p>
          {data.payable ? payButton(`Pagar ahora ${pesos(data.payable.amountCents)}`) : null}
        </div>
      ) : data.payable ? (
        <div className="space-y-3 rounded-2xl border-2 border-amber-500/40 bg-amber-500/5 p-6">
          <div className="flex items-center gap-2 text-amber-700">
            <AlertCircle size={20} />
            <p className="text-base font-black">No pudimos cobrar tu plan</p>
          </div>
          <p className="text-sm text-foreground">
            El cobro de <b>{pesos(data.payable.amountCents)}</b> no se pudo hacer (puede ser falta de saldo o un problema con la tarjeta).
            {data.payable.status === 'recycling' ? ' Mercado Pago lo va a volver a intentar.' : ''}
            {data.payable.graceEndsAt ? <> Si no se paga antes del <b>{fmtDateTime(data.payable.graceEndsAt)}</b>, tu tienda se pausa hasta que se pague.</> : null}
          </p>
          {payButton(`Pagar ahora ${pesos(data.payable.amountCents)}`)}
        </div>
      ) : null}

      <div className="rounded-2xl border-2 border-border/60 bg-card p-6 space-y-4">
        <div className="flex items-start gap-3">
          <div className="rounded-xl bg-primary/10 p-2.5"><CalendarClock size={20} className="text-primary" /></div>
          <div className="space-y-1">
            <p className="text-xs font-black uppercase tracking-widest text-muted-foreground">Tu plan</p>
            <p className="text-2xl font-black text-foreground">{planLabel}</p>
            {data.chargeDay && data.monthlyAmountCents != null && (
              <p className="text-sm text-foreground">
                Se cobra el <b>día {data.chargeDay} de cada mes</b>: <b>{pesos(data.monthlyAmountCents)}</b>.
              </p>
            )}
            {data.nextDueAt && <p className="text-sm text-muted-foreground">Próximo cobro: {fmtDay(data.nextDueAt)}.</p>}
          </div>
        </div>

        {justAuthorized && !authorized && (
          <p className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3 text-sm text-emerald-700">
            Recibimos tu autorización. Mercado Pago puede tardar unos minutos en confirmarla: si todavía ves «pendiente», recargá la página en un rato.
          </p>
        )}

        {authorized ? (
          <div className="flex items-start gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4 text-sm">
            <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-emerald-600" />
            <div className="space-y-1">
              <p className="font-semibold text-emerald-700">El cobro automático está activo.</p>
              <p className="text-foreground">
                Mercado Pago cobra solo cada mes{a.payerEmail ? <> con la cuenta <b>{a.payerEmail}</b></> : null}. Te avisamos por mail y en el panel un día antes.
                No tenés que hacer nada más.
              </p>
            </div>
          </div>
        ) : (
          <div className="space-y-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-sm">
            <p className="font-semibold text-foreground">
              {a.needsReauth
                ? `Cambiamos tu día de cobro al ${data.chargeDay} de cada mes. Volvé a autorizar el cobro para que siga siendo automático.`
                : pending
                  ? 'Te falta confirmar el cobro en Mercado Pago.'
                  : 'Activá el cobro automático: así no tenés que acordarte de pagar cada mes.'}
            </p>
            <p className="text-muted-foreground">
              Lo autorizás una sola vez en Mercado Pago (con el saldo de tu cuenta o con una tarjeta). Después se cobra solo el día {data.chargeDay ?? '—'} de cada mes y te avisamos un día antes.
              Si un mes no se puede cobrar, tu tienda se pausa a las 48 horas hasta que se pague.
            </p>
            <label className="block space-y-1.5">
              <span className="block text-xs font-semibold text-foreground">Mail de tu cuenta de Mercado Pago (la que va a pagar)</span>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="tu@mail.com"
                className="w-full rounded-lg border bg-background px-3 py-2 text-sm"
              />
            </label>
            <button
              type="button"
              onClick={authorize}
              disabled={loading || !email}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-primary px-5 text-sm font-bold text-primary-foreground disabled:opacity-60"
            >
              {loading ? <Loader2 size={16} className="animate-spin" /> : <ExternalLink size={16} />}
              {pending ? 'Continuar en Mercado Pago' : 'Autorizar en Mercado Pago'}
            </button>
          </div>
        )}

        {error && (
          <p className="flex items-center gap-2 text-sm font-medium text-destructive"><AlertCircle size={16} /> {error}</p>
        )}

        <p className="text-xs text-muted-foreground">
          El día y el monto los define TakeasyGO.{' '}
          {supportWhatsapp
            ? <a className="font-semibold underline" href={`https://wa.me/${supportWhatsapp}?text=${encodeURIComponent('Hola, quiero consultar por mi plan')}`} target="_blank" rel="noopener noreferrer">¿Querés cambiar de plan? Escribinos.</a>
            : '¿Querés cambiar de plan? Escribinos.'}
        </p>
      </div>

      {data.charges.length > 0 && (
        <div className="rounded-2xl border-2 border-border/60 bg-card p-6">
          <p className="mb-3 text-xs font-black uppercase tracking-widest text-muted-foreground">Tus cobros</p>
          <ul className="divide-y">
            {data.charges.map((c) => {
              const l = CHARGE_LABEL[c.status] ?? { text: c.status, tone: 'text-muted-foreground' }
              return (
                <li key={c.cycleKey} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                  <span className="capitalize">{fmtMonth(c.cycleKey)}</span>
                  <span className="tabular-nums font-semibold">{pesos(c.amountCents)}</span>
                  <span className={cn('font-semibold', l.tone)}>{l.text}</span>
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </div>
  )
}
