import { useEffect, useState } from "react"
import { Tags, ShieldAlert } from "lucide-react"
import { EXTERNAL_APPS, PRICE_ADJUST_REASONS, type PriceAdjustReason, type PriceAdjustRequest } from "../../services/order"
import { formatCurrency, parsePesosInput } from "../../utils/format"

// ============================================================================
// Cobrar otro precio (29/11/2026) — pedido de app externa
// ============================================================================
// El cliente retira un pedido que compró en PedidosYa, Rappi u otra app, a un
// precio más alto que la carta. El cajero carga lo que el cliente pagó:
//   · por plato  → precio nuevo POR UNIDAD (mode unit);
//   · por cuenta → IMPORTE FINAL de toda la venta (mode final).
// Solo sube: para cobrar menos está «Descuento». La carta no cambia. El
// server pide el PIN del encargado si opera un cajero y deja todo auditado.
// ============================================================================

const NOTE_MAX = 140

interface PriceAdjustDialogProps {
  /** «Mesa 4 — toda la cuenta» o «2× Milanesa». */
  target: string
  mode: "unit" | "final"
  /** final: total actual de la cuenta (sin ajustes). unit: precio de carta por unidad. */
  current: number
  /** Solo en mode unit: unidades del plato (para mostrar el total de la línea). */
  quantity?: number
  /** Ya hay un precio cambiado ⇒ ofrece volver a la carta. */
  hasAdjust?: boolean
  /** Quien opera necesita el PIN de un encargado (cajero). */
  needsPin?: boolean
  busy?: boolean
  onConfirm: (req: PriceAdjustRequest) => void
  onRemove?: () => void
  onCancel: () => void
}

export function PriceAdjustDialog({ target, mode, current, quantity = 1, hasAdjust, needsPin, busy, onConfirm, onRemove, onCancel }: PriceAdjustDialogProps) {
  const [valueText, setValueText] = useState("")
  const [reason, setReason] = useState<PriceAdjustReason>("external_app")
  const [channel, setChannel] = useState<string>(EXTERNAL_APPS[0])
  const [otherApp, setOtherApp] = useState("")
  const [note, setNote] = useState("")

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) { e.preventDefault(); onCancel() }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [busy, onCancel])

  const value = valueText.trim() ? parsePesosInput(valueText) : null
  const error =
    valueText.trim() === "" ? null
      : value === null ? "Importe inválido"
        : value <= current ? `Tiene que ser mayor que ${formatCurrency(current)}. Para cobrar menos usá «Descuento».`
          : null
  const extra = value !== null && !error ? (mode === "unit" ? (value - current) * quantity : value - current) : 0
  const appName = channel === "Otra app" ? otherApp.trim() : channel
  const noteRequired = reason === "other"
  const valid =
    value !== null && !error && extra > 0 &&
    (reason !== "external_app" || appName.length > 0) &&
    (!noteRequired || note.trim().length > 0)

  const confirm = () => {
    if (!valid || value === null) return
    onConfirm({
      mode,
      valueCents: value,
      reason,
      ...(reason === "external_app" ? { channel: appName.slice(0, 40) } : {}),
      ...(note.trim() ? { note: note.trim() } : {}),
    })
  }

  const before = mode === "unit" ? current * quantity : current
  return (
    <div className="customer-modal-overlay approval-overlay" role="dialog" aria-modal="true" aria-labelledby="price-adjust-title">
      <div className="customer-modal approval-modal void-modal adjust-modal">
        <div className="approval-body">
          <div className="adjust-modal-head">
            <Tags size={26} className="approval-icon" aria-hidden />
            <div id="price-adjust-title" className="approval-title">Cobrar otro precio — {target}</div>
          </div>

          {/* 30/11/2026: dos columnas en pantallas anchas (ver DiscountDialog). */}
          <div className="adjust-modal-cols">
          <div className="adjust-modal-main">

          <input
            className="search-input discount-amount"
            inputMode="decimal"
            placeholder={mode === "unit" ? "Precio por unidad ($)" : "Importe final a cobrar ($)"}
            aria-label={mode === "unit" ? "Precio nuevo por unidad en pesos" : "Importe final a cobrar en pesos"}
            aria-invalid={Boolean(error)}
            value={valueText}
            onChange={(e) => setValueText(e.target.value)}
            autoFocus
          />
          <p className="discount-hint">
            {mode === "unit"
              ? `Precio de carta: ${formatCurrency(current)} por unidad${quantity > 1 ? ` (${quantity} unidades)` : ""}.`
              : `Total de la cuenta: ${formatCurrency(current)}. La diferencia se reparte entre los platos.`}
          </p>
          {error && <p className="discount-hint text-error" role="alert">{error}</p>}

          <div className="void-reasons discount-reasons" role="radiogroup" aria-label="Motivo">
            {(Object.keys(PRICE_ADJUST_REASONS) as PriceAdjustReason[]).map((r) => (
              <button key={r} type="button" role="radio" aria-checked={reason === r} className={`void-reason${reason === r ? " active" : ""}`} onClick={() => setReason(r)}>
                {PRICE_ADJUST_REASONS[r]}
              </button>
            ))}
          </div>

          {reason === "external_app" && (
            <>
              <div className="discount-kind" role="radiogroup" aria-label="App del pedido">
                {EXTERNAL_APPS.map((app) => (
                  <button key={app} type="button" role="radio" aria-checked={channel === app} className={`note-chip${channel === app ? " active" : ""}`} onClick={() => setChannel(app)}>
                    {app}
                  </button>
                ))}
              </div>
              {channel === "Otra app" && (
                <input className="search-input" maxLength={40} placeholder="Nombre de la app" aria-label="Nombre de la app" value={otherApp} onChange={(e) => setOtherApp(e.target.value)} />
              )}
            </>
          )}
          <input
            className="search-input"
            maxLength={NOTE_MAX}
            placeholder={noteRequired ? "Observación (obligatoria)" : "Observación, ej. número de pedido de la app (opcional)"}
            aria-label="Observación"
            aria-required={noteRequired}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />

          </div>

          <div className="adjust-modal-side">
          <div className="discount-preview" aria-live="polite">
            <span>{formatCurrency(before)}</span>
            <span>+ {formatCurrency(extra)}</span>
            <strong>= {formatCurrency(before + extra)}</strong>
          </div>
          <p className="discount-hint">La carta no cambia. La factura sale por el importe cobrado.</p>
          {needsPin && (
            <p className="discount-policy discount-policy--approval" role="status">
              <ShieldAlert size={16} aria-hidden /> Necesita el PIN de un encargado.
            </p>
          )}

          <div className="void-actions">
            {hasAdjust && onRemove && (
              <button type="button" className="btn btn-ghost" onClick={onRemove} disabled={busy} style={{ marginRight: "auto" }}>
                Volver al precio de carta
              </button>
            )}
            <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={busy}>Cancelar</button>
            <button type="button" className="btn btn-primary" disabled={!valid || busy} onClick={confirm}>
              {busy ? "Aplicando…" : `Cobrar ${formatCurrency(before + extra)}`}
            </button>
          </div>
          </div>
          </div>
        </div>
      </div>
    </div>
  )
}
