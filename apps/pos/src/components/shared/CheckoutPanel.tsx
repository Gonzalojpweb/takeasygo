import { useState } from "react"
import type { PaymentMethod } from "@takeasygo/types"
import {
  cashChange,
  isCheckoutComplete,
  remainingToPay,
  splitEvenly,
  suggestedTipCents,
  isTipValid,
  TIP_METHODS,
  TIP_PERCENTS,
  type CheckoutPart,
} from "@takeasygo/business/browser"
import { PaymentMethodGrid } from "./PaymentMethodGrid"
import { BackButton } from "./BackButton"
import { formatCurrency, parsePesosInput, centsToPesosInput } from "../../utils/format"
import { formatPaymentMethod, isExternalPaymentMethod } from "../../services/payment"
import { invoiceUnavailableNotice, isInvoiceChoiceValid, type FiscalConfig, type InvoiceChoice } from "../../services/fiscal"
import { InvoicePicker } from "./InvoicePicker"
import { SplitByItems, type SplitLine } from "./SplitByItems"

// ============================================================================
// CheckoutPanel — cobro con uno o varios métodos y montos libres
// ============================================================================
// Reemplaza el cobro anterior (Auditoría POS Online V1 §5):
//   · split en partes IGUALES con Math.ceil → cobraba de más
//   · los comensales que no elegían método quedaban forzados a "cash"
//   · MP/POSNET/transferencia no se registraban en ningún lado
// Acá cada parte tiene método + monto libre + comprobante opcional, y el
// botón se habilita solo cuando la suma es EXACTAMENTE el total (regla de
// @takeasygo/business/checkout; el server la vuelve a validar).
//
// Los ids de las partes se generan al agregarlas y no cambian: son la
// Idempotency-Key de cada parte si el cobro se reintenta.
// ============================================================================

interface CheckoutPanelProps {
  /** Total a cobrar, en centavos. */
  total: number
  busy?: boolean
  /**
   * `meta.cashReceivedCents`: lo que entregó el cliente en efectivo (para el
   * vuelto). `meta.tip`: propina aparte del total (no se factura).
   */
  onConfirm: (parts: CheckoutPart[], meta?: CheckoutMeta) => void
  /** Mostrador: "Enviar a cocina" (la orden nace confirmada e imprime comanda). */
  sendToKitchen?: { value: boolean; onChange: (value: boolean) => void }
  /** Celular del cliente para el club (opcional): suma puntos y cuenta como visita. */
  clubPhone?: { value: string; onChange: (value: string) => void }
  /** Factura electrónica (Fase 5): solo si el comercio factura desde el POS. */
  invoice?: { config: FiscalConfig; value: InvoiceChoice; onChange: (value: InvoiceChoice) => void }
  /** Fase D: platos de la cuenta (netos) ⇒ habilita «Dividir por platos». */
  splitLines?: SplitLine[]
  /** Fase D: comensales de la mesa ⇒ «Por comensal» en un toque. */
  guests?: number
  /**
   * Fase E (Mostrador): descuento a toda la venta. `appliedCents` > 0 ⇒ se
   * muestra la fila; `onEdit` abre el diálogo de descuento.
   */
  discount?: { appliedCents: number; label?: string; onEdit: () => void }
  /**
   * 29/11/2026 (Mostrador): cobrar otro precio (pedido de app externa).
   * `appliedCents` > 0 ⇒ se muestra lo que suma; `onEdit` abre el diálogo.
   */
  priceAdjust?: { appliedCents: number; label?: string; onEdit: () => void }
  /**
   * 03/12/2026 (Mostrador): beneficio de la red de comercios. `appliedCents`
   * > 0 ⇒ ya aplicado (se muestra el ahorro); si no, `onApply` escanea el QR.
   */
  networkBenefit?: { appliedCents: number; label?: string; onApply: () => void }
  /** 29/11/2026: volver (el Context Panel no se muestra en el cobro). */
  onBack?: { label: string; onClick: () => void }
  /** «Dividir cuenta» desde la mesa: abre directo en «Por platos». */
  startSplit?: boolean
  /** Propina (piloto 06/11). Default: visible. */
  tips?: boolean
}

export interface CheckoutTip {
  amount: number
  method: PaymentMethod
}

export interface CheckoutMeta {
  cashReceivedCents: number | null
  tip?: CheckoutTip | null
}

/** Efectivo que el cliente tiene que entregar: partes en efectivo + propina en efectivo. */
export function cashToCollect(parts: readonly CheckoutPart[], tip: CheckoutTip | null): number {
  const cash = parts.filter((p) => p.method === "cash").reduce((s, p) => s + p.amount, 0)
  return cash + (tip && tip.method === "cash" ? tip.amount : 0)
}

/** Billetes de pesos argentinos en circulación (centavos), para el vuelto. */
const BILLS_CENTS = [100_000, 200_000, 1_000_000, 2_000_000]

/**
 * Montos rápidos para «efectivo recibido» (Fase E): el justo y los redondeos
 * hacia arriba a billetes comunes. Máximo 5, ordenados, sin repetidos.
 */
export function quickCashOptions(dueCents: number): number[] {
  if (dueCents <= 0) return []
  const options = new Set<number>([dueCents])
  for (const bill of BILLS_CENTS) options.add(Math.ceil(dueCents / bill) * bill)
  return [...options].sort((a, b) => a - b).slice(0, 5)
}

/** Celular válido para el club: vacío (no se usa) u 8 a 15 dígitos. */
export function isClubPhoneValid(phone: string): boolean {
  const digits = phone.replace(/\D/g, "")
  return digits.length === 0 || (digits.length >= 8 && digits.length <= 15)
}

export function CheckoutPanel({ total, busy = false, onConfirm, sendToKitchen, clubPhone, invoice, splitLines, guests, discount, priceAdjust, networkBenefit, onBack, startSplit = false, tips = true }: CheckoutPanelProps) {
  const [parts, setParts] = useState<CheckoutPart[]>([])
  const [amountText, setAmountText] = useState<Record<string, string>>({})
  const [received, setReceived] = useState("")
  const [splitCount, setSplitCount] = useState(guests && guests >= 2 ? guests : 2)
  const [splittingByItems, setSplittingByItems] = useState(Boolean(startSplit && splitLines?.length))
  const [tipText, setTipText] = useState("")
  const [tipMethod, setTipMethod] = useState<PaymentMethod>("cash")

  const remaining = remainingToPay(total, parts)
  const complete = isCheckoutComplete(total, parts)
  const tipCents = parsePesosInput(tipText) ?? 0
  const tip: CheckoutTip | null = tips && tipCents > 0 ? { amount: tipCents, method: tipMethod } : null
  const tipOk = isTipValid(tip, total)
  const cashDue = cashToCollect(parts, tip)
  const receivedCents = parsePesosInput(received)
  const hasExternal = parts.some((p) => isExternalPaymentMethod(p.method))

  const setAll = (next: CheckoutPart[]) => {
    setParts(next)
    setAmountText(Object.fromEntries(next.map((p) => [p.id, centsToPesosInput(p.amount)])))
  }

  const addPart = (method: PaymentMethod) => {
    const amount = remaining > 0 ? remaining : 0
    const part: CheckoutPart = { id: crypto.randomUUID(), method, amount }
    setParts((prev) => [...prev, part])
    setAmountText((prev) => ({ ...prev, [part.id]: amount > 0 ? centsToPesosInput(amount) : "" }))
  }

  const updatePart = (id: string, patch: Partial<CheckoutPart>) => {
    setParts((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)))
  }

  const updateAmount = (id: string, text: string) => {
    setAmountText((prev) => ({ ...prev, [id]: text }))
    updatePart(id, { amount: parsePesosInput(text) ?? 0 })
  }

  const removePart = (id: string) => {
    setParts((prev) => prev.filter((p) => p.id !== id))
  }

  const splitInto = (n: number) => {
    setAll(splitEvenly(total, n).map((amount) => ({ id: crypto.randomUUID(), method: "cash" as const, amount })))
  }

  /** Fase D: una parte por persona con lo que consumió (el método se elige después). */
  const applyItemSplit = (amounts: number[]) => {
    setAll(amounts.map((amount) => ({ id: crypto.randomUUID(), method: "cash" as const, amount })))
    setSplittingByItems(false)
  }

  if (splittingByItems && splitLines?.length) {
    return (
      <div className="checkout">
        <header className="checkout-head">
          <div className="checkout-head-total">
            <span className="checkout-eyebrow">Dividir por platos — total</span>
            <strong className="checkout-total">{formatCurrency(total)}</strong>
          </div>
        </header>
        <SplitByItems
          lines={splitLines}
          initialPeople={guests && guests >= 2 ? guests : 2}
          onApply={applyItemSplit}
          onCancel={() => setSplittingByItems(false)}
        />
      </div>
    )
  }

  const statusLabel =
    total === 0
      ? parts.length === 0 ? "Cuenta en $0: se cierra sin cobro" : "Cuenta en $0: quitá los medios de pago"
      : parts.length === 0
      ? "Elegí cómo paga"
      : remaining === 0
        ? "Cubierto"
        : remaining > 0
          ? `Falta ${formatCurrency(remaining)}`
          : `Sobra ${formatCurrency(-remaining)}`
  const statusClass = total === 0 ? "ok" : parts.length === 0 ? "idle" : remaining === 0 ? "ok" : "short"
  const confirmDisabled = !complete ||
    busy ||
    (clubPhone ? !isClubPhoneValid(clubPhone.value) : false) ||
    (invoice ? !isInvoiceChoiceValid(invoice.value, invoice.config) : false) ||
    !tipOk

  // 30/10 (obs. UX): el cobro era una columna angosta centrada con todo
  // suelto. Ahora: total arriba, «Cómo paga» a la izquierda, efectivo /
  // cocina / club / comprobante a la derecha, cada bloque con su borde, y el
  // botón de confirmar fijo abajo.
  // 14/11 (pos1/pos2): la izquierda quedaba casi vacía y la derecha obligaba a
  // hacer scroll en pleno servicio. Ahora cada columna lleva su parte
  // (izquierda: cómo paga + propina; derecha: efectivo, cocina, club,
  // comprobante) y `checkout--fit` encaja todo en el alto disponible: el total
  // y el botón de confirmar quedan SIEMPRE a la vista; si una pantalla muy
  // baja no alcanza, se desplazan solo los bloques del medio.
  return (
    <div className="checkout checkout--fit">
      <header className="checkout-head">
        <div className="checkout-head-total">
          <span className="checkout-eyebrow">Total a cobrar</span>
          <strong className="checkout-total">{formatCurrency(total)}</strong>
          {discount && (
            <div className="checkout-discount">
              {discount.appliedCents > 0 ? (
                <span className="text-success">Descuento {discount.label ? `${discount.label} ` : ""}−{formatCurrency(discount.appliedCents)}</span>
              ) : null}
              <button type="button" className="btn btn-secondary btn-sm" onClick={discount.onEdit}>
                % {discount.appliedCents > 0 ? "Cambiar descuento" : "Descuento"}
              </button>
            </div>
          )}
          {networkBenefit && (
            <div className="checkout-discount">
              {networkBenefit.appliedCents > 0 ? (
                <span className="text-success">Beneficio de la red {networkBenefit.label ? `${networkBenefit.label} ` : ""}−{formatCurrency(networkBenefit.appliedCents)}</span>
              ) : (
                <button type="button" className="btn btn-secondary btn-sm" onClick={networkBenefit.onApply}>
                  🎁 Beneficio de la red
                </button>
              )}
            </div>
          )}
          {priceAdjust && (
            <div className="checkout-discount">
              {priceAdjust.appliedCents > 0 ? (
                <span>Precio {priceAdjust.label ? `${priceAdjust.label} ` : ""}+{formatCurrency(priceAdjust.appliedCents)}</span>
              ) : null}
              <button type="button" className="btn btn-secondary btn-sm" onClick={priceAdjust.onEdit}>
                {priceAdjust.appliedCents > 0 ? "Cambiar precio" : "Otro precio (app externa)"}
              </button>
            </div>
          )}
        </div>
        <span className={`checkout-status ${statusClass}`} role="status">{statusLabel}</span>
      </header>

      <div className="checkout-grid">
        <div className="checkout-col">
        <section className="checkout-section" aria-labelledby="checkout-methods">
          <h3 id="checkout-methods" className="checkout-section-title">Cómo paga</h3>

          {parts.length > 0 && (
            <div className="checkout-parts">
              {parts.map((part, i) => {
                const info = formatPaymentMethod(part.method)
                return (
                  <div key={part.id} className="checkout-part">
                    <div className="checkout-part-row">
                      <span className="checkout-part-icon" aria-hidden>{info.icon}</span>
                      <select
                        className="search-input"
                        value={part.method}
                        onChange={(e) => updatePart(part.id, { method: e.target.value as PaymentMethod })}
                        aria-label={`Método de la parte ${i + 1}`}
                      >
                        {(["cash", "mercadopago", "posnet_debit", "posnet_credit", "transfer"] as PaymentMethod[]).map((m) => (
                          <option key={m} value={m}>
                            {formatPaymentMethod(m).name}
                          </option>
                        ))}
                      </select>
                      <input
                        className="search-input checkout-part-amount"
                        inputMode="decimal"
                        placeholder="Monto"
                        value={amountText[part.id] ?? ""}
                        onChange={(e) => updateAmount(part.id, e.target.value)}
                        aria-label={`Monto de la parte ${i + 1}`}
                      />
                      {remaining !== 0 && part.amount + remaining > 0 && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => updateAmount(part.id, centsToPesosInput(part.amount + remaining))}
                          title="Ajusta esta parte para que el cobro cierre justo"
                        >
                          {remaining > 0 ? `Completar ${formatCurrency(part.amount + remaining)}` : `Ajustar a ${formatCurrency(part.amount + remaining)}`}
                        </button>
                      )}
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => removePart(part.id)} aria-label="Quitar parte">
                        ✕
                      </button>
                    </div>
                    {isExternalPaymentMethod(part.method) && (
                      <input
                        className="search-input"
                        placeholder="Comprobante / N° de operación (opcional)"
                        maxLength={100}
                        value={part.reference ?? ""}
                        onChange={(e) => updatePart(part.id, { reference: e.target.value || undefined })}
                      />
                    )}
                  </div>
                )
              })}
            </div>
          )}

          {remaining > 0 && (
            <div className="checkout-subblock">
              {parts.length > 0 && <span className="checkout-sublabel">Agregar otro método</span>}
              <PaymentMethodGrid onSelect={addPart} />
            </div>
          )}

          <div className="checkout-split" role="group" aria-label="Dividir la cuenta">
            <span className="checkout-sublabel">Dividir</span>
            <div className="checkout-stepper">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setSplitCount((n) => Math.max(2, n - 1))}
                disabled={splitCount <= 2}
                aria-label="Una parte menos"
              >
                −
              </button>
              <span className="checkout-stepper-value">{splitCount}</span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setSplitCount((n) => Math.min(20, n + 1))}
                aria-label="Una parte más"
              >
                +
              </button>
            </div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => splitInto(splitCount)}>
              Partes iguales
            </button>
            {guests !== undefined && guests >= 2 && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => splitInto(guests)}>
                Por comensal ({guests})
              </button>
            )}
            {splitLines && splitLines.length > 0 && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setSplittingByItems(true)}>
                Por platos
              </button>
            )}
          </div>
        </section>

          {tips && (
            <section className="checkout-section" aria-labelledby="tip-title">
              <h3 id="tip-title" className="checkout-section-title">
                Propina <span className="checkout-section-hint">opcional · no se factura</span>
              </h3>
              <div className="cash-quick" role="group" aria-label="Propina sugerida">
                <button
                  type="button"
                  className={`cash-quick-btn${tipCents === 0 ? " active" : ""}`}
                  aria-pressed={tipCents === 0}
                  onClick={() => setTipText("")}
                >
                  Sin propina
                </button>
                {TIP_PERCENTS.map((pct) => {
                  const amount = suggestedTipCents(total, pct)
                  if (amount <= 0) return null
                  return (
                    <button
                      key={pct}
                      type="button"
                      className={`cash-quick-btn${tipCents === amount ? " active" : ""}`}
                      aria-pressed={tipCents === amount}
                      onClick={() => setTipText(centsToPesosInput(amount))}
                    >
                      {pct}% · {formatCurrency(amount)}
                    </button>
                  )
                })}
              </div>
              <div className="checkout-part-row checkout-tip-row">
                <input
                  className="search-input checkout-part-amount"
                  inputMode="decimal"
                  placeholder="Otro monto"
                  aria-label="Monto de la propina"
                  value={tipText}
                  onChange={(e) => setTipText(e.target.value)}
                  aria-invalid={!tipOk}
                />
                <select
                  className="search-input"
                  value={tipMethod}
                  onChange={(e) => setTipMethod(e.target.value as PaymentMethod)}
                  aria-label="Cómo deja la propina"
                >
                  {TIP_METHODS.map((m) => (
                    <option key={m} value={m}>{formatPaymentMethod(m).name}</option>
                  ))}
                </select>
              </div>
              {!tipOk && (
                <span className="checkout-section-hint is-error">La propina no puede superar el total de la cuenta.</span>
              )}
            </section>
          )}
        </div>

        <div className="checkout-col checkout-side">
          {cashDue > 0 && (
            <section className="checkout-section checkout-section--cash" aria-labelledby="cash-received-title">
              <h3 id="cash-received-title" className="checkout-section-title">
                Efectivo recibido <span className="checkout-section-hint">a cobrar {formatCurrency(cashDue)}{tip?.method === "cash" ? " con propina" : ""}</span>
              </h3>
              {/* Fase E: un toque con el billete que entrega el cliente. */}
              <div className="cash-quick" role="group" aria-label="Monto recibido">
                {quickCashOptions(cashDue).map((amount) => (
                  <button
                    key={amount}
                    type="button"
                    className={`cash-quick-btn${receivedCents === amount ? " active" : ""}`}
                    onClick={() => setReceived(centsToPesosInput(amount))}
                  >
                    {amount === cashDue ? "Justo" : formatCurrency(amount)}
                  </button>
                ))}
              </div>
              <input
                id="cash-received"
                className="search-input"
                inputMode="decimal"
                aria-labelledby="cash-received-title"
                placeholder={`Otro monto (${centsToPesosInput(cashDue)})`}
                value={received}
                onChange={(e) => setReceived(e.target.value)}
              />
              {receivedCents !== null && receivedCents > 0 && (
                receivedCents < cashDue ? (
                  <div className="cash-change cash-change--short" role="status">
                    Faltan {formatCurrency(cashDue - receivedCents)}
                  </div>
                ) : (
                  <div className="cash-change" role="status">
                    <span>Vuelto</span>
                    <strong>{formatCurrency(cashChange(cashDue, receivedCents))}</strong>
                  </div>
                )
              )}
            </section>
          )}

          {sendToKitchen && (
            <section className="checkout-section" aria-label="Cocina">
              <label className="checkout-toggle">
                <input
                  type="checkbox"
                  checked={sendToKitchen.value}
                  onChange={(e) => sendToKitchen.onChange(e.target.checked)}
                />
                <span>
                  <strong>Enviar a cocina</strong>
                  <span className="checkout-section-hint">Imprime la comanda; se entrega desde Mostrador → «Para entregar».</span>
                </span>
              </label>
            </section>
          )}

          {clubPhone && (
            <section className="checkout-section" aria-labelledby="club-phone-title">
              <h3 id="club-phone-title" className="checkout-section-title">
                Club <span className="checkout-section-hint">opcional</span>
              </h3>
              <input
                id="club-phone"
                className="search-input"
                type="tel"
                inputMode="tel"
                autoComplete="off"
                aria-labelledby="club-phone-title"
                placeholder="Celular del cliente · Ej: 11 2345 6789"
                value={clubPhone.value}
                onChange={(e) => clubPhone.onChange(e.target.value)}
                aria-invalid={!isClubPhoneValid(clubPhone.value)}
              />
              <span className={`checkout-section-hint${isClubPhoneValid(clubPhone.value) ? "" : " is-error"}`}>
                {isClubPhoneValid(clubPhone.value)
                  ? "Si es socio suma puntos; si lo invitó otro socio, cuenta como su visita."
                  : "Revisá el número: tiene que tener entre 8 y 15 dígitos."}
              </span>
            </section>
          )}

          {invoice && (
            <section className="checkout-section checkout-section--invoice" aria-label="Comprobante">
              <h3 className="checkout-section-title">Comprobante</h3>
              {invoiceUnavailableNotice(invoice.config) ? (
                <p className="cash-help invoice-unavailable" role="note">{invoiceUnavailableNotice(invoice.config)}</p>
              ) : (
                <InvoicePicker config={invoice.config} value={invoice.value} onChange={invoice.onChange} />
              )}
            </section>
          )}
        </div>
      </div>

      <footer className="checkout-foot">
        {/* Piloto 06/11: nadie suma de cabeza. Siempre a la vista cuánto se
            cobró y cuánto falta (o sobra), con el detalle por método. */}
        <div className={`checkout-tally ${statusClass}`} role="status" aria-live="polite">
          <div className="checkout-tally-cell">
            <span>Total</span>
            <strong>{formatCurrency(total)}</strong>
          </div>
          <div className="checkout-tally-cell">
            <span>Cobrado</span>
            <strong>{formatCurrency(total - remaining)}</strong>
          </div>
          <div className="checkout-tally-cell checkout-tally-main">
            <span>{remaining > 0 || parts.length === 0 ? "Falta cobrar" : remaining < 0 ? "Sobra" : "Cubierto"}</span>
            <strong>{remaining === 0 && parts.length > 0 ? "✓" : formatCurrency(Math.abs(parts.length === 0 ? total : remaining))}</strong>
          </div>
          {parts.length > 1 && (
            <ul className="checkout-tally-parts" aria-label="Detalle del cobro">
              {parts.map((p, i) => (
                <li key={p.id}>
                  <span>{i + 1}. {formatPaymentMethod(p.method).name}</span>
                  <b>{formatCurrency(p.amount)}</b>
                </li>
              ))}
            </ul>
          )}
        </div>
        {hasExternal && (
          <span className="checkout-foot-hint">Confirmá solo cuando el terminal / la transferencia esté aprobada.</span>
        )}
        <div className="checkout-foot-actions">
        {onBack && <BackButton label={onBack.label} onClick={onBack.onClick} disabled={busy} className="checkout-back" />}
        <button
          type="button"
          className="btn btn-primary btn-lg checkout-confirm"
          disabled={confirmDisabled}
          onClick={() => onConfirm(parts, { cashReceivedCents: cashDue > 0 ? receivedCents : null, tip })}
        >
          {busy
            ? "Registrando cobro…"
            : `Confirmar cobro ${formatCurrency(total)}${tip ? ` + propina ${formatCurrency(tip.amount)}` : ""}`}
        </button>
        </div>
      </footer>
    </div>
  )
}
