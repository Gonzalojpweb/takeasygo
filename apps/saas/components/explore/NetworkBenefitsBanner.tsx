'use client'

// ── NetworkBenefitsBanner (03/12/2026) ──────────────────────────────────────
// Aviso en el inicio de /app: «Tenés N beneficios para usar» con el comercio
// donde vence primero. Solo aparece con sesión de consumidor con beneficios
// vigentes; si no hay sesión o la API responde error, no muestra nada.

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Gift, ChevronRight } from 'lucide-react'
import { useSession } from 'next-auth/react'

interface Benefit {
  id: string
  status: string
  title: string
  expiresAt: string
  receiver: { name: string } | null
}

export default function NetworkBenefitsBanner() {
  const { status } = useSession()
  const [active, setActive] = useState<Benefit[]>([])

  useEffect(() => {
    if (status !== 'authenticated') return
    let cancelled = false
    fetch('/api/user/network/benefits')
      .then(r => (r.ok ? r.json() : null))
      .then((data: { benefits?: Benefit[] } | null) => {
        if (cancelled || !data?.benefits) return
        const now = Date.now()
        setActive(data.benefits
          .filter(b => b.status === 'issued' && new Date(b.expiresAt).getTime() > now)
          .sort((a, b) => new Date(a.expiresAt).getTime() - new Date(b.expiresAt).getTime()))
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [status])

  if (active.length === 0) return null
  const first = active[0]
  const days = Math.max(0, Math.ceil((new Date(first.expiresAt).getTime() - Date.now()) / 86_400_000))
  const when = days === 0 ? 'vence hoy' : days === 1 ? 'vence mañana' : `vence en ${days} días`

  return (
    <div style={{ paddingInline: 'var(--tgo-page-padding)', marginBottom: 'var(--tgo-space-4)' }}>
      <Link
        href="/app/beneficios"
        className="flex items-center gap-3 active:scale-[0.98] transition-transform"
        style={{
          padding: '12px 14px',
          borderRadius: 'var(--tgo-radius-card, 20px)',
          backgroundColor: 'var(--tgo-card)',
          border: '1px solid var(--tgo-border)',
          color: 'var(--tgo-text-primary)',
        }}
      >
        <span
          className="flex items-center justify-center shrink-0"
          style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: 'var(--tgo-state-reward, #f74211)', color: '#fff' }}
        >
          <Gift size={20} />
        </span>
        <span className="flex-1 min-w-0">
          <span className="block font-bold text-sm">
            {active.length === 1 ? 'Tenés un beneficio para usar' : `Tenés ${active.length} beneficios para usar`}
          </span>
          <span className="block text-xs truncate" style={{ color: 'var(--tgo-text-muted)' }}>
            {first.title}{first.receiver ? ` en ${first.receiver.name}` : ''} · {when}
          </span>
        </span>
        <ChevronRight size={18} style={{ color: 'var(--tgo-text-muted)' }} />
      </Link>
    </div>
  )
}
