import { useState, useEffect, useRef } from "react"
import { comboboxKey } from "@takeasygo/business/browser"
import { Highlight } from "./Highlight"
import type { CustomerProfile } from "@takeasygo/types"
import { useCustomers } from "../../hooks/useCustomers"

interface CustomerSearchProps {
  onSelect: (customer: CustomerProfile) => void
  onClose: () => void
}

export function CustomerSearch({ onSelect, onClose }: CustomerSearchProps) {
  const [query, setQuery] = useState("")
  const [active, setActive] = useState(-1)
  const { results, loading, search } = useCustomers()
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  // Esc cierra el buscador (es un diálogo: el Esc de la pantalla de abajo no actúa).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); onClose() } }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose])

  useEffect(() => {
    const timer = setTimeout(() => {
      if (query.length >= 2) search(query)
    }, 300)
    return () => clearTimeout(timer)
  }, [query, search])

  return (
    <div className="search-overlay" onClick={onClose}>
      <div className="search-modal" role="dialog" aria-modal="true" aria-labelledby="customer-search-title" onClick={(e) => e.stopPropagation()}>
        <div className="search-modal-header">
          <span className="search-modal-title" id="customer-search-title">Buscar cliente</span>
          <button className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Cerrar">
            ✕
          </button>
        </div>

        <div className="search-input-wrap">
          <input
            ref={inputRef}
            type="text"
            className="search-input"
            placeholder="Nombre, teléfono o email..."
            value={query}
            onChange={(e) => { setQuery(e.target.value); setActive(-1) }}
            role="combobox"
            aria-expanded={results.length > 0}
            aria-controls="customer-search-results"
            aria-autocomplete="list"
            aria-activedescendant={active >= 0 ? `customer-search-${active}` : undefined}
            // 06/12/2026: teclado común (↑↓ eligen, Enter toma, Esc borra y,
            // sin texto, deja que el diálogo se cierre).
            onKeyDown={(e) => {
              const r = comboboxKey({ open: results.length > 0, active, count: results.length, hasQuery: query.length > 0 }, e.key)
              if (r.effect === "close" || r.effect === "clear") {
                e.preventDefault(); e.stopPropagation()
                setQuery(""); setActive(-1)
                return
              }
              if (r.handled) { e.preventDefault(); e.stopPropagation() }
              setActive(r.state.active)
              if (r.effect === "select" && results[r.state.active]) onSelect(results[r.state.active])
            }}
          />
        </div>

        <div className="search-results" id="customer-search-results" role="listbox" aria-label="Clientes">
          {loading && (
            <div className="loading-state">
              <span className="spinner" />
              Buscando...
            </div>
          )}

          {!loading && query.length >= 2 && results.length === 0 && (
            <div className="search-empty">
              No se encontraron clientes para «{query}»
            </div>
          )}

          {results.map((customer, i) => (
            <div
              key={customer.id}
              id={`customer-search-${i}`}
              role="option"
              aria-selected={i === active}
              className="search-result-item"
              style={i === active ? { outline: "2px solid var(--accent, #6d28d9)", outlineOffset: -2 } : undefined}
              onMouseEnter={() => setActive(i)}
              onClick={() => onSelect(customer)}
            >
              <div>
                <div className="search-result-name"><Highlight text={customer.name} query={query} /></div>
                <div className="search-result-detail">
                  {customer.phone ?? customer.email ?? `#${customer.id.slice(0, 8)}`}
                </div>
              </div>
              {customer.totalOrders > 0 && (
                <div className="search-result-detail">
                  {customer.totalOrders} pedidos
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
