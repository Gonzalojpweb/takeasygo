import { useEffect, useMemo, useState } from "react"
import { Undo2, Minus, Plus, ShieldAlert } from "lucide-react"
import { VOID_REASONS, VOID_REASON_LABELS, type VoidReason } from "@takeasygo/business/browser"
import type { RefundRequest } from "../../services/order"
import { formatPaymentMethod } from "../../services/payment"
import type { SaleViewRow } from "../../services/reports"
import { formatCurrency } from "../../utils/format"

// ============================================================================
// Devolver platos de una venta cobrada (29/11/2026)
// ============================================================================
// Alternativa a «Anular venta» cuando el error es de uno o algunos platos: se
// elige qué y cuánto devolver, el motivo y (si la venta se cobró con varios
// medios) con cuál se devuelve. El server calcula el importe exacto, registra
// la devolución en la caja, devuelve insumos y emite la nota de crédito
// parcial si la venta estaba facturada. Un combo se devuelve entero.
// ============================================================================

const NOTE_MAX = 200

interface RefundDialogProps {
  sale: SaleViewRow
  /** El cajero no ve montos: el importe lo calcula el server. */
  showMoney: boolean
  needsPin: boolean
  busy?: boolean
  onConfirm: (req: RefundRequest) => void
  onCancel: () => void
}

interface Selectable {
  lineId: string
  name: string
  quantity: number
  total: number | null
  combo: boolean
}

export function RefundDialog({ sale, showMoney, needsPin, busy, onConfirm, onCancel }: RefundDialogProps) {
  const [qty, setQty] = useState<Record<string, number>>({})
  const [reason, setReason] = useState<VoidReason | null>(null)
  const [note, setNote] = useState("")
  const [method, setMethod] = useState<string | null>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) { e.preventDefault(); onCancel() }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [busy, onCancel])

  // Platos que se pueden devolver: con id de línea, sin componentes de combo.
  const lines = useMemo<Selectable[]>(
    () =>
      sale.items
        .filter((i) => i.lineId && !i.comboComponent)
        .map((i) => ({ lineId: i.lineId as string, name: i.name, quantity: i.quantity, total: i.total, combo: Boolean(i.comboInstanceId) })),
    [sale.items]
  )

  // Medios con cobro neto (lo cobrado menos lo ya devuelto en cada medio).
  const methods = useMemo(() => {
    const refunded = new Map<string, number>()
    for (const r of sale.refunds ?? []) for (const p of r.parts) refunded.set(p.method, (refunded.get(p.method) ?? 0) + (p.amount ?? 0))
    const out = new Map<string, number>()
    for (const p of sale.payments) out.set(p.method, (out.get(p.method) ?? 0) + (p.amount ?? 0))
    return [...out.entries()].map(([m, amount]) => ({ method: m, net: amount - (refunded.get(m) ?? 0) })).filter((m) => !showMoney || m.net > 0)
  }, [sale.payments, sale.refunds, showMoney])
  const needsMethod = methods.length > 1
  const chosenMethod = needsMethod ? method : methods[0]?.method ?? null

  const selected = lines.filter((l) => (qty[l.lineId] ?? 0) > 0)
  const estimate = showMoney
    ? selected.reduce((s, l) => s + Math.round(((l.total ?? 0) * (qty[l.lineId] ?? 0)) / Math.max(1, l.quantity)), 0)
    : null
  const everything = lines.length > 0 && lines.every((l) => (qty[l.lineId] ?? 0) >= l.quantity)
  const noteRequired = reason === "other"
  const valid = selected.length > 0 && !everything && reason !== null && (!noteRequired || note.trim().length > 0) && (!needsMethod || method !== null)

  const step = (l: Selectable, delta: number) => {
    setQty((prev) => {
      const cur = prev[l.lineId] ?? 0
      const next = l.combo ? (delta > 0 ? l.quantity : 0) : Math.max(0, Math.min(l.quantity, cur + delta))
      return { ...prev, [l.lineId]: next }
    })
  }

  const confirm = () => {
    if (!valid || !reason) return
    onConfirm({
      lines: selected.map((l) => ({ lineId: l.lineId, quantity: qty[l.lineId] })),
      reason,
      ...(note.trim() ? { note: note.trim() } : {}),
      ...(chosenMethod && needsMethod ? { method: chosenMethod } : {}),
    })
  }

  return (
    <div className="customer-modal-overlay approval-overlay" role="dialog" aria-modal="true" aria-labelledby="refund-title">
      <div className="customer-modal approval-modal void-modal">
        <div className="approval-body">
          <Undo2 size={28} className="approval-icon" aria-hidden />
          <div id="refund-title" className="approval-title">Devolver platos</div>

          {lines.length === 0 ? (
            <p className="discount-hint">Esta venta no tiene platos que se puedan devolver por separado. Usá «Anular venta».</p>
          ) : (
            <ul className="sale-lines" aria-label="Platos de la venta">
              {lines.map((l) => {
                const n = qty[l.lineId] ?? 0
                return (
                  <li key={l.lineId}>
                    <span className="sale-qty">{l.quantity}×</span>
                    <div className="sale-line-main">
                      <span className="sale-line-name">{l.name}</span>
                      {l.combo && <span className="sale-line-sub">Combo: se devuelve entero</span>}
                      {showMoney && l.total !== null && <span className="sale-line-sub">{formatCurrency(l.total)}</span>}
                    </div>
                    <span className="refund-stepper" role="group" aria-label={`Unidades a devolver de ${l.name}`}>
                      <button type="button" className="guests-btn" onClick={() => step(l, -1)} disabled={busy || n === 0} aria-label="Una menos"><Minus size={16} aria-hidden /></button>
                      <strong aria-live="polite">{n}</strong>
                      <button type="button" className="guests-btn" onClick={() => step(l, 1)} disabled={busy || n >= l.quantity} aria-label="Una más"><Plus size={16} aria-hidden /></button>
                    </span>
                  </li>
                )
              })}
            </ul>
          )}
          {everything && <p className="discount-hint text-error" role="alert">Para devolver todo usá «Anular venta»: anula la venta entera con su nota de crédito.</p>}

          <div className="void-reasons discount-reasons" role="radiogroup" aria-label="Motivo de la devolución">
            {VOID_REASONS.map((r) => (
              <button key={r} type="button" role="radio" aria-checked={reason === r} className={`void-reason${reason === r ? " active" : ""}`} onClick={() => setReason(r)}>
                {VOID_REASON_LABELS[r]}
              </button>
            ))}
          </div>
          <input
            className="search-input"
            maxLength={NOTE_MAX}
            placeholder={noteRequired ? "¿Qué pasó? (obligatorio)" : "Observación (opcional)"}
            aria-label="Observación de la devolución"
            aria-required={noteRequired}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />

          {needsMethod && (
            <>
              <span className="cash-label">¿Con qué medio se devuelve?</span>
              <div className="discount-kind" role="radiogroup" aria-label="Medio de la devolución">
                {methods.map((m) => (
                  <button key={m.method} type="button" role="radio" aria-checked={method === m.method} className={`note-chip${method === m.method ? " active" : ""}`} onClick={() => setMethod(m.method)}>
                    {formatPaymentMethod(m.method as never).name}{showMoney ? ` (${formatCurrency(m.net)})` : ""}
                  </button>
                ))}
              </div>
            </>
          )}

          <div className="discount-preview" aria-live="polite">
            <span>A devolver</span>
            <strong>{estimate !== null ? formatCurrency(estimate) : `${selected.reduce((s, l) => s + (qty[l.lineId] ?? 0), 0)} u.`}</strong>
          </div>
          <p className="discount-hint">
            Queda como devolución en el cierre de caja{chosenMethod && chosenMethod !== "cash" ? " (la devolución en el posnet o MercadoPago se hace en el terminal)" : ""}.
            {sale.fiscal.state === "invoiced" ? " Se emite la nota de crédito por lo devuelto." : ""}
          </p>
          {needsPin && (
            <p className="discount-policy discount-policy--approval" role="status">
              <ShieldAlert size={16} aria-hidden /> Necesita el PIN de un encargado.
            </p>
          )}

          <div className="void-actions">
            <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={busy}>Cancelar</button>
            <button type="button" className="btn btn-danger" disabled={!valid || busy} onClick={confirm}>
              {busy ? "Devolviendo…" : estimate !== null && estimate > 0 ? `Devolver ${formatCurrency(estimate)}` : "Devolver"}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
