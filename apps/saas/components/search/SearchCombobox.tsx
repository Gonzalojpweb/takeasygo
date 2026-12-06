'use client'

// ============================================================================
// Autocompletado compartido del SaaS (06/12/2026)
// ============================================================================
// Campo + lista desplegable sobre la búsqueda compartida de
// @takeasygo/business (sin tildes, por palabras, con errores de tipeo y
// orden empieza con > contiene > error). Teclado igual en todo el sistema
// (comboboxKey): ↑↓ mueven, Enter elige, Esc cierra / borra / deja pasar.
// Local: la lista ya está en el cliente, sin espera ni pedidos al servidor.
// ============================================================================

import { useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { Search, X } from 'lucide-react'
import { comboboxKey, highlightRanges, prepareSearch, runSearch, type SearchFieldInput } from '@takeasygo/business/browser'
import { cn } from '@/lib/utils'

/** Texto con las coincidencias resaltadas (ignora tildes y mayúsculas). */
export function Highlight({ text, query, className }: { text: string; query: string; className?: string }) {
  const ranges = highlightRanges(text, query)
  if (ranges.length === 0) return <span className={className}>{text}</span>
  const parts: ReactNode[] = []
  let at = 0
  ranges.forEach(([s, e], i) => {
    if (s > at) parts.push(text.slice(at, s))
    parts.push(<mark key={i} className="rounded-sm bg-amber-200/70 px-0 text-inherit dark:bg-amber-500/30">{text.slice(s, e)}</mark>)
    at = e
  })
  if (at < text.length) parts.push(text.slice(at))
  return <span className={className}>{parts}</span>
}

export interface SearchComboboxProps<T> {
  items: readonly T[]
  /** Campos buscables (el primero es el nombre; los códigos con { code: true }). */
  getFields: (item: T) => SearchFieldInput[]
  getKey: (item: T) => string
  getLabel: (item: T) => string
  /** Texto chico a la derecha (unidad, precio, categoría…). */
  getMeta?: (item: T) => string | null | undefined
  onSelect: (item: T) => void
  label: string
  /** Ocultar la etiqueta (queda para lectores de pantalla). */
  hideLabel?: boolean
  placeholder?: string
  /** Máximo de sugerencias (por defecto 8). */
  limit?: number
  /** Desempate (por ejemplo, más vendidos). */
  tieBreak?: (a: T, b: T) => number
  /** Opción extra al final («Crear …»). */
  extraOption?: (query: string) => { label: ReactNode; onSelect: (query: string) => void } | null
  emptyText?: string
  autoFocus?: boolean
  /** Vaciar el campo al elegir (por defecto sí). */
  clearOnSelect?: boolean
  className?: string
  inputClassName?: string
  /** Con el campo vacío y enfocado, mostrar los primeros ítems (en el orden recibido). */
  showAllOnEmpty?: boolean
  /** Marca el campo como inválido (aria-invalid). */
  invalid?: boolean
}

export function SearchCombobox<T>({
  items, getFields, getKey, getLabel, getMeta, onSelect, label, hideLabel, placeholder,
  limit = 8, tieBreak, extraOption, emptyText = 'Sin resultados', autoFocus, clearOnSelect = true,
  className, inputClassName, showAllOnEmpty = false, invalid = false,
}: SearchComboboxProps<T>) {
  const id = useId()
  const listId = `${id}-list`
  const inputRef = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)

  // Se prepara una vez por lista; cada tecla solo compara.
  const prepared = useMemo(() => prepareSearch(items, getFields), [items, getFields])
  const hits = useMemo(
    () => (query.trim() ? runSearch(prepared, query, { limit, tieBreak }).map(h => h.item) : showAllOnEmpty ? items.slice(0, limit) : []),
    [prepared, query, limit, tieBreak, showAllOnEmpty, items],
  )
  const extra = query.trim() && extraOption ? extraOption(query.trim()) : null
  const count = hits.length + (extra ? 1 : 0)
  const showList = open && (query.trim().length > 0 || (showAllOnEmpty && hits.length > 0))

  function choose(index: number) {
    if (index < hits.length) onSelect(hits[index])
    else if (extra) extra.onSelect(query.trim())
    if (clearOnSelect) setQuery('')
    setActive(-1)
    setOpen(false)
    inputRef.current?.focus()
  }

  return (
    <div className={cn('relative flex flex-col gap-1.5', className)}>
      <label htmlFor={id} className={hideLabel ? 'sr-only' : 'text-sm font-bold'}>{label}</label>
      <div className="relative">
        <Search size={18} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
        <input
          ref={inputRef}
          id={id}
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={showList && active >= 0 ? `${listId}-${active}` : undefined}
          aria-invalid={invalid || undefined}
          autoComplete="off"
          enterKeyHint="search"
          autoFocus={autoFocus}
          value={query}
          placeholder={placeholder}
          onChange={(e) => { setQuery(e.target.value); setActive(e.target.value.trim() || showAllOnEmpty ? 0 : -1); setOpen(true) }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 120)}
          onKeyDown={(e) => {
            const r = comboboxKey({ open: showList, active, count, hasQuery: query.length > 0 }, e.key)
            if (r.handled) { e.preventDefault(); e.stopPropagation() }
            setOpen(r.state.open)
            setActive(r.state.active)
            if (r.effect === 'select') choose(r.state.active)
            if (r.effect === 'clear') setQuery('')
          }}
          className={cn('h-11 w-full rounded-xl border border-border bg-background pl-10 pr-10 text-base outline-none focus:border-primary', inputClassName)}
        />
        {query && (
          <button type="button" aria-label="Borrar búsqueda" onMouseDown={(e) => e.preventDefault()} onClick={() => { setQuery(''); setActive(-1); inputRef.current?.focus() }}
            className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground hover:bg-muted">
            <X size={16} aria-hidden />
          </button>
        )}
      </div>
      {showList && (
        <ul id={listId} role="listbox" aria-label={label} className="absolute top-full z-30 mt-1 max-h-72 w-full overflow-y-auto rounded-xl border-2 border-border bg-background p-1 shadow-lg">
          {hits.map((item, i) => (
            <li key={getKey(item)} id={`${listId}-${i}`} role="option" aria-selected={i === active}
              onMouseDown={(e) => { e.preventDefault(); choose(i) }} onMouseEnter={() => setActive(i)}
              className={cn('flex min-h-11 cursor-pointer items-center justify-between gap-2 rounded-lg px-3 text-sm', i === active && 'bg-muted')}>
              <Highlight text={getLabel(item)} query={query} className="font-semibold" />
              {getMeta?.(item) && <span className="shrink-0 text-xs text-muted-foreground">{getMeta(item)}</span>}
            </li>
          ))}
          {extra && (
            <li id={`${listId}-${hits.length}`} role="option" aria-selected={active === hits.length}
              onMouseDown={(e) => { e.preventDefault(); choose(hits.length) }} onMouseEnter={() => setActive(hits.length)}
              className={cn('flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-3 text-sm font-bold', active === hits.length && 'bg-muted')}>
              {extra.label}
            </li>
          )}
          {count === 0 && query.trim() && <li role="presentation" className="px-3 py-3 text-sm text-muted-foreground">{emptyText} para «{query.trim()}»</li>}
        </ul>
      )}
    </div>
  )
}
