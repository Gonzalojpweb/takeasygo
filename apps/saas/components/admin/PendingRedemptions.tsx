'use client'

import { useCallback, useEffect, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Inbox, CheckCircle2, RefreshCw, Package, User } from 'lucide-react'
import { toast } from 'sonner'
import { formatDistanceToNow } from 'date-fns'
import { es } from 'date-fns/locale'

interface PendingRedemption {
  _id: string
  redemptionCode: string
  pointsUsed: number
  expiresAt: string
  createdAt: string
  memberId: { _id: string; name: string } | null
  storeItemId: { _id: string; name: string; imageUrl?: string } | null
  /** 10/12/2026: el cliente avisó que está en el local. */
  fulfillment?: { stage?: 'saved' | 'arrived'; arrivedAt?: string | null } | null
}

interface Props {
  tenantSlug: string
}

/**
 * Pestaña "Solicitudes": canjes pendientes de entrega.
 * Copiá el código o marcá como reclamado cuando entregues el premio.
 *
 * TODO(cancelar-redemption): cuando exista el endpoint de cancelación,
 * agregar acá el botón correspondiente. Requiere reembolso de puntos,
 * restauración de stock y operación atómica con filtro status:'pending'.
 * No agregar UI muerta antes de tiempo.
 */
export default function PendingRedemptions({ tenantSlug }: Props) {
  const [items, setItems] = useState<PendingRedemption[]>([])
  const [loading, setLoading] = useState(true)
  const [claimingId, setClaimingId] = useState<string | null>(null)
  // Código que muestra el cliente (QR dinámico / código manual), obligatorio.
  const [codes, setCodes] = useState<Record<string, string>>({})

  const fetchPending = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch(`/api/${tenantSlug}/admin/store/redemptions?status=pending`)
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Error al cargar canjes')
      setItems(data.redemptions)
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setLoading(false)
    }
  }, [tenantSlug])

  useEffect(() => {
    fetchPending()
  }, [fetchPending])

  async function handleClaim(r: PendingRedemption) {
    setClaimingId(r._id)
    try {
      const res = await fetch(`/api/${tenantSlug}/store/redemptions/${r._id}/claim`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ redemptionCode: (codes[r._id] ?? '').trim() }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Error al marcar como reclamado')

      toast.success('Canje entregado')
      setItems(prev => prev.filter(item => item._id !== r._id))
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setClaimingId(null)
    }
  }

  return (
    <Card className="border-2 border-border/60 rounded-2xl sm:rounded-[2.5rem] overflow-hidden">
      <CardHeader className="p-4 sm:p-8 border-b border-border/40 bg-muted/5">
        <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4">
          <div className="flex items-center gap-3 sm:gap-4 min-w-0">
            <div className="w-12 h-12 shrink-0 rounded-2xl bg-amber-500/10 flex items-center justify-center text-amber-600">
              <Inbox size={24} strokeWidth={2.5} />
            </div>
            <div>
              <CardTitle className="text-xl font-bold tracking-tight">Solicitudes</CardTitle>
              <p className="text-xs text-muted-foreground font-medium mt-0.5">
                Canjes esperando entrega en el local
              </p>
            </div>
          </div>
          <Button variant="outline" size="sm" onClick={fetchPending} disabled={loading}>
            <RefreshCw className={`mr-2 h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            Actualizar
          </Button>
        </div>
      </CardHeader>

      <CardContent className="p-4 sm:p-8">
        {loading ? (
          <p className="text-sm text-muted-foreground text-center py-12">Cargando solicitudes…</p>
        ) : items.length === 0 ? (
          <div className="text-center py-12">
            <Package className="mx-auto h-12 w-12 text-muted-foreground/40 mb-4" />
            <p className="text-sm text-muted-foreground">No hay canjes pendientes</p>
          </div>
        ) : (
          <div className="space-y-4">
            {items.map(r => (
              <div
                key={r._id}
                className="flex flex-col sm:flex-row sm:items-center gap-4 p-5 rounded-2xl border border-border/40 bg-background"
              >
                {r.storeItemId?.imageUrl ? (
                  <img
                    src={r.storeItemId.imageUrl}
                    alt=""
                    className="w-12 h-12 object-cover rounded-xl shrink-0"
                  />
                ) : (
                  <div className="w-12 h-12 rounded-xl bg-muted flex items-center justify-center text-muted-foreground shrink-0">
                    <Package size={20} />
                  </div>
                )}

                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-bold">{r.storeItemId?.name || 'Item eliminado'}</span>
                    <Badge variant="secondary" className="text-[10px] font-semibold">
                      {r.pointsUsed} pts
                    </Badge>
                  </div>
                  <div className="flex items-center gap-2 mt-1 text-xs text-muted-foreground">
                    <User size={12} />
                    <span>{r.memberId?.name || 'Miembro'}</span>
                    {r.fulfillment?.stage === 'arrived' ? (
                      <Badge className="text-[10px] font-bold bg-emerald-600">
                        En el local{r.fulfillment.arrivedAt ? ` · ${new Date(r.fulfillment.arrivedAt).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })}` : ''}
                      </Badge>
                    ) : (
                      <Badge variant="outline" className="text-[10px]">Todavía no llegó</Badge>
                    )}
                    {r.expiresAt && (
                      <span>
                        · Expira {formatDistanceToNow(new Date(r.expiresAt), { locale: es })}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <input
                    value={codes[r._id] ?? ''}
                    onChange={(e) => setCodes((c) => ({ ...c, [r._id]: e.target.value.toUpperCase() }))}
                    placeholder={`Código del cliente (…${r.redemptionCode.slice(-4)})`}
                    aria-label={`Código del canje de ${r.memberId?.name || 'el miembro'}`}
                    className="h-9 w-56 rounded-xl border border-border/60 bg-background px-3 font-mono text-sm"
                    autoComplete="off"
                  />
                  <Button
                    size="sm"
                    onClick={() => handleClaim(r)}
                    disabled={claimingId === r._id || !(codes[r._id] ?? '').trim()}
                    className="rounded-xl"
                  >
                    <CheckCircle2 className="mr-1.5 h-4 w-4" />
                    {claimingId === r._id ? 'Marcando…' : 'Entregado'}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
