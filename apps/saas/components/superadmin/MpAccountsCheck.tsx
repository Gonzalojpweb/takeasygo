'use client'

// ============================================================================
// Semáforo de TODAS las cuentas de Mercado Pago (cobro automático, etapa 4)
// ============================================================================
// Para descontar deudas de las ventas (y el futuro débito en cascada) sirve
// cualquier cuenta con el permiso de TakeasyGO vigente y de la misma cuenta.
// ============================================================================

import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Loader2, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'

interface AccountsView {
  status: 'ok' | 'risk' | 'none'
  usableCount: number
  total: number
  accounts: Array<{ accountId: string; label: string; isActive: boolean; state: string; usable: boolean; expiresSoon: boolean; note: string | null }>
  lastCheck: { checkedAt: string; live: boolean; status: string | null } | null
}

const STATUS: Record<AccountsView['status'], { dot: string; text: string }> = {
  ok: { dot: 'bg-emerald-500', text: 'Todas las cuentas sirven para cobrar y descontar.' },
  risk: { dot: 'bg-amber-500', text: 'Algunas cuentas no sirven: se usan solo las que están en verde.' },
  none: { dot: 'bg-red-500', text: 'Ninguna cuenta sirve: no se pueden descontar deudas de las ventas hasta reconectar.' },
}

const fmt = (iso: string) => new Date(iso).toLocaleString('es-AR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Argentina/Buenos_Aires' })

export default function MpAccountsCheck({ tenantId }: { tenantId: string }) {
  const [data, setData] = useState<AccountsView | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(() => {
    fetch(`/api/superadmin/tenants/${tenantId}/billing/accounts`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error())))
      .then(setData)
      .catch(() => toast.error('No se pudieron cargar las cuentas de Mercado Pago'))
  }, [tenantId])

  useEffect(() => { load() }, [load])

  async function validateNow() {
    setBusy(true)
    try {
      const res = await fetch(`/api/superadmin/tenants/${tenantId}/billing/accounts`, { method: 'POST' })
      const body = await res.json()
      if (!res.ok) throw new Error(body.error || 'No se pudo validar')
      setData(body)
      toast.success('Cuentas validadas con Mercado Pago')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo validar')
    } finally {
      setBusy(false)
    }
  }

  if (!data) return <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Cargando cuentas…</p>

  const s = STATUS[data.status]
  return (
    <div className="space-y-3 rounded-xl border p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 font-semibold">
          <span className={cn('inline-block h-2.5 w-2.5 rounded-full', s.dot)} aria-hidden />
          Cuentas de Mercado Pago ({data.usableCount} de {data.total} sirven)
        </p>
        <Button size="sm" variant="outline" onClick={validateNow} disabled={busy} className="gap-2">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Validar ahora
        </Button>
      </div>
      <p className="text-muted-foreground">{data.total === 0 ? 'Este comercio no tiene cuentas de Mercado Pago cargadas.' : s.text}</p>
      {data.accounts.length > 0 && (
        <ul className="divide-y rounded-lg border">
          {data.accounts.map((a) => (
            <li key={a.accountId} className="flex items-start gap-3 p-3">
              <span className={cn('mt-1.5 inline-block h-2 w-2 shrink-0 rounded-full', a.usable ? (a.expiresSoon ? 'bg-amber-500' : 'bg-emerald-500') : 'bg-red-500')} aria-hidden />
              <span className="min-w-0">
                <span className="block font-medium">{a.label}{a.isActive ? ' · la que cobra hoy' : ''}</span>
                <span className="block text-xs text-muted-foreground">{a.usable ? (a.note ?? 'Sirve para cobrar y descontar.') : a.note}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">
        {data.lastCheck ? `Última validación: ${fmt(data.lastCheck.checkedAt)}${data.lastCheck.live ? ' (con Mercado Pago)' : ' (control diario)'}.` : 'Todavía no se validó con Mercado Pago.'}
        {' '}Se valida solo todos los días. Para reconectar una cuenta, generá el link desde «Split de Mercado Pago».
      </p>
    </div>
  )
}
