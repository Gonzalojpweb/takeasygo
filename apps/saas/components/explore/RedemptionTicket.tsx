'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { CheckCircle, ChefHat, Clock, Loader2, MapPin, Store } from 'lucide-react'
import { toast } from 'sonner'

// ============================================================================
// Canje sin compra — pantalla del cliente (10/12/2026)
// ============================================================================
// · «Ya estoy en el local»: avisa a la sede (ticket en caja, WhatsApp, bandeja
//   del POS). Antes de eso no se muestra el QR: el local no prepara nada para
//   alguien que no vino.
// · QR dinámico: cambia cada 30 s; una captura reenviada no sirve.
// · Estado en vivo (el mismo que ve la caja): En el local → Preparando →
//   Entregado. Si otra persona usara el canje, el socio lo ve en el momento.
// ============================================================================

export type RedemptionStage = 'saved' | 'arrived' | 'preparing' | 'delivered' | 'expired' | 'cancelled'

export function memberHeaders(tenantSlug: string, isAuthenticated: boolean): Record<string, string> {
  if (isAuthenticated || typeof window === 'undefined') return {}
  const token = localStorage.getItem(`club_token_${tenantSlug}`)
  return token ? { 'x-member-token': token } : {}
}

const STAGE_LABEL: Record<RedemptionStage, string> = {
  saved: 'Guardado: avisá cuando llegues',
  arrived: 'En el local: mostrá el QR en caja',
  preparing: 'Preparando tu premio',
  delivered: 'Entregado',
  expired: 'Venció: los puntos volvieron a tu cuenta',
  cancelled: 'Cancelado',
}

interface Props {
  tenantSlug: string
  redemptionId: string
  memberName?: string
  itemName: string
  locationName?: string | null
  initialStage: RedemptionStage
  expiresAt?: string | null
  isAuthenticated: boolean
  /** Avisa al padre cuando cambia la etapa (para refrescar listas). */
  onStageChange?: (stage: RedemptionStage) => void
}

export default function RedemptionTicket({ tenantSlug, redemptionId, memberName, itemName, locationName, initialStage, expiresAt: initialExpiresAt, isAuthenticated, onStageChange }: Props) {
  const [stage, setStage] = useState<RedemptionStage>(initialStage)
  const [expiresAt, setExpiresAt] = useState(initialExpiresAt ?? null)
  const [arriving, setArriving] = useState(false)
  const [code, setCode] = useState<{ qr: string; manual: string; secondsLeft: number } | null>(null)
  const [left, setLeft] = useState(0)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const headers = useCallback(() => memberHeaders(tenantSlug, isAuthenticated), [tenantSlug, isAuthenticated])

  const changeStage = useCallback((next: RedemptionStage) => {
    setStage((prev) => {
      if (prev !== next) onStageChange?.(next)
      return next
    })
  }, [onStageChange])

  // QR dinámico: se pide de nuevo cuando vence el paso de 30 s.
  useEffect(() => {
    if (stage !== 'arrived') { setCode(null); return }
    let alive = true
    async function fetchCode() {
      try {
        const res = await fetch(`/api/${tenantSlug}/store/redemptions/${redemptionId}/code`, { headers: headers(), cache: 'no-store' })
        const data = await res.json()
        if (!alive) return
        if (!res.ok) {
          if (res.status === 409 || res.status === 410) void refreshStage()
          return
        }
        setCode(data)
        setLeft(data.secondsLeft)
        timer.current = setTimeout(fetchCode, Math.max(1, data.secondsLeft) * 1000 + 300)
      } catch {
        if (alive) timer.current = setTimeout(fetchCode, 5000)
      }
    }
    void fetchCode()
    return () => { alive = false; if (timer.current) clearTimeout(timer.current) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, redemptionId, tenantSlug])

  useEffect(() => {
    if (!code) return
    const t = setInterval(() => setLeft((s) => Math.max(0, s - 1)), 1000)
    return () => clearInterval(t)
  }, [code])

  // Estado en vivo mientras el canje está en curso.
  async function refreshStage() {
    try {
      const res = await fetch(`/api/${tenantSlug}/store/redemptions`, { headers: headers(), cache: 'no-store' })
      const data = await res.json()
      const mine = (data.redemptions ?? []).find((r: { _id: string }) => r._id === redemptionId)
      if (mine?.stage) changeStage(mine.stage)
      if (mine?.expiresAt) setExpiresAt(mine.expiresAt)
    } catch { /* reintenta en el próximo ciclo */ }
  }
  useEffect(() => {
    if (stage !== 'arrived' && stage !== 'preparing') return
    const t = setInterval(() => { void refreshStage() }, 8000)
    return () => clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage])

  async function arrive() {
    setArriving(true)
    try {
      const res = await fetch(`/api/${tenantSlug}/store/redemptions/${redemptionId}/arrive`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers() },
        body: '{}',
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'No pudimos avisar al local')
      if (data.expiresAt) setExpiresAt(data.expiresAt)
      changeStage('arrived')
      toast.success(data.kitchenSent ? 'Listo: el local ya está preparando tu premio' : 'Listo: avisamos al local que llegaste')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No pudimos avisar al local')
    } finally {
      setArriving(false)
    }
  }

  const done = stage === 'delivered' || stage === 'expired' || stage === 'cancelled'
  const hoursLeft = expiresAt ? Math.max(0, Math.ceil((new Date(expiresAt).getTime() - Date.now()) / 3_600_000)) : null

  return (
    <div className="text-center">
      <div
        className="mb-4 inline-flex items-center gap-2 px-3 py-1.5 text-xs font-bold"
        style={{
          borderRadius: 'var(--tgo-radius-md)',
          backgroundColor: stage === 'delivered' ? 'var(--tgo-state-success-soft)' : done ? 'var(--tgo-surface-1)' : 'var(--tgo-state-info-soft)',
          color: stage === 'delivered' ? 'var(--tgo-state-success)' : 'var(--tgo-text-primary)',
        }}
        role="status"
        aria-live="polite"
      >
        {stage === 'preparing' ? <ChefHat size={14} /> : stage === 'delivered' ? <CheckCircle size={14} /> : <Clock size={14} />}
        {STAGE_LABEL[stage]}
      </div>

      {locationName && (
        <p className="mb-3 flex items-center justify-center gap-1 text-sm" style={{ color: 'var(--tgo-text-muted)' }}>
          <MapPin size={14} /> Retirás en <b style={{ color: 'var(--tgo-text-primary)' }}>{locationName}</b>
        </p>
      )}

      {stage === 'saved' && (
        <>
          <p className="mb-4 text-sm" style={{ color: 'var(--tgo-text-muted)' }}>
            Cuando estés en el local tocá el botón: le avisamos a la caja y te mostramos el QR para retirar <b>{itemName}</b>.
          </p>
          <button
            type="button"
            onClick={() => void arrive()}
            disabled={arriving}
            className="mb-3 inline-flex w-full items-center justify-center gap-2 py-3.5 text-base font-black text-white disabled:opacity-60"
            style={{ borderRadius: 'var(--tgo-radius-md)', backgroundColor: 'var(--tgo-state-success)' }}
          >
            {arriving ? <Loader2 size={18} className="animate-spin" /> : <Store size={18} />} Ya estoy en el local
          </button>
        </>
      )}

      {stage === 'arrived' && (
        <>
          {memberName && <p className="mb-2 text-xl font-black" style={{ color: 'var(--tgo-text-primary)' }}>{memberName}</p>}
          {/* Fondo blanco fijo (también en modo oscuro), zona de silencio de
              4 módulos y corrección M: se lee desde la pantalla con brillo
              bajo o reflejos. */}
          <div className="mx-auto mb-2 w-fit p-1" style={{ borderRadius: 'var(--tgo-radius-xl)', border: '2px solid var(--tgo-border)', backgroundColor: '#fff' }}>
            {code ? <QRCodeSVG value={code.qr} size={240} level="M" marginSize={4} bgColor="#ffffff" fgColor="#000000" /> : <div className="flex h-[240px] w-[240px] items-center justify-center"><Loader2 className="animate-spin" /></div>}
          </div>
          {code && (
            <>
              <p className="font-mono text-lg font-bold tracking-wider" style={{ color: 'var(--tgo-text-primary)' }}>{code.manual}</p>
              <p className="mb-3 text-xs" style={{ color: 'var(--tgo-text-muted)' }}>El código cambia en {left} s · mostralo en caja</p>
            </>
          )}
        </>
      )}

      {stage === 'preparing' && (
        <p className="mb-3 text-sm" style={{ color: 'var(--tgo-text-muted)' }}>
          La caja ya validó tu canje. Te avisamos acá cuando esté entregado.
        </p>
      )}

      {!done && hoursLeft !== null && (
        <p className="flex items-center justify-center gap-1 text-xs" style={{ color: 'var(--tgo-state-discovery)' }}>
          <Clock size={12} /> Vence en {hoursLeft} hora{hoursLeft === 1 ? '' : 's'}
        </p>
      )}
    </div>
  )
}
