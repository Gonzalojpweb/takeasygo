'use client'

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Sparkles, Calendar, Mail, Bell, CreditCard, Wallet, ShieldCheck, Clock, Store, MonitorSmartphone, CheckCircle2,
  AlertTriangle, Percent, Receipt, RefreshCw, HelpCircle, Zap, Search, ChevronLeft, ChevronRight, MapPin, ChevronDown, X, ArrowUpRight,
  type LucideIcon,
} from 'lucide-react'
import type { AnnouncementGuide, GuideIcon, GuidePage, GuideTone } from '@/lib/announcements/guide'

// ============================================================================
// Guía paso a paso de un anuncio (04/12/2026)
// ============================================================================
// Pantallas que el admin recorre con «Siguiente» y que terminan en una
// confirmación: marca lo que entendió y acepta. Solo texto (nunca HTML);
// **negritas** con dobles asteriscos.
// ============================================================================

const ICONS: Record<GuideIcon, LucideIcon> = {
  sparkles: Sparkles, calendar: Calendar, mail: Mail, bell: Bell, card: CreditCard, wallet: Wallet, shield: ShieldCheck,
  clock: Clock, store: Store, pos: MonitorSmartphone, check: CheckCircle2, alert: AlertTriangle, percent: Percent,
  receipt: Receipt, refresh: RefreshCw, help: HelpCircle, zap: Zap, search: Search,
}

const TONES: Record<GuideTone, { bg: string; border: string; fg: string; icon: string }> = {
  brand: { bg: 'color-mix(in oklab, var(--g-accent) 9%, white)', border: 'color-mix(in oklab, var(--g-accent) 28%, white)', fg: '#1f1a17', icon: 'var(--g-accent)' },
  info: { bg: '#eff6ff', border: '#bfdbfe', fg: '#1e3a5f', icon: '#2563eb' },
  warning: { bg: '#fffbeb', border: '#fcd34d', fg: '#5c3d00', icon: '#d97706' },
  success: { bg: '#ecfdf5', border: '#a7f3d0', fg: '#064e3b', icon: '#059669' },
}

/** Texto con **negritas**. Nunca interpreta HTML. */
function Rich({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g)
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith('**') && p.endsWith('**') ? <strong key={i} className="font-semibold text-zinc-900">{p.slice(2, -2)}</strong> : <span key={i}>{p}</span>,
      )}
    </>
  )
}

function PageBody({ page }: { page: GuidePage }) {
  const [openFaq, setOpenFaq] = useState<number | null>(0)
  return (
    <div className="space-y-5">
      {page.lead && (
        <p className="text-[15px] leading-relaxed text-zinc-600"><Rich text={page.lead} /></p>
      )}

      {page.highlights && page.highlights.length > 0 && (
        <div className="grid gap-2.5 sm:grid-cols-3">
          {page.highlights.map((h, i) => {
            const Icon = ICONS[h.icon]
            return (
              <motion.div
                key={i}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.08 + i * 0.07 }}
                className="rounded-2xl border border-zinc-100 bg-white p-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.04)]"
              >
                <span className="mb-2 flex h-9 w-9 items-center justify-center rounded-xl" style={{ background: 'color-mix(in oklab, var(--g-accent) 12%, white)', color: 'var(--g-accent)' }}>
                  <Icon size={18} strokeWidth={2.2} />
                </span>
                <p className="text-sm font-bold text-zinc-900">{h.title}</p>
                <p className="mt-0.5 text-[13px] leading-snug text-zinc-500"><Rich text={h.text} /></p>
              </motion.div>
            )
          })}
        </div>
      )}

      {page.steps && page.steps.length > 0 && (
        <ol className="relative space-y-3">
          {page.steps.map((s, i) => (
            <motion.li
              key={i}
              initial={{ opacity: 0, x: -8 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: 0.06 + i * 0.06 }}
              className="relative flex gap-3.5"
            >
              <div className="flex flex-col items-center">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-black text-white shadow-sm" style={{ background: 'var(--g-accent)' }}>
                  {i + 1}
                </span>
                {i < page.steps!.length - 1 && <span className="mt-1 w-px flex-1 bg-zinc-200" aria-hidden />}
              </div>
              <div className="min-w-0 flex-1 pb-1">
                <p className="text-[15px] font-bold text-zinc-900">{s.title}</p>
                {s.where && (
                  <p className="mt-1 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-semibold" style={{ background: 'color-mix(in oklab, var(--g-accent) 10%, white)', color: 'color-mix(in oklab, var(--g-accent) 75%, black)' }}>
                    <MapPin size={11} strokeWidth={2.5} aria-hidden /> {s.where}
                  </p>
                )}
                <p className="mt-1 text-[13.5px] leading-relaxed text-zinc-600"><Rich text={s.text} /></p>
              </div>
            </motion.li>
          ))}
        </ol>
      )}

      {page.example && (
        <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white">
          {page.example.label && <p className="border-b border-zinc-100 bg-zinc-50 px-4 py-2 text-xs font-bold uppercase tracking-wide text-zinc-500">{page.example.label}</p>}
          <div className="divide-y divide-zinc-100">
            {page.example.rows.map((r, i) => (
              <motion.div key={i} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.15 + i * 0.12 }} className="flex items-center justify-between gap-3 px-4 py-2.5">
                <span className={r.strong ? 'text-sm font-bold text-zinc-900' : 'text-sm text-zinc-600'}>{r.label}</span>
                <span className="text-base font-black tabular-nums" style={{ color: r.strong ? 'var(--g-accent)' : '#18181b' }}>{r.value}</span>
              </motion.div>
            ))}
          </div>
        </div>
      )}

      {page.bullets && page.bullets.length > 0 && (
        <ul className="space-y-2">
          {page.bullets.map((b, i) => (
            <li key={i} className="flex gap-2.5 text-[13.5px] leading-relaxed text-zinc-600">
              <CheckCircle2 size={16} className="mt-0.5 shrink-0" style={{ color: 'var(--g-accent)' }} aria-hidden />
              <span><Rich text={b} /></span>
            </li>
          ))}
        </ul>
      )}

      {page.callouts?.map((c, i) => {
        const t = TONES[c.tone]
        const Icon = ICONS[c.icon]
        return (
          <motion.div
            key={i}
            initial={{ opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ delay: 0.12 + i * 0.08 }}
            className="flex gap-3 rounded-2xl border p-4"
            style={{ background: t.bg, borderColor: t.border, color: t.fg }}
          >
            <Icon size={20} className="mt-0.5 shrink-0" style={{ color: t.icon }} aria-hidden />
            <div>
              <p className="text-sm font-bold">{c.title}</p>
              <p className="mt-1 text-[13.5px] leading-relaxed opacity-90"><Rich text={c.text} /></p>
            </div>
          </motion.div>
        )
      })}

      {page.faq && page.faq.length > 0 && (
        <div className="divide-y divide-zinc-100 overflow-hidden rounded-2xl border border-zinc-200 bg-white">
          {page.faq.map((f, i) => {
            const open = openFaq === i
            return (
              <div key={i}>
                <button type="button" onClick={() => setOpenFaq(open ? null : i)} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left" aria-expanded={open}>
                  <span className="text-sm font-semibold text-zinc-900">{f.q}</span>
                  <ChevronDown size={16} className="shrink-0 text-zinc-400 transition-transform" style={{ transform: open ? 'rotate(180deg)' : undefined }} aria-hidden />
                </button>
                <AnimatePresence initial={false}>
                  {open && (
                    <motion.p initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden px-4 text-[13.5px] leading-relaxed text-zinc-600">
                      <span className="block pb-3"><Rich text={f.a} /></span>
                    </motion.p>
                  )}
                </AnimatePresence>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

interface Props {
  title: string
  guide: AnnouncementGuide
  /** Aceptar (consentimiento) o marcar como leído. Sin onAccept = vista previa. */
  onAccept?: () => Promise<void> | void
  /** Cerrar sin aceptar. Ausente = no se puede cerrar (consentimiento obligatorio). */
  onClose?: () => void
  /** Ir a la sección del panel que indica la guía (después de aceptar). */
  onCta?: (adminPath: string) => void
  /** Ya aceptado: se puede releer sin volver a confirmar. */
  alreadyAccepted?: boolean
  /** Muestra «1 de 2» cuando hay varios anuncios en fila. */
  queueLabel?: string
}

export default function AnnouncementGuideModal({ title, guide, onAccept, onClose, onCta, alreadyAccepted, queueLabel }: Props) {
  const total = guide.pages.length + 1 // + confirmación
  const [index, setIndex] = useState(0)
  const [dir, setDir] = useState(1)
  const [checked, setChecked] = useState<boolean[]>(() => guide.acknowledgements.map(() => !!alreadyAccepted))
  const [busy, setBusy] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)

  const isConfirm = index === total - 1
  const page = isConfirm ? null : guide.pages[index]
  const allChecked = checked.every(Boolean)
  const style = useMemo(() => ({ '--g-accent': guide.accent } as CSSProperties), [guide.accent])

  useEffect(() => { scrollRef.current?.scrollTo({ top: 0 }) }, [index])
  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = prev }
  }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' && !isConfirm) go(1)
      if (e.key === 'ArrowLeft' && index > 0) go(-1)
      if (e.key === 'Escape' && onClose) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  function go(delta: number) {
    setDir(delta)
    setIndex((i) => Math.min(total - 1, Math.max(0, i + delta)))
  }

  async function accept() {
    if (!onAccept || busy) return
    setBusy(true)
    try { await onAccept() } finally { setBusy(false) }
  }

  const HeaderIcon: LucideIcon = page ? ICONS[page.icon] : ShieldCheck
  const header: ReactNode = (
    <div className="relative overflow-hidden px-6 pb-5 pt-6 text-white" style={{ background: 'linear-gradient(135deg, color-mix(in oklab, var(--g-accent) 88%, black) 0%, var(--g-accent) 55%, color-mix(in oklab, var(--g-accent) 70%, #ffd43b) 100%)' }}>
      <div className="pointer-events-none absolute -right-10 -top-10 h-40 w-40 rounded-full bg-white/10" aria-hidden />
      <div className="pointer-events-none absolute -bottom-16 right-16 h-32 w-32 rounded-full bg-white/10" aria-hidden />
      <div className="relative flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-white/80">
            {isConfirm ? 'Último paso' : page?.kicker || title}
            {queueLabel ? <span className="ml-2 rounded-full bg-white/20 px-2 py-0.5 normal-case tracking-normal">{queueLabel}</span> : null}
          </p>
          <h2 className="mt-1.5 text-[22px] font-black leading-tight tracking-tight sm:text-2xl">{isConfirm ? 'Antes de seguir' : page?.title}</h2>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white/20 backdrop-blur-sm">
            <HeaderIcon size={22} strokeWidth={2.2} aria-hidden />
          </span>
          {onClose && (
            <button type="button" onClick={onClose} className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/15 transition hover:bg-white/25" aria-label="Cerrar">
              <X size={16} />
            </button>
          )}
        </div>
      </div>
      <div className="relative mt-5 flex gap-1.5" aria-label={`Paso ${index + 1} de ${total}`}>
        {Array.from({ length: total }).map((_, i) => (
          <button
            key={i}
            type="button"
            onClick={() => { setDir(i > index ? 1 : -1); setIndex(i) }}
            className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/25"
            aria-label={`Ir al paso ${i + 1}`}
          >
            <motion.span className="block h-full rounded-full bg-white" initial={false} animate={{ width: i <= index ? '100%' : '0%' }} transition={{ duration: 0.35 }} />
          </button>
        ))}
      </div>
    </div>
  )

  return (
    <div className="fixed inset-0 z-[200] flex items-end justify-center sm:items-center sm:p-6" style={style} role="dialog" aria-modal="true" aria-label={title}>
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="absolute inset-0 bg-zinc-950/60 backdrop-blur-[3px]" onClick={onClose} />
      <motion.div
        initial={{ opacity: 0, y: 40, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ type: 'spring', damping: 26, stiffness: 300 }}
        className="relative flex max-h-[94dvh] w-full flex-col overflow-hidden rounded-t-[28px] bg-[#fbfaf9] shadow-2xl sm:max-w-2xl sm:rounded-[28px]"
      >
        {header}

        <div ref={scrollRef} className="flex-1 overflow-y-auto overscroll-contain px-6 py-6">
          <AnimatePresence mode="wait" custom={dir}>
            <motion.div
              key={index}
              custom={dir}
              initial={{ opacity: 0, x: dir * 28 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: dir * -28 }}
              transition={{ duration: 0.22 }}
            >
              {page ? (
                <PageBody page={page} />
              ) : (
                <div className="space-y-4">
                  <p className="text-[15px] leading-relaxed text-zinc-600">
                    {alreadyAccepted ? 'Ya confirmaste este aviso. Esto es lo que aceptaste:' : 'Marcá cada punto para confirmar que lo leíste y lo entendiste.'}
                  </p>
                  <div className="space-y-2.5">
                    {guide.acknowledgements.map((a, i) => (
                      <label
                        key={i}
                        className="flex cursor-pointer items-start gap-3 rounded-2xl border bg-white p-4 transition"
                        style={{ borderColor: checked[i] ? 'var(--g-accent)' : '#e4e4e7', boxShadow: checked[i] ? '0 0 0 3px color-mix(in oklab, var(--g-accent) 14%, transparent)' : undefined }}
                      >
                        <input
                          type="checkbox"
                          className="mt-0.5 h-5 w-5 shrink-0 cursor-pointer rounded-md"
                          style={{ accentColor: guide.accent }}
                          checked={checked[i]}
                          disabled={alreadyAccepted}
                          onChange={(e) => setChecked((prev) => prev.map((v, j) => (j === i ? e.target.checked : v)))}
                        />
                        <span className="text-[14px] leading-snug text-zinc-700">{a}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        </div>

        <div className="flex items-center gap-3 border-t border-zinc-200/70 bg-white/90 px-6 py-4 backdrop-blur" style={{ paddingBottom: 'max(16px, env(safe-area-inset-bottom))' }}>
          {index > 0 ? (
            <button type="button" onClick={() => go(-1)} className="flex h-12 items-center gap-1 rounded-2xl px-4 text-sm font-semibold text-zinc-600 transition hover:bg-zinc-100">
              <ChevronLeft size={16} /> Atrás
            </button>
          ) : (
            <span className="text-xs font-medium text-zinc-400">{total} pasos · 2 minutos</span>
          )}
          <div className="flex-1" />
          {!isConfirm ? (
            <button type="button" onClick={() => go(1)} className="flex h-12 items-center gap-1.5 rounded-2xl px-6 text-sm font-bold text-white shadow-sm transition active:scale-[0.98]" style={{ background: 'var(--g-accent)' }}>
              Siguiente <ChevronRight size={16} />
            </button>
          ) : alreadyAccepted || !onAccept ? (
            <div className="flex items-center gap-2">
              {guide.cta && onCta && (
                <button type="button" onClick={() => onCta(guide.cta!.adminPath)} className="flex h-12 items-center gap-1.5 rounded-2xl border border-zinc-200 px-4 text-sm font-semibold text-zinc-700 transition hover:bg-zinc-50">
                  {guide.cta.label} <ArrowUpRight size={15} />
                </button>
              )}
              {onClose && (
                <button type="button" onClick={onClose} className="flex h-12 items-center rounded-2xl px-6 text-sm font-bold text-white" style={{ background: 'var(--g-accent)' }}>
                  Cerrar
                </button>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={accept}
              disabled={!allChecked || busy}
              className="flex h-12 items-center gap-2 rounded-2xl px-6 text-sm font-bold text-white shadow-sm transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
              style={{ background: 'var(--g-accent)' }}
            >
              <ShieldCheck size={16} /> {busy ? 'Guardando…' : guide.acceptLabel}
            </button>
          )}
        </div>
      </motion.div>
    </div>
  )
}
