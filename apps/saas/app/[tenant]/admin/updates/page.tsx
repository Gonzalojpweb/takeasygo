'use client'

import { useState, useEffect, useCallback, useMemo, type CSSProperties } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { motion } from 'framer-motion'
import {
  Bell, Sparkles, ArrowUpCircle, AlertTriangle, Wrench, CheckCircle2, ShieldCheck, ChevronDown, PlayCircle, Clock,
  Calendar, Mail, CreditCard, Wallet, Store, MonitorSmartphone, Percent, Receipt, RefreshCw, HelpCircle, Zap, Search,
  type LucideIcon,
} from 'lucide-react'
import { format } from 'date-fns'
import { es } from 'date-fns/locale'
import AnnouncementGuideModal from '@/components/announcements/AnnouncementGuide'
import { notifyAnnouncementsChanged } from '@/components/admin/NotificationBell'
import type { AnnouncementGuide, GuideIcon } from '@/lib/announcements/guide'

// ============================================================================
// Novedades del panel (rediseño 04/12/2026)
// ============================================================================
// Arriba «Para revisar ahora»: lo que hay que aceptar y lo no leído, con
// tarjetas grandes (las guías con su color, una vista previa y el botón para
// recorrerlas). Abajo «Anteriores», en una lista compacta que se despliega.
// Orden: aceptación pendiente → sin leer → por fecha (la más nueva primero).
// ============================================================================

interface Announcement {
  _id: string
  title: string
  content: string
  type: 'feature' | 'update' | 'alert' | 'maintenance'
  publishedAt?: string
  createdAt: string
  read: boolean
  accepted?: boolean
  requiresConsent?: boolean
  guide?: AnnouncementGuide | null
}

const TYPE_META = {
  feature: { icon: Sparkles, label: 'Nueva función', color: '#6366f1' },
  update: { icon: ArrowUpCircle, label: 'Actualización', color: '#2563eb' },
  alert: { icon: AlertTriangle, label: 'Importante', color: '#dc2626' },
  maintenance: { icon: Wrench, label: 'Mantenimiento', color: '#d97706' },
} as const

const GUIDE_ICONS: Record<GuideIcon, LucideIcon> = {
  sparkles: Sparkles, calendar: Calendar, mail: Mail, bell: Bell, card: CreditCard, wallet: Wallet, shield: ShieldCheck,
  clock: Clock, store: Store, pos: MonitorSmartphone, check: CheckCircle2, alert: AlertTriangle, percent: Percent,
  receipt: Receipt, refresh: RefreshCw, help: HelpCircle, zap: Zap, search: Search,
}

const dateOf = (a: Announcement) => new Date(a.publishedAt || a.createdAt).getTime()
const needsAction = (a: Announcement) => (a.requiresConsent ? !a.accepted : !a.read)
const plain = (t?: string) => (t ?? '').replace(/\*\*/g, '')

function GuideHero({ ann, onOpen }: { ann: Announcement; onOpen: () => void }) {
  const guide = ann.guide!
  const first = guide.pages[0]
  const pending = ann.requiresConsent && !ann.accepted
  const lead = plain(first.lead)
  const style = { '--g-accent': guide.accent } as CSSProperties
  return (
    <motion.article
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      className="overflow-hidden rounded-3xl border border-black/5 bg-white shadow-[0_8px_30px_rgba(0,0,0,0.06)]"
      style={style}
    >
      <div className="relative overflow-hidden px-6 pb-6 pt-5 text-white sm:px-7" style={{ background: 'linear-gradient(135deg, color-mix(in oklab, var(--g-accent) 85%, black) 0%, var(--g-accent) 55%, color-mix(in oklab, var(--g-accent) 70%, #ffd43b) 100%)' }}>
        <div className="pointer-events-none absolute -right-12 -top-12 h-44 w-44 rounded-full bg-white/10" aria-hidden />
        <div className="pointer-events-none absolute -bottom-20 right-24 h-36 w-36 rounded-full bg-white/10" aria-hidden />
        <div className="relative flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-white/20 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider backdrop-blur-sm">{first.kicker || TYPE_META[ann.type].label}</span>
          {pending && (
            <span className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[11px] font-bold" style={{ color: 'var(--g-accent)' }}>
              <ShieldCheck size={12} /> Requiere tu aceptación
            </span>
          )}
          {!pending && ann.accepted && (
            <span className="inline-flex items-center gap-1 rounded-full bg-white/20 px-2.5 py-1 text-[11px] font-bold"><CheckCircle2 size={12} /> Aceptado</span>
          )}
        </div>
        <h2 className="relative mt-3 max-w-[30ch] text-2xl font-black leading-tight tracking-tight sm:text-[28px]">{ann.title}</h2>
        {lead && <p className="relative mt-2 line-clamp-3 max-w-[60ch] text-[14.5px] leading-relaxed text-white/90">{lead}</p>}
      </div>

      {first.highlights && first.highlights.length > 0 && (
        <div className="grid gap-px bg-zinc-100 sm:grid-cols-3">
          {first.highlights.map((h, i) => {
            const Icon = GUIDE_ICONS[h.icon]
            return (
              <div key={i} className="flex items-start gap-3 bg-white px-5 py-4">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl" style={{ background: 'color-mix(in oklab, var(--g-accent) 12%, white)', color: 'var(--g-accent)' }}>
                  <Icon size={18} />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-zinc-900">{h.title}</p>
                  <p className="mt-0.5 text-[12.5px] leading-snug text-zinc-500">{plain(h.text)}</p>
                </div>
              </div>
            )
          })}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 sm:px-7">
        <p className="flex items-center gap-1.5 text-xs text-zinc-500">
          <Clock size={13} /> {guide.pages.length + 1} pasos · 2 minutos · {format(new Date(dateOf(ann)), "d 'de' MMMM", { locale: es })}
        </p>
        <button
          type="button"
          onClick={onOpen}
          className="inline-flex h-11 items-center gap-2 rounded-2xl px-5 text-sm font-bold text-white shadow-sm transition active:scale-[0.98]"
          style={{ background: 'var(--g-accent)' }}
        >
          <PlayCircle size={17} /> {pending ? 'Ver la guía y aceptar' : 'Ver la guía'}
        </button>
      </div>
    </motion.article>
  )
}

function PlainCard({ ann, onRead, marking, onContentClick }: { ann: Announcement; onRead: () => void; marking: boolean; onContentClick: (e: React.MouseEvent<HTMLDivElement>) => void }) {
  const meta = TYPE_META[ann.type] ?? TYPE_META.update
  const Icon = meta.icon
  return (
    <motion.article initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="overflow-hidden rounded-3xl border border-black/5 bg-white shadow-[0_8px_30px_rgba(0,0,0,0.05)]">
      <div className="flex items-start gap-4 p-6">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl" style={{ background: `${meta.color}14`, color: meta.color }}>
          <Icon size={22} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider" style={{ color: meta.color }}>{meta.label}</span>
            <span className="text-[11px] text-zinc-400">{format(new Date(dateOf(ann)), "d 'de' MMMM", { locale: es })}</span>
          </div>
          <h2 className="mt-1 text-lg font-bold leading-snug text-zinc-900">{ann.title}</h2>
          <div
            onClick={onContentClick}
            className="prose prose-sm mt-2 max-w-none text-[14px] leading-relaxed text-zinc-600 prose-a:font-semibold prose-a:text-primary prose-strong:text-zinc-900"
            dangerouslySetInnerHTML={{ __html: ann.content }}
          />
        </div>
      </div>
      <div className="flex justify-end border-t border-zinc-100 px-6 py-3">
        <button
          type="button"
          onClick={onRead}
          disabled={marking}
          className="inline-flex h-10 items-center gap-1.5 rounded-xl px-4 text-sm font-semibold text-primary transition hover:bg-primary/5 disabled:opacity-50"
        >
          <CheckCircle2 size={15} /> {marking ? 'Guardando…' : 'Listo, ya lo leí'}
        </button>
      </div>
    </motion.article>
  )
}

export default function UpdatesPage() {
  const params = useParams()
  const router = useRouter()
  const tenantSlug = params.tenant as string
  const [announcements, setAnnouncements] = useState<Announcement[]>([])
  const [loading, setLoading] = useState(true)
  const [marking, setMarking] = useState<string[]>([])
  const [openGuideId, setOpenGuideId] = useState<string | null>(null)
  const [expandedId, setExpandedId] = useState<string | null>(null)

  const handleContentClick = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    const anchor = (e.target as HTMLElement).closest('a')
    if (!anchor) return
    const href = anchor.getAttribute('href')
    if (!href || href.startsWith('http') || href.startsWith('mailto:') || href.startsWith('#')) return
    e.preventDefault()
    router.push(href.startsWith('/') ? `/${tenantSlug}${href}` : `/${tenantSlug}/${href}`)
  }, [tenantSlug, router])

  useEffect(() => {
    if (!tenantSlug) return
    fetch(`/api/${tenantSlug}/announcements?scope=all`)
      .then(r => r.json())
      .then(data => { if (data.announcements) setAnnouncements(data.announcements) })
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [tenantSlug])

  const { pending, past } = useMemo(() => {
    const sorted = [...announcements].sort((a, b) => dateOf(b) - dateOf(a))
    const pend = sorted.filter(needsAction).sort((a, b) => Number(!!b.requiresConsent) - Number(!!a.requiresConsent) || Number(!!b.guide) - Number(!!a.guide) || dateOf(b) - dateOf(a))
    return { pending: pend, past: sorted.filter(a => !needsAction(a)) }
  }, [announcements])

  const openGuide = announcements.find(a => a._id === openGuideId && a.guide)

  async function markAsRead(ids: string[]) {
    setMarking(prev => [...prev, ...ids])
    try {
      await fetch(`/api/${tenantSlug}/announcements`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ announcementIds: ids }),
      })
      setAnnouncements(prev => prev.map(a => (ids.includes(a._id) ? { ...a, read: true } : a)))
      notifyAnnouncementsChanged()
    } catch {}
    setMarking(prev => prev.filter(id => !ids.includes(id)))
  }

  async function acceptGuide(ann: Announcement) {
    try {
      const res = await fetch(`/api/${tenantSlug}/announcements`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ announcementIds: [ann._id], action: ann.requiresConsent ? 'accept' : undefined }),
      })
      if (res.ok) {
        setAnnouncements(prev => prev.map(a => (a._id === ann._id ? { ...a, read: true, accepted: a.requiresConsent ? true : a.accepted } : a)))
        notifyAnnouncementsChanged()
      }
    } catch {}
    setOpenGuideId(null)
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="animate-pulse text-sm text-muted-foreground">Cargando…</div>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-4xl space-y-10 pb-16">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2.5 text-3xl font-black tracking-tight text-foreground">
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-primary/10 text-primary"><Bell size={22} /></span>
            Novedades
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">Lo nuevo de TakeasyGO y los avisos importantes de tu cuenta.</p>
        </div>
        {pending.length > 0 && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-red-500/10 px-3 py-1.5 text-sm font-bold text-red-600">
            <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" /> {pending.length} para revisar
          </span>
        )}
      </div>

      {announcements.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-border py-20 text-center">
          <Bell size={40} className="mx-auto mb-4 text-muted-foreground/30" />
          <p className="text-sm text-muted-foreground/70">Todavía no hay novedades.</p>
        </div>
      ) : (
        <>
          <section className="space-y-4">
            <h2 className="text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground">Para revisar ahora</h2>
            {pending.length === 0 ? (
              <div className="flex items-center gap-3 rounded-3xl border border-emerald-200 bg-emerald-50 px-6 py-5 text-emerald-800">
                <CheckCircle2 size={22} />
                <p className="text-sm font-semibold">Estás al día: no tenés novedades pendientes.</p>
              </div>
            ) : (
              pending.map(ann =>
                ann.guide ? (
                  <GuideHero key={ann._id} ann={ann} onOpen={() => setOpenGuideId(ann._id)} />
                ) : (
                  <PlainCard key={ann._id} ann={ann} marking={marking.includes(ann._id)} onRead={() => markAsRead([ann._id])} onContentClick={handleContentClick} />
                ),
              )
            )}
          </section>

          {past.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground">Anteriores</h2>
              <div className="divide-y divide-border/60 overflow-hidden rounded-3xl border border-border/60 bg-card">
                {past.map(ann => {
                  const meta = TYPE_META[ann.type] ?? TYPE_META.update
                  const Icon = meta.icon
                  const open = expandedId === ann._id
                  return (
                    <div key={ann._id}>
                      <button
                        type="button"
                        onClick={() => (ann.guide ? setOpenGuideId(ann._id) : setExpandedId(open ? null : ann._id))}
                        className="flex w-full items-center gap-3 px-5 py-4 text-left transition-colors hover:bg-muted/40"
                        aria-expanded={ann.guide ? undefined : open}
                      >
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl" style={{ background: `${ann.guide?.accent ?? meta.color}14`, color: ann.guide?.accent ?? meta.color }}>
                          <Icon size={16} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold text-foreground">{ann.title}</span>
                          <span className="text-xs text-muted-foreground">
                            {meta.label} · {format(new Date(dateOf(ann)), "d 'de' MMMM yyyy", { locale: es })}
                            {ann.accepted ? ' · Aceptado' : ''}
                          </span>
                        </span>
                        {ann.guide ? (
                          <span className="shrink-0 text-xs font-semibold text-primary">Ver guía</span>
                        ) : (
                          <ChevronDown size={16} className="shrink-0 text-muted-foreground transition-transform" style={{ transform: open ? 'rotate(180deg)' : undefined }} />
                        )}
                      </button>
                      {open && !ann.guide && (
                        <div
                          onClick={handleContentClick}
                          className="prose prose-sm max-w-none px-5 pb-5 pl-[68px] text-[13.5px] leading-relaxed text-muted-foreground"
                          dangerouslySetInnerHTML={{ __html: ann.content }}
                        />
                      )}
                    </div>
                  )
                })}
              </div>
            </section>
          )}
        </>
      )}

      {openGuide?.guide && (
        <AnnouncementGuideModal
          title={openGuide.title}
          guide={openGuide.guide}
          alreadyAccepted={openGuide.requiresConsent ? !!openGuide.accepted : openGuide.read}
          onAccept={() => acceptGuide(openGuide)}
          onClose={() => setOpenGuideId(null)}
          onCta={(path) => { setOpenGuideId(null); router.push(`/${tenantSlug}/admin/${path}`) }}
        />
      )}
    </div>
  )
}
