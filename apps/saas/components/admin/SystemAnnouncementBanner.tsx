'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { motion, AnimatePresence } from 'framer-motion'
import { X, Sparkles, ArrowUpCircle, AlertTriangle, Wrench, ChevronRight, ShieldCheck } from 'lucide-react'
import AnnouncementGuideModal from '@/components/announcements/AnnouncementGuide'
import { notifyAnnouncementsChanged } from '@/components/admin/NotificationBell'
import type { AnnouncementGuide } from '@/lib/announcements/guide'

interface Announcement {
  _id: string
  title: string
  content: string
  type: 'feature' | 'update' | 'alert' | 'maintenance'
  requiresConsent?: boolean
  guide?: AnnouncementGuide | null
}

/** 04/12/2026: cada cuánto se buscan anuncios nuevos con la sesión abierta. */
const POLL_MS = 60_000

const TYPE_STYLES = {
  feature: { icon: Sparkles, accent: '#818cf8' },
  update: { icon: ArrowUpCircle, accent: '#60a5fa' },
  alert: { icon: AlertTriangle, accent: '#f87171' },
  maintenance: { icon: Wrench, accent: '#fbbf24' },
} as const

interface Props {
  tenantSlug: string
  /** Admin o encargado: los únicos que pueden aceptar (y ven las guías). */
  canAccept?: boolean
}

export function SystemAnnouncementBanner({ tenantSlug, canAccept = false }: Props) {
  const router = useRouter()
  const [announcements, setAnnouncements] = useState<Announcement[]>([])
  const [loading, setLoading] = useState(true)
  const [dismissed, setDismissed] = useState(false)
  const [accepting, setAccepting] = useState(false)

  // Guías (anuncios con paso a paso): se muestran de a una, en pantalla completa.
  const [guideQueue, setGuideQueue] = useState<Announcement[]>([])
  const [guideTotal, setGuideTotal] = useState(0)
  const handledRef = useRef<Set<string>>(new Set())

  // 04/12/2026: además de al entrar, se buscan anuncios nuevos cada minuto y
  // al volver a la pestaña: un admin con la sesión abierta los ve sin recargar.
  useEffect(() => {
    if (!tenantSlug) { setLoading(false); return }
    let cancelled = false
    const load = () => {
      fetch(`/api/${tenantSlug}/announcements`)
        .then(r => (r.ok ? r.json() : null))
        .then(data => {
          if (cancelled || !data) return
          const list: Announcement[] = (data.announcements ?? []).filter((a: Announcement) => !handledRef.current.has(a._id))
          const guides = canAccept ? list.filter(a => a.guide) : []
          const plain = list.filter(a => !a.guide)
          if (guides.length > 0) {
            setGuideQueue(prev => {
              const known = new Set(prev.map(g => g._id))
              const next = [...prev, ...guides.filter(g => !known.has(g._id))]
              setGuideTotal(t => Math.max(t, next.length))
              return next
            })
          }
          if (plain.length > 0) {
            setAnnouncements(prev => {
              const known = new Set(prev.map(p => p._id))
              const fresh = plain.filter(p => !known.has(p._id))
              if (fresh.length > 0) setDismissed(false)
              return [...prev, ...fresh]
            })
          }
        })
        .catch(() => {})
        .finally(() => { if (!cancelled) setLoading(false) })
    }
    load()
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') load() }, POLL_MS)
    const onVisible = () => { if (document.visibilityState === 'visible') load() }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)
    return () => {
      cancelled = true
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onVisible)
    }
  }, [tenantSlug, canAccept])

  const markAsRead = useCallback(async (ids: string[]) => {
    try {
      await fetch(`/api/${tenantSlug}/announcements`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ announcementIds: ids }),
      })
      notifyAnnouncementsChanged()
    } catch {}
  }, [tenantSlug])

  const acceptAnnouncements = useCallback(async (ids: string[]) => {
    setAccepting(true)
    try {
      await fetch(`/api/${tenantSlug}/announcements`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ announcementIds: ids, action: 'accept' }),
      })
      notifyAnnouncementsChanged()
    } catch {}
    setAccepting(false)
  }, [tenantSlug])

  const handleDismissNormal = useCallback(() => {
    const normalIds = announcements.filter(a => !a.requiresConsent).map(a => a._id)
    if (normalIds.length > 0) markAsRead(normalIds)
    announcements.forEach(a => { if (!a.requiresConsent) handledRef.current.add(a._id) })
    setDismissed(true)
  }, [announcements, markAsRead])

  /** Cierra la guía actual (aceptada o leída) y pasa a la siguiente. */
  const finishGuide = useCallback(async (ann: Announcement) => {
    handledRef.current.add(ann._id)
    if (ann.requiresConsent) await acceptAnnouncements([ann._id])
    else await markAsRead([ann._id])
    setGuideQueue(prev => prev.filter(g => g._id !== ann._id))
    const path = ann.guide?.cta?.adminPath
    if (path) router.push(`/${tenantSlug}/admin/${path}`)
  }, [acceptAnnouncements, markAsRead, router, tenantSlug])

  const handleAcceptConsent = useCallback(async () => {
    const consentIds = announcements.filter(a => a.requiresConsent).map(a => a._id)
    const normalIds = announcements.filter(a => !a.requiresConsent).map(a => a._id)
    if (consentIds.length > 0) await acceptAnnouncements(consentIds)
    if (normalIds.length > 0) await markAsRead(normalIds)
    announcements.forEach(a => handledRef.current.add(a._id))
    setDismissed(true)
  }, [announcements, acceptAnnouncements, markAsRead])

  const currentGuide = guideQueue[0]
  if (currentGuide?.guide) {
    const position = guideTotal - guideQueue.length + 1
    return (
      <AnnouncementGuideModal
        key={currentGuide._id}
        title={currentGuide.title}
        guide={currentGuide.guide}
        queueLabel={guideTotal > 1 ? `${position} de ${guideTotal}` : undefined}
        onAccept={() => finishGuide(currentGuide)}
        onClose={currentGuide.requiresConsent ? undefined : () => finishGuide(currentGuide)}
      />
    )
  }

  if (loading || dismissed || announcements.length === 0) return null

  const hasConsentRequired = announcements.some(a => a.requiresConsent)
  const hasNormal = announcements.some(a => !a.requiresConsent)
  const latestType = announcements[announcements.length - 1].type
  const style = TYPE_STYLES[latestType]
  const Icon = style.icon
  const count = announcements.length

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0, y: -20, scale: 0.95 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: -20, scale: 0.95 }}
        transition={{ type: 'spring', damping: 24, stiffness: 320 }}
        className="fixed top-4 left-1/2 -translate-x-1/2 z-[120] w-[92vw] max-w-[420px]"
        style={{ pointerEvents: 'auto' }}
      >
        <div
          style={{
            background: 'linear-gradient(160deg, #1e1b19 0%, #161310 100%)',
            border: '1px solid rgba(255,255,255,0.07)',
            borderRadius: 18,
            boxShadow: '0 12px 40px rgba(0,0,0,0.6), 0 0 0 1px rgba(255,255,255,0.04)',
          }}
        >
          <div
            className="absolute top-0 left-0 right-0 h-[3px]"
            style={{ background: `linear-gradient(90deg, ${style.accent} 60%, transparent)`, borderRadius: '18px 18px 0 0' }}
          />

          <div className="px-5 py-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <div
                  className="shrink-0 flex items-center justify-center"
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 11,
                    background: `${style.accent}15`,
                    border: `1px solid ${style.accent}30`,
                  }}
                >
                  <Icon size={17} style={{ color: style.accent }} />
                </div>

                <div className="min-w-0">
                  <span style={{ fontSize: 13, fontWeight: 700, color: '#f7f4f2', letterSpacing: '-0.01em' }}>
                    {hasConsentRequired ? 'Aviso importante del sistema' : 'Novedades del sistema'}
                  </span>
                  <span
                    className="ml-2 inline-flex items-center justify-center"
                    style={{
                      fontSize: 10,
                      fontWeight: 700,
                      color: '#f7f4f2',
                      background: style.accent,
                      borderRadius: 99,
                      padding: '1px 6px',
                      minWidth: 18,
                      height: 18,
                      verticalAlign: 'middle',
                    }}
                  >
                    {count}
                  </span>
                </div>
              </div>

              {/* Solo mostrar X si hay anuncios normales (no consent-required) */}
              {hasNormal && (
                <button
                  onClick={handleDismissNormal}
                  className="shrink-0 flex items-center justify-center transition-all active:scale-90"
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: 9,
                    background: 'rgba(255,255,255,0.05)',
                    border: '1px solid rgba(255,255,255,0.06)',
                    cursor: 'pointer',
                  }}
                >
                  <X size={12} style={{ color: '#6e6560' }} />
                </button>
              )}
            </div>

            <p className="mt-2.5 ml-[48px]" style={{ fontSize: 12.5, color: '#8a7f7a', lineHeight: 1.5 }}>
              {hasConsentRequired
                ? 'Hay un aviso importante que requiere tu lectura y aceptación para continuar.'
                : count === 1
                  ? 'Hay una novedad nueva desde tu último ingreso.'
                  : `Tenés ${count} novedades nuevas desde tu último ingreso.`}
            </p>

            <div className="mt-3 ml-[48px] flex items-center gap-3">
              {hasConsentRequired && (
                <button
                  onClick={handleAcceptConsent}
                  disabled={accepting}
                  className="inline-flex items-center gap-1.5 transition-all active:scale-95 disabled:opacity-50"
                  style={{
                    fontSize: 12,
                    fontWeight: 700,
                    color: '#fff',
                    background: style.accent,
                    border: 'none',
                    borderRadius: 8,
                    padding: '6px 14px',
                    cursor: accepting ? 'wait' : 'pointer',
                  }}
                >
                  <ShieldCheck size={13} />
                  {accepting ? 'Procesando...' : 'He leído y acepto'}
                </button>
              )}

              <button
                onClick={() => { handleDismissNormal(); router.push(`/${tenantSlug}/admin/updates`) }}
                className="inline-flex items-center gap-1 transition-all active:scale-95"
                style={{
                  fontSize: 12,
                  fontWeight: 700,
                  color: style.accent,
                  cursor: 'pointer',
                  background: 'none',
                  border: 'none',
                  padding: 0,
                }}
              >
                Ver novedades
                <ChevronRight size={13} style={{ color: style.accent }} />
              </button>
            </div>
          </div>
        </div>
      </motion.div>
    </AnimatePresence>
  )
}
