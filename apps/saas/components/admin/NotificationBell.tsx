'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { motion, AnimatePresence, useAnimationControls } from 'framer-motion'
import { Bell, Sparkles, ArrowUpCircle, AlertTriangle, Wrench, ChevronRight, ShieldCheck } from 'lucide-react'

// ============================================================================
// Campanita de novedades del panel (04/12/2026)
// ============================================================================
// Antes las novedades solo estaban al final del menú lateral y ningún admin las
// veía. La campanita va arriba a la izquierda (barra superior en compu,
// encabezado en el celular), con el número de novedades sin leer y una
// animación mientras haya pendientes. El número se refresca cada minuto, al
// volver a la pestaña y cuando el admin lee o acepta algo (evento
// ANNOUNCEMENTS_CHANGED_EVENT).
// ============================================================================

export const ANNOUNCEMENTS_CHANGED_EVENT = 'tgo:announcements-changed'

/** Avisa a la campanita que cambió lo leído (después de leer o aceptar). */
export function notifyAnnouncementsChanged() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(ANNOUNCEMENTS_CHANGED_EVENT))
}

interface Pending {
  _id: string
  title: string
  type: 'feature' | 'update' | 'alert' | 'maintenance'
  requiresConsent?: boolean
  publishedAt?: string
  createdAt?: string
}

const TYPE_META = {
  feature: { icon: Sparkles, label: 'Nueva función', color: '#6366f1' },
  update: { icon: ArrowUpCircle, label: 'Actualización', color: '#2563eb' },
  alert: { icon: AlertTriangle, label: 'Importante', color: '#dc2626' },
  maintenance: { icon: Wrench, label: 'Mantenimiento', color: '#d97706' },
} as const

const POLL_MS = 60_000

function timeAgo(iso?: string): string {
  if (!iso) return ''
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60_000)
  if (min < 60) return min <= 1 ? 'recién' : `hace ${min} min`
  const h = Math.round(min / 60)
  if (h < 24) return `hace ${h} h`
  const d = Math.round(h / 24)
  return d === 1 ? 'ayer' : `hace ${d} días`
}

interface Props {
  tenantSlug: string
  /** Cantidad calculada en el servidor (evita el parpadeo del 0 al cargar). */
  initialCount?: number
  /** 'bar' = barra superior de compu; 'mobile' = encabezado del celular. */
  variant?: 'bar' | 'mobile'
}

export default function NotificationBell({ tenantSlug, initialCount = 0, variant = 'bar' }: Props) {
  const router = useRouter()
  const [items, setItems] = useState<Pending[] | null>(null)
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const bell = useAnimationControls()
  const count = items ? items.length : initialCount

  const load = useCallback(() => {
    fetch(`/api/${tenantSlug}/announcements`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => { if (data?.announcements) setItems(data.announcements) })
      .catch(() => {})
  }, [tenantSlug])

  useEffect(() => {
    load()
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') load() }, POLL_MS)
    const onVisible = () => { if (document.visibilityState === 'visible') load() }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)
    window.addEventListener(ANNOUNCEMENTS_CHANGED_EVENT, load)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onVisible)
      window.removeEventListener(ANNOUNCEMENTS_CHANGED_EVENT, load)
    }
  }, [load])

  // Mientras haya pendientes, la campanita se sacude cada pocos segundos.
  useEffect(() => {
    if (count === 0) return
    let alive = true
    const ring = async () => {
      if (!alive) return
      await bell.start({ rotate: [0, -18, 15, -11, 8, -4, 0], transition: { duration: 0.9, ease: 'easeInOut' } })
    }
    ring()
    const t = window.setInterval(ring, 7000)
    return () => { alive = false; window.clearInterval(t) }
  }, [count, bell])

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open])

  const goUpdates = () => { setOpen(false); router.push(`/${tenantSlug}/admin/updates`) }
  const size = variant === 'mobile' ? 'h-10 w-10' : 'h-10 w-10'

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`relative flex ${size} items-center justify-center rounded-xl border transition-all hover:shadow-sm active:scale-95`}
        style={{
          borderColor: count > 0 ? 'color-mix(in oklab, var(--primary, #f74211) 40%, transparent)' : 'var(--tgo-border, #E0DCDF)',
          background: count > 0 ? 'color-mix(in oklab, var(--primary, #f74211) 9%, var(--tgo-card, #fff))' : 'var(--tgo-card, #fff)',
        }}
        aria-label={count > 0 ? `Novedades: ${count} sin leer` : 'Novedades'}
        aria-expanded={open}
      >
        {count > 0 && (
          <span className="absolute inset-0 animate-ping rounded-xl opacity-20" style={{ background: 'var(--primary, #f74211)', animationDuration: '2.4s' }} aria-hidden />
        )}
        <motion.span animate={bell} style={{ originX: 0.5, originY: 0.1, display: 'flex' }}>
          <Bell size={19} strokeWidth={2.2} className={count > 0 ? 'text-primary' : 'text-muted-foreground'} />
        </motion.span>
        <AnimatePresence>
          {count > 0 && (
            <motion.span
              key={count}
              initial={{ scale: 0 }}
              animate={{ scale: 1 }}
              exit={{ scale: 0 }}
              transition={{ type: 'spring', stiffness: 520, damping: 18 }}
              className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-black leading-none text-white shadow-md ring-2 ring-background"
              style={{ background: '#ef4444' }}
            >
              {count > 9 ? '9+' : count}
            </motion.span>
          )}
        </AnimatePresence>
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.98 }}
            transition={{ duration: 0.16 }}
            className="absolute left-0 top-full z-[60] mt-2 w-[min(92vw,360px)] overflow-hidden rounded-2xl border border-border/60 shadow-xl"
            style={{ backgroundColor: 'var(--tgo-card, #FFFFFF)' }}
          >
            <div className="flex items-center justify-between border-b border-border/50 px-4 py-3">
              <p className="text-sm font-bold text-foreground">Novedades</p>
              {count > 0 && <span className="rounded-full bg-red-500/10 px-2 py-0.5 text-[11px] font-bold text-red-600">{count} sin leer</span>}
            </div>

            {count === 0 ? (
              <div className="px-4 py-8 text-center">
                <Bell size={28} className="mx-auto text-muted-foreground/30" />
                <p className="mt-2 text-sm text-muted-foreground">Estás al día. No hay novedades pendientes.</p>
              </div>
            ) : items === null ? (
              <p className="px-4 py-6 text-center text-sm text-muted-foreground">Cargando novedades…</p>
            ) : (
              <ul className="max-h-[50vh] divide-y divide-border/40 overflow-y-auto">
                {(items ?? []).map((a) => {
                  const meta = TYPE_META[a.type] ?? TYPE_META.update
                  const Icon = meta.icon
                  return (
                    <li key={a._id}>
                      <button type="button" onClick={goUpdates} className="flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/50">
                        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg" style={{ background: `${meta.color}14`, color: meta.color }}>
                          <Icon size={15} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-[13.5px] font-semibold leading-snug text-foreground">{a.title}</span>
                          <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 whitespace-nowrap text-[11.5px] text-muted-foreground">
                            {meta.label}
                            {a.requiresConsent && (<><span aria-hidden>·</span><span className="inline-flex items-center gap-0.5 font-semibold text-orange-600"><ShieldCheck size={11} /> Requiere aceptación</span></>)}
                            {timeAgo(a.publishedAt || a.createdAt) && (<><span aria-hidden>·</span>{timeAgo(a.publishedAt || a.createdAt)}</>)}
                          </span>
                        </span>
                        <span className="mt-2 h-2 w-2 shrink-0 rounded-full bg-red-500" aria-hidden />
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}

            <button type="button" onClick={goUpdates} className="flex w-full items-center justify-center gap-1 border-t border-border/50 px-4 py-3 text-sm font-semibold text-primary transition-colors hover:bg-muted/40">
              Ver todas las novedades <ChevronRight size={15} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
