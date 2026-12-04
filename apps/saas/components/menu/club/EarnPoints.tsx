'use client'

import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { Sparkles } from 'lucide-react'
import { menuCardTheme } from '@/lib/menu-theme'
import { isPointsEnabled, type PointsConfigLike } from '@/lib/loyalty-points'

// ============================================================================
// «Ganá hasta X puntos» (03/12/2026)
// ============================================================================
// Que el cliente SIENTA lo que va ganando: cada producto muestra los puntos
// que suma y el carrito los va acumulando. La regla es la del comercio (o
// sede) — lib/loyalty-points, la misma que acredita el server — y los colores
// son los de la tarjeta del Club de la carta (menuCardTheme): el número va con
// el mismo degradado de marca. Si el club o los puntos están apagados, no se
// muestra nada.
// ============================================================================

export interface ClubPointsRule {
  clubName: string
  config: PointsConfigLike
}

const ruleCache = new Map<string, Promise<ClubPointsRule | null>>()

function loadRule(tenantSlug: string, locationId?: string): Promise<ClubPointsRule | null> {
  const key = `${tenantSlug}:${locationId ?? ''}`
  const hit = ruleCache.get(key)
  if (hit) return hit
  const qs = locationId ? `?locationId=${encodeURIComponent(locationId)}` : ''
  const p = fetch(`/api/${tenantSlug}/loyalty/settings${qs}`)
    .then((r) => (r.ok ? r.json() : null))
    .then((data): ClubPointsRule | null => {
      if (!data?.loyalty?.enabled || !isPointsEnabled(data.pointsConfig)) return null
      return { clubName: data.loyalty.clubName || 'el Club', config: data.pointsConfig }
    })
    .catch(() => {
      ruleCache.delete(key) // un error de red se reintenta en la próxima carga
      return null
    })
  ruleCache.set(key, p)
  return p
}

/** Regla de puntos del club del comercio (null = el club no suma puntos o todavía cargando). */
export function useClubPointsRule(tenantSlug: string | undefined, locationId?: string): ClubPointsRule | null {
  const [rule, setRule] = useState<ClubPointsRule | null>(null)
  useEffect(() => {
    if (!tenantSlug) return
    let alive = true
    loadRule(tenantSlug, locationId).then((r) => { if (alive) setRule(r) })
    return () => { alive = false }
  }, [tenantSlug, locationId])
  return rule
}

interface EarnPointsProps {
  points: number
  primary: string
  bg: string
  text: string
  /** «Ganá hasta» (producto) o «Con este pedido ganás hasta» (carrito). */
  prefix?: string
  size?: 'xs' | 'sm' | 'md'
  className?: string
}

const SIZES = {
  xs: { box: 'gap-1 px-2 py-0.5 text-[11px]', num: 'text-[12px]', icon: 11 },
  sm: { box: 'gap-1.5 px-2.5 py-1 text-xs', num: 'text-[13px]', icon: 13 },
  md: { box: 'gap-2 px-3 py-1.5 text-[13px]', num: 'text-base', icon: 15 },
} as const

export function EarnPoints({ points, primary, bg, text, prefix = 'Ganá hasta', size = 'sm', className }: EarnPointsProps) {
  const theme = useMemo(() => menuCardTheme(primary, bg, text), [primary, bg, text])
  if (!(points >= 1)) return null
  const s = SIZES[size]
  const numberStyle: CSSProperties = {
    background: 'linear-gradient(95deg, var(--club-deep), var(--club-brand) 55%, var(--club-glow))',
    WebkitBackgroundClip: 'text',
    backgroundClip: 'text',
    color: 'transparent',
  }
  return (
    <span
      className={`inline-flex items-center rounded-full font-semibold leading-none ${s.box}${className ? ` ${className}` : ''}`}
      style={{ ...theme, backgroundColor: 'var(--club-soft)', color: 'var(--club-fg)' }}
      aria-label={`${prefix} ${points.toLocaleString('es-AR')} puntos`}
    >
      <Sparkles size={s.icon} strokeWidth={2.5} style={{ color: 'var(--club-brand)' }} aria-hidden />
      <span aria-hidden>
        {prefix} <b className={`font-extrabold tabular-nums ${s.num}`} style={numberStyle}>{points.toLocaleString('es-AR')}</b> puntos
      </span>
    </span>
  )
}
