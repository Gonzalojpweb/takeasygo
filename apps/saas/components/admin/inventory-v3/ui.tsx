'use client'

// ============================================================================
// Inventario V3 — piezas de interfaz compartidas (accesibles)
// ============================================================================
// · Estados de vista DIFERENCIADOS: cargando · error (con reintento) · vacío.
// · Campo con su error al lado (aria-invalid + aria-describedby).
// · Panel: lateral en escritorio, pantalla completa en el celular. El foco
//   entra al panel, queda atrapado y vuelve al disparador al cerrar (Radix).
// · Selector de insumos con teclado (combobox + listbox).
// · Áreas táctiles de 44 px como mínimo; nunca información solo por color.
// ============================================================================

import { useId } from 'react'
import { AlertTriangle, CheckCircle2, CircleHelp, Loader2, Plus, RefreshCw, X, XCircle } from 'lucide-react'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { cn } from '@/lib/utils'
import { SearchCombobox } from '@/components/search/SearchCombobox'
import { normalizeSearch } from '@takeasygo/business/browser'
import type { ApiError } from './data/api'

export const btnPrimary =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-bold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-50'
export const btnSecondary =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border-2 border-border bg-background px-4 text-sm font-bold text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-50'
export const btnGhost =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-3 text-sm font-semibold text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-primary/40 disabled:opacity-50'
export const inputClass =
  'block min-h-11 w-full rounded-xl border-2 border-border bg-background px-3 text-base text-foreground placeholder:text-muted-foreground focus-visible:border-primary focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-primary/30 aria-[invalid=true]:border-red-600 disabled:opacity-60'

// ── Estados de vista ─────────────────────────────────────────────────────────

export function LoadingBlock({ label = 'Cargando…', rows = 3 }: { label?: string; rows?: number }) {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="space-y-3">
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} aria-hidden className="h-16 animate-pulse rounded-2xl bg-muted" />
      ))}
    </div>
  )
}

export function ErrorBlock({ error, onRetry, what }: { error: ApiError; onRetry?: () => void; what: string }) {
  return (
    <div role="alert" className="flex flex-col items-start gap-3 rounded-2xl border-2 border-red-600/30 bg-red-50 p-5 text-red-900 dark:bg-red-950/30 dark:text-red-100">
      <div className="flex items-center gap-2 font-bold">
        <XCircle size={20} aria-hidden /> No pudimos cargar {what}
      </div>
      <p className="text-sm">{error.message}</p>
      {onRetry && (
        <button type="button" onClick={onRetry} className={btnSecondary}>
          <RefreshCw size={16} aria-hidden /> Reintentar
        </button>
      )}
    </div>
  )
}

export function EmptyBlock({ icon, title, children, action }: { icon?: React.ReactNode; title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-border px-6 py-10 text-center">
      {icon && <span aria-hidden className="text-muted-foreground">{icon}</span>}
      <h3 className="text-base font-bold">{title}</h3>
      {children && <div className="max-w-md text-sm text-muted-foreground">{children}</div>}
      {action}
    </div>
  )
}

/** Mensaje de éxito o error de una acción, anunciado por lectores de pantalla. */
export function Notice({ tone, children }: { tone: 'success' | 'error' | 'info'; children: React.ReactNode }) {
  const Icon = tone === 'success' ? CheckCircle2 : tone === 'error' ? AlertTriangle : CircleHelp
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={cn(
        'flex items-start gap-2 rounded-xl border-2 p-3 text-sm font-medium',
        tone === 'success' && 'border-emerald-600/30 bg-emerald-50 text-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-100',
        tone === 'error' && 'border-red-600/30 bg-red-50 text-red-900 dark:bg-red-950/30 dark:text-red-100',
        tone === 'info' && 'border-border bg-muted/50 text-foreground',
      )}
    >
      <Icon size={18} aria-hidden className="mt-0.5 shrink-0" />
      <div>{children}</div>
    </div>
  )
}

// ── Etiqueta de estado (texto + ícono; el color nunca va solo) ──────────────

export type Tone = 'neutral' | 'danger' | 'warning' | 'ok' | 'info'

export function StatusTag({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  const Icon = tone === 'danger' ? XCircle : tone === 'warning' ? AlertTriangle : tone === 'ok' ? CheckCircle2 : CircleHelp
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-bold',
        tone === 'danger' && 'border-red-600/40 bg-red-50 text-red-800 dark:bg-red-950/40 dark:text-red-200',
        tone === 'warning' && 'border-amber-600/40 bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-100',
        tone === 'ok' && 'border-emerald-600/40 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200',
        (tone === 'neutral' || tone === 'info') && 'border-border bg-muted text-foreground',
      )}
    >
      <Icon size={14} aria-hidden />
      {children}
    </span>
  )
}

/** Filtro de lista: botón conmutable (aria-pressed), 44 px de alto. */
export function FilterChip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'min-h-11 rounded-full border-2 px-4 text-sm font-bold focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-primary/40',
        active ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background hover:bg-muted',
      )}
    >
      {children}
    </button>
  )
}

// ── Campo con error al lado ─────────────────────────────────────────────────

export function Field({
  label,
  hint,
  error,
  children,
  className,
}: {
  label: string
  hint?: string
  error?: string | null
  /** Recibe los atributos de accesibilidad para el control. */
  children: (a11y: { id: string; 'aria-invalid': boolean; 'aria-describedby': string | undefined }) => React.ReactNode
  className?: string
}) {
  const id = useId()
  const hintId = hint ? `${id}-hint` : undefined
  const errId = error ? `${id}-err` : undefined
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <label htmlFor={id} className="text-sm font-bold text-foreground">
        {label}
      </label>
      {children({ id, 'aria-invalid': Boolean(error), 'aria-describedby': [hintId, errId].filter(Boolean).join(' ') || undefined })}
      {hint && !error && (
        <p id={hintId} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
      {error && (
        <p id={errId} className="flex items-center gap-1 text-sm font-semibold text-red-700 dark:text-red-300">
          <AlertTriangle size={14} aria-hidden /> {error}
        </p>
      )}
    </div>
  )
}

// ── Panel lateral / pantalla completa ───────────────────────────────────────

export function Panel({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  wide,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: string
  children: React.ReactNode
  footer?: React.ReactNode
  wide?: boolean
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        showCloseButton={false}
        className={cn('flex h-full w-full flex-col gap-0 p-0 sm:max-w-xl', wide && 'sm:max-w-2xl')}
      >
        <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0">
            <SheetTitle className="text-lg font-black tracking-tight">{title}</SheetTitle>
            {description ? (
              <SheetDescription className="mt-1 text-sm text-muted-foreground">{description}</SheetDescription>
            ) : (
              <SheetDescription className="sr-only">{title}</SheetDescription>
            )}
          </div>
          <button type="button" onClick={() => onOpenChange(false)} className={cn(btnGhost, 'min-w-11 shrink-0')} aria-label="Cerrar panel">
            <X size={20} aria-hidden />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">{children}</div>
        {footer && <div className="border-t border-border bg-background px-5 py-4">{footer}</div>}
      </SheetContent>
    </Sheet>
  )
}

// ── Selector de insumos con búsqueda (combobox accesible) ──────────────────
// 06/12/2026: usa el autocompletado compartido (sin tildes, por palabras,
// errores de tipeo, código exacto primero) con el mismo teclado de todo el
// sistema. Con el campo vacío muestra los primeros (más usados primero).

export interface PickerItem {
  id: string
  label: string
  meta?: string
  /** Código / SKU: si se escribe completo, va primero. */
  code?: string
}

// Los insumos de mercadería llevan el código al final del nombre: «Funda · Negra (FUN-NEG)».
const codeFromLabel = (label: string) => /\(([A-Za-z0-9][A-Za-z0-9-]*)\)\s*$/.exec(label)?.[1]
const pickerFields = (i: PickerItem) => [i.label, { text: i.code ?? codeFromLabel(i.label), code: true }, { text: i.meta, weight: 0.3 }]
const pickerKey = (i: PickerItem) => i.id
const pickerLabel = (i: PickerItem) => i.label
const pickerMeta = (i: PickerItem) => i.meta

export function SearchPicker({
  label,
  placeholder,
  items,
  onPick,
  onCreate,
  createLabel = 'Crear',
  error,
  autoFocus,
}: {
  label: string
  placeholder?: string
  items: PickerItem[]
  onPick: (id: string) => void
  /** Si existe, ofrece crear lo escrito cuando no hay coincidencia exacta. */
  onCreate?: (name: string) => void
  createLabel?: string
  error?: string | null
  autoFocus?: boolean
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <SearchCombobox
        items={items}
        getFields={pickerFields}
        getKey={pickerKey}
        getLabel={pickerLabel}
        getMeta={pickerMeta}
        onSelect={(i) => onPick(i.id)}
        label={label}
        placeholder={placeholder}
        autoFocus={autoFocus}
        showAllOnEmpty
        invalid={Boolean(error)}
        inputClassName={cn(inputClass, 'pl-10')}
        extraOption={onCreate ? (q) => (
          items.some((i) => normalizeSearch(i.label) === normalizeSearch(q))
            ? null
            : { label: <><Plus size={16} aria-hidden /> {createLabel} «{q}»</>, onSelect: onCreate }
        ) : undefined}
      />
      {error && <p className="text-sm font-semibold text-red-700 dark:text-red-300">{error}</p>}
    </div>
  )
}

export function Spinner({ label }: { label: string }) {
  return (
    <span role="status" className="inline-flex items-center gap-2">
      <Loader2 size={16} aria-hidden className="animate-spin" />
      <span className="sr-only">{label}</span>
    </span>
  )
}
