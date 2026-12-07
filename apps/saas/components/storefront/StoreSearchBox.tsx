'use client'

// ============================================================================
// Buscador con sugerencias de la carta pública y de la Tienda (06/12/2026)
// ============================================================================
// Mientras se escribe, aparece un desplegable con las mejores sugerencias
// (foto, nombre resaltado, categoría y precio), con el criterio compartido de
// TakeasyGO (sin tildes, por palabras, errores de tipeo). Tocar o elegir con
// Enter abre el producto; «Ver todos los resultados» cierra el desplegable y
// deja la lista filtrada debajo. Teclado común (comboboxKey): ↑↓ mueven,
// Enter elige, Esc cierra / borra. Todo local: sin pedidos al servidor.
// ============================================================================

import Image from 'next/image'
import { useId, useRef, useState } from 'react'
import { Search, X } from 'lucide-react'
import { comboboxKey, toPesos } from '@takeasygo/business/browser'
import { cloudinaryUrl } from '@/lib/utils'
import { Highlight } from '@/components/search/SearchCombobox'
import type { ShopSearchHit } from '@/lib/storefront/search'

/** Cuántas sugerencias se muestran en el desplegable. */
export const STORE_SUGGESTIONS = 6

interface Props {
  value: string
  onChange: (value: string) => void
  placeholder: string
  /** Resultados ya ordenados (los primeros van al desplegable). */
  hits: ShopSearchHit[]
  getName: (item: Record<string, any>) => string
  getPrice: (item: Record<string, any>) => number
  onPick: (hit: ShopSearchHit) => void
  /** «Ver todos los resultados»: cierra el desplegable (la lista ya está filtrada). */
  onShowAll?: () => void
  primary: string
  bg: string
  text: string
  /** Texto del aviso sin resultados. */
  emptyText?: string
}

export function StoreSearchBox({ value, onChange, placeholder, hits, getName, getPrice, onPick, onShowAll, primary, bg, text, emptyText }: Props) {
  const id = useId()
  const listId = `${id}-sugerencias`
  const inputRef = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)

  const query = value.trim()
  const suggestions = hits.slice(0, STORE_SUGGESTIONS)
  const hasMore = hits.length > 0
  const count = suggestions.length + (hasMore ? 1 : 0) // + «Ver todos»
  const showList = open && query.length > 0

  function close() {
    setOpen(false)
    setActive(-1)
  }
  function choose(index: number) {
    if (index < suggestions.length) {
      onPick(suggestions[index])
      close()
      inputRef.current?.blur()
      return
    }
    showAll()
  }
  function showAll() {
    close()
    inputRef.current?.blur()
    onShowAll?.()
  }

  return (
    <div className="relative">
      <Search size={16} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" style={{ color: text, opacity: 0.5 }} />
      <input
        ref={inputRef}
        type="search"
        inputMode="search"
        enterKeyHint="search"
        autoComplete="off"
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={showList && active >= 0 ? `${listId}-${active}` : undefined}
        aria-label={placeholder}
        value={value}
        placeholder={placeholder}
        onChange={e => { onChange(e.target.value); setOpen(true); setActive(e.target.value.trim() ? 0 : -1) }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(close, 150)}
        onKeyDown={e => {
          // Enter sin sugerencia marcada (o «Buscar» del teclado del celular): ver todos.
          if (e.key === 'Enter' && (!showList || active < 0)) {
            e.preventDefault()
            showAll()
            return
          }
          const r = comboboxKey({ open: showList, active, count, hasQuery: value.length > 0 }, e.key)
          if (r.handled) { e.preventDefault(); e.stopPropagation() }
          setOpen(r.state.open)
          setActive(r.state.active)
          if (r.effect === 'select') choose(r.state.active)
          if (r.effect === 'clear') onChange('')
        }}
        className="w-full h-11 rounded-xl border pl-9 pr-10 text-base outline-none focus:ring-2"
        style={{ borderColor: primary + '30', backgroundColor: bg, color: text }}
      />
      {value && (
        <button
          type="button"
          onMouseDown={e => e.preventDefault()}
          onClick={() => { onChange(''); setActive(-1); inputRef.current?.focus() }}
          aria-label="Borrar búsqueda"
          className="absolute right-1 top-1/2 -translate-y-1/2 flex h-9 w-9 items-center justify-center rounded-full"
          style={{ color: text }}>
          <X size={16} />
        </button>
      )}

      {showList && (
        <ul
          id={listId}
          role="listbox"
          aria-label="Sugerencias"
          className="absolute left-0 right-0 top-full z-50 mt-1 max-h-[60vh] overflow-y-auto rounded-xl border p-1 shadow-xl"
          style={{ backgroundColor: bg, borderColor: primary + '25', color: text }}
        >
          {suggestions.map((hit, i) => {
            const item = hit.item
            const name = getName(item)
            return (
              <li
                key={String(item._id)}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                onMouseDown={e => { e.preventDefault(); choose(i) }}
                onMouseEnter={() => setActive(i)}
                className="flex min-h-12 cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5"
                style={i === active ? { backgroundColor: primary + '14' } : undefined}
              >
                {item.imageUrl ? (
                  <Image src={cloudinaryUrl(item.imageUrl, { w: 96 })} alt="" width={40} height={40} className="h-10 w-10 flex-shrink-0 rounded-lg object-cover" />
                ) : (
                  <span className="h-10 w-10 flex-shrink-0 rounded-lg" style={{ backgroundColor: primary + '12' }} aria-hidden />
                )}
                <span className="min-w-0 flex-1">
                  <Highlight text={name} query={query} className="block truncate text-sm font-semibold" />
                  {hit.category?.name && <span className="block truncate text-xs opacity-60">{hit.category.name}</span>}
                </span>
                <span className="flex-shrink-0 text-sm font-bold" style={{ color: primary }}>
                  ${toPesos(getPrice(item)).toLocaleString('es-AR')}
                </span>
              </li>
            )
          })}
          {hasMore ? (
            <li
              id={`${listId}-${suggestions.length}`}
              role="option"
              aria-selected={active === suggestions.length}
              onMouseDown={e => { e.preventDefault(); showAll() }}
              onMouseEnter={() => setActive(suggestions.length)}
              className="flex min-h-11 cursor-pointer items-center justify-center rounded-lg px-2 text-sm font-semibold"
              style={{ color: primary, ...(active === suggestions.length ? { backgroundColor: primary + '14' } : {}) }}
            >
              Ver todos los resultados ({hits.length})
            </li>
          ) : (
            <li role="presentation" className="px-3 py-3 text-sm opacity-70">
              {emptyText ?? `No encontramos «${query}».`}
            </li>
          )}
        </ul>
      )}
    </div>
  )
}
