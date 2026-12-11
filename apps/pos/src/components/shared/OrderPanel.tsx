import { useEffect, useRef, useState } from "react"
import type { ItemCourse, OrderItem } from "@takeasygo/types"
import { MessageSquare, SlidersHorizontal } from "lucide-react"
import { formatCurrency } from "../../utils/format"
import { CourseChip, CourseGroupHeader, CoursePicker, groupByCourse, hasCourses } from "./Courses"
import type { CartPromo } from "../../utils/menu-promos"

// ============================================================================
// Carrito de la ronda
// ============================================================================
// Fase B (2026-10): las líneas se identifican por POSICIÓN, no por producto:
// dos «Milanesa» con distinta nota u opciones son dos líneas distintas y
// cambiar la cantidad de una no toca la otra. Cada línea admite una nota
// («sin sal») que se imprime en la comanda; las notas frecuentes van en un
// toque. Fase C: también el CURSO (entrada / principal / postre), que ordena
// la comanda en cocina.
// ============================================================================

/** Largo máximo de la nota (igual que el server: lib/pos-online/orderMapper). */
export const MAX_ITEM_NOTE = 140
const COURSES: { id: ItemCourse; label: string }[] = [
  { id: "entrada", label: "Entrada" },
  { id: "principal", label: "Principal" },
  { id: "postre", label: "Postre" },
]
export const QUICK_NOTES = ["Sin sal", "Sin cebolla", "Sin TACC", "Bien cocido", "Jugoso", "Sin hielo", "Para compartir", "Sale después"]

interface OrderPanelProps {
  title: string
  items: OrderItem[]
  onUpdateQuantity?: (index: number, quantity: number) => void
  onRemoveItem?: (index: number) => void
  /** Presente ⇒ cada línea muestra «Nota» (nota + curso). */
  onEditNote?: (index: number, note: string, course: ItemCourse | undefined) => void
  /**
   * Obs. UX 30/10: presente ⇒ las líneas con opciones muestran «Opciones» y
   * se reabren en la hoja de personalización con lo elegido cargado.
   */
  onEditOptions?: (index: number) => void
  /** Qué líneas tienen opciones para editar (por defecto: las que tienen modificadores). */
  isConfigurable?: (index: number) => boolean
  total: number
  primaryAction?: { label: string; onClick: () => void; disabled?: boolean }
  footerContent?: React.ReactNode
  /** Piloto 06/11: tiempo de lo que se agrega (selector arriba del carrito). */
  activeCourse?: ItemCourse
  onActiveCourse?: (course: ItemCourse | undefined) => void
  /** Tiempos que van a esperar la marcha (encabezado «Espera la marcha»). */
  heldCourses?: ItemCourse[]
  /** 21/11/2026: promo «Descuento %» de cada línea (el total ya la descuenta). */
  promoOf?: (index: number) => CartPromo | null
}

function NoteEditor({ initial, initialCourse, onSave, onCancel }: {
  initial: string
  initialCourse: ItemCourse | undefined
  onSave: (note: string, course: ItemCourse | undefined) => void
  onCancel: () => void
}) {
  const [value, setValue] = useState(initial)
  const [course, setCourse] = useState<ItemCourse | undefined>(initialCourse)
  const inputRef = useRef<HTMLInputElement>(null)
  // 29/11/2026: en una hoja o panel angosto el editor puede abrir fuera de la
  // vista; se trae entero (campo, atajos y Guardar) antes de escribir.
  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true })
    inputRef.current?.closest(".note-editor")?.scrollIntoView({ block: "nearest" })
  }, [])

  const toggleQuick = (q: string) => {
    const parts = value.split(",").map((p) => p.trim()).filter(Boolean)
    const next = parts.includes(q) ? parts.filter((p) => p !== q) : [...parts, q]
    setValue(next.join(", ").slice(0, MAX_ITEM_NOTE))
  }

  return (
    <div className="note-editor">
      <input
        ref={inputRef}
        className="note-editor-input"
        value={value}
        maxLength={MAX_ITEM_NOTE}
        placeholder="Nota para cocina…"
        aria-label="Nota del plato"
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); onSave(value.trim(), course) }
          if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onCancel() }
        }}
      />
      <div className="note-editor-quick" role="radiogroup" aria-label="Curso">
        {COURSES.map((c) => (
          <button key={c.id} type="button" role="radio" aria-checked={course === c.id}
            className={`note-chip note-chip--course${course === c.id ? " active" : ""}`}
            onClick={() => setCourse(course === c.id ? undefined : c.id)}>
            {c.label}
          </button>
        ))}
      </div>
      <div className="note-editor-quick" role="group" aria-label="Notas frecuentes">
        {QUICK_NOTES.map((q) => {
          const on = value.split(",").map((p) => p.trim()).includes(q)
          return (
            <button key={q} type="button" className={`note-chip${on ? " active" : ""}`} aria-pressed={on} onClick={() => toggleQuick(q)}>
              {q}
            </button>
          )
        })}
      </div>
      <div className="note-editor-actions">
        <button type="button" className="btn btn-secondary" onClick={onCancel}>Cancelar</button>
        <button type="button" className="btn btn-primary" onClick={() => onSave(value.trim(), course)}>Guardar nota</button>
      </div>
    </div>
  )
}

export function OrderPanel({
  title,
  items,
  onUpdateQuantity,
  onRemoveItem,
  onEditNote,
  onEditOptions,
  isConfigurable,
  total,
  primaryAction,
  footerContent,
  activeCourse,
  onActiveCourse,
  heldCourses = [],
  promoOf,
}: OrderPanelProps) {
  const [editing, setEditing] = useState<number | null>(null)
  // Obs. UX 30/10 (táctil): al agregar, respuesta inmediata acá — sin modal.
  // La línea nueva o que sumó cantidad se marca un instante, queda a la vista
  // y el total late. Restar o quitar no se marca.
  const [flash, setFlash] = useState<{ idx: number; n: number } | null>(null)
  const [prevItems, setPrevItems] = useState(items)
  const listRef = useRef<HTMLDivElement>(null)
  // Se decide en el render (al cambiar items), no en un efecto.
  if (items !== prevItems) {
    const idx = items.length > prevItems.length
      ? items.length - 1
      : items.findIndex((it, i) => i < prevItems.length && it.quantity > prevItems[i].quantity)
    setPrevItems(items)
    if (idx >= 0) setFlash({ idx, n: (flash?.n ?? 0) + 1 })
  }
  useEffect(() => {
    if (!flash) return
    listRef.current?.querySelector<HTMLElement>(`.order-item-card[data-idx="${flash.idx}"]`)?.scrollIntoView({ block: "nearest" })
    const id = window.setTimeout(() => setFlash(null), 900)
    return () => window.clearTimeout(id)
  }, [flash])

  return (
    <div className="order-panel" style={{ height: "100%" }}>
      <div className="order-panel-header">
        <span className="order-panel-title">{title}</span>
        <span className="status-badge pending">{items.reduce((n, i) => n + i.quantity, 0)} u.</span>
      </div>

      {onActiveCourse && <CoursePicker value={activeCourse} onChange={onActiveCourse} />}

      <div className="order-panel-items" ref={listRef}>
        {items.length === 0 ? (
          <div className="empty-state" style={{ padding: "32px 16px" }}>
            <span className="empty-state-icon">🛒</span>
            <span className="empty-state-text">Sin productos</span>
          </div>
        ) : (
          <div className="order-items">
            {/* Piloto 06/11: con tiempos, agrupado en orden de salida. */}
            {(hasCourses(items) ? groupByCourse(items) : [{ course: null, entries: items.map((item, idx) => ({ item, idx })) }]).map((group) => (
              <div key={group.course ?? "none"} className="order-course-group">
                {hasCourses(items) && <CourseGroupHeader course={group.course} held={group.course ? heldCourses.includes(group.course) : false} />}
                {group.entries.map(({ item, idx }) => (
              <div key={`${item.productId}-${idx}`} data-idx={idx} className={`order-item-card${item.comboComponent ? " is-combo-unit" : ""}${flash?.idx === idx ? " is-added" : ""}${editing === idx ? " is-editing" : ""}`}>
                <div className="order-item-main">
                  <div className="order-item-top">
                    <span className="order-item-name">
                      <CourseChip
                        course={item.course}
                        onChange={onEditNote && (!item.comboInstanceId || item.comboComponent) ? (next) => onEditNote(idx, item.notes ?? "", next) : undefined}
                      />
                      {item.name}
                      {(item.reward || item.itemType === "reward") && (
                        <span className="ml-1.5 rounded bg-orange-100 px-1.5 py-0.5 text-[10px] font-bold text-orange-700" title="Canje del Club: va a $0 y descuenta puntos del socio">CANJE</span>
                      )}
                    </span>
                    <span className="order-item-total">
                      {item.comboComponent ? "Incluido" : (item.reward || item.itemType === "reward") ? "Canje" : formatCurrency(item.total)}
                    </span>
                  </div>
                  {item.modifiers && item.modifiers.length > 0 && (
                    <div className="order-item-modifiers">
                      {item.modifiers.map((m, i) => (
                        <span key={i} className="order-item-modifier">
                          {m.name}{m.price > 0 ? ` (+${formatCurrency(m.price)})` : ""}
                        </span>
                      ))}
                    </div>
                  )}
                  {promoOf?.(idx) && (
                    <div className="order-item-notes text-success">
                      🏷️ {promoOf(idx)!.label} −{formatCurrency(promoOf(idx)!.cents)}
                    </div>
                  )}
                  {item.notes && editing !== idx && (
                    <div className="order-item-notes">{item.notes}</div>
                  )}
                  {onEditNote && editing === idx && (
                    <NoteEditor
                      initial={item.notes ?? ""}
                      initialCourse={item.course}
                      onSave={(note, course) => { onEditNote(idx, note, course); setEditing(null) }}
                      onCancel={() => setEditing(null)}
                    />
                  )}
                </div>
                <div className="order-item-actions">
                  {onEditOptions && !item.comboInstanceId && editing !== idx && (isConfigurable ? isConfigurable(idx) : Boolean(item.modifiers?.length)) && (
                    <button
                      type="button"
                      className="order-item-options-btn"
                      onClick={() => onEditOptions(idx)}
                      aria-label={`Cambiar las opciones de ${item.name}`}
                    >
                      <SlidersHorizontal size={14} aria-hidden /> Opciones
                    </button>
                  )}
                  {onEditNote && editing !== idx && (!item.comboInstanceId || item.comboComponent) && (
                    <button
                      type="button"
                      className={`order-item-note-btn${item.notes || item.course ? " has-note" : ""}`}
                      onClick={() => setEditing(idx)}
                      aria-label={item.notes || item.course ? `Editar nota y curso de ${item.name}` : `Agregar nota o curso a ${item.name}`}
                      title="Nota y curso para cocina"
                    >
                      <MessageSquare size={16} aria-hidden />
                    </button>
                  )}
                  {onUpdateQuantity && !item.comboInstanceId && !item.reward && item.itemType !== "reward" && (
                    <div className="order-item-qty">
                      <button type="button" onClick={() => onUpdateQuantity(idx, item.quantity - 1)} aria-label={`Uno menos de ${item.name}`}>
                        −
                      </button>
                      <span style={{ minWidth: 20, textAlign: "center" }}>
                        {item.quantity}
                      </span>
                      <button type="button" onClick={() => onUpdateQuantity(idx, item.quantity + 1)} aria-label={`Uno más de ${item.name}`}>
                        +
                      </button>
                    </div>
                  )}
                  {(!onUpdateQuantity || item.comboInstanceId || item.reward || item.itemType === "reward") && <span className="order-item-qty">{item.quantity}×</span>}
                  {onRemoveItem && (
                    <button
                      type="button"
                      className="order-item-remove"
                      onClick={() => onRemoveItem(idx)}
                      aria-label={`Quitar ${item.name}`}
                      title="Quitar"
                    >
                      ✕
                    </button>
                  )}
                </div>
              </div>
                ))}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="order-panel-footer">
        {footerContent}
        <div className="order-total-row order-total-grand">
          <span className="order-total-label">Total</span>
          <span key={flash?.n ?? 0} className={`order-total-value${flash ? " is-bump" : ""}`}>{formatCurrency(total)}</span>
        </div>
        {primaryAction && (
          <button
            className="btn btn-primary"
            style={{ width: "100%" }}
            onClick={primaryAction.onClick}
            disabled={primaryAction.disabled ?? items.length === 0}
          >
            {primaryAction.label}
          </button>
        )}
      </div>
    </div>
  )
}
