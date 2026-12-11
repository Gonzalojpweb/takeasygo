import { useCallback, useEffect, useRef, useState } from "react"
import { CheckCircle2, ChefHat, Gift, Loader2, RefreshCw, ScanLine, Store, X } from "lucide-react"
import { fetchClubRequests, resolveClubCode, type ClubRequest, type ClubRequestsInbox } from "../../services/club"
import { createOrder, recordPayments, settleToDelivered } from "../../services/order"
import { syncOrders } from "../../services/polling"
import { db } from "../../db/dexie"
import { PosApiError } from "../../services/pos-api"

// ============================================================================
// Bandeja «Canjes» del POS (10/12/2026)
// ============================================================================
// Canjes sin compra hechos en la app:
//   · En el local — el cliente avisó que llegó (también salió el ticket en
//     caja). La caja escanea su QR dinámico: se crea la venta de mostrador a
//     $0 con la línea «CANJE» (comanda a cocina + inventario).
//   · Preparando — validados; «Entregar» cierra la venta ($0 → entregada).
//   · Guardados — canjearon pero todavía no llegaron (solo para consulta).
// Regla contra el fraude: se entrega solo lo que aparece acá. La ficha
// muestra nombre y últimos 4 del celular para comparar con la persona.
// ============================================================================

interface Props {
  tenantId: string
  jwt?: string
  onClose: () => void
  /** Avisa al tablero cuántos esperan en el local (badge del botón). */
  onCount?: (arrived: number) => void
}

function errorText(err: unknown, fallback: string): string {
  return err instanceof PosApiError && err.status >= 400 && err.status < 500 && err.status !== 401 ? err.message || fallback : fallback
}

function hhmm(iso: string | null): string {
  return iso ? new Date(iso).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" }) : ""
}

export function ClubRequestsPanel({ tenantId, jwt, onClose, onCount }: Props) {
  const [inbox, setInbox] = useState<ClubRequestsInbox | null>(null)
  const [loading, setLoading] = useState(false)
  const [scan, setScan] = useState("")
  const [busyId, setBusyId] = useState<string | null>(null)
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null)
  const [showSaved, setShowSaved] = useState(false)
  const scanRef = useRef<HTMLInputElement>(null)
  const online = typeof navigator === "undefined" ? true : navigator.onLine

  const load = useCallback(async (): Promise<ClubRequestsInbox | null> => {
    setLoading(true)
    try {
      const data = await fetchClubRequests(tenantId)
      setInbox(data)
      onCount?.(data.arrived.length)
      return data
    } catch (err) {
      setMessage({ kind: "error", text: errorText(err, "No se pudieron cargar los canjes") })
      return null
    } finally {
      setLoading(false)
    }
  }, [tenantId, onCount])

  useEffect(() => {
    void load()
    scanRef.current?.focus()
    const t = setInterval(() => { void load() }, 10_000)
    return () => clearInterval(t)
  }, [load])

  function flash(kind: "ok" | "error", text: string) {
    setMessage({ kind, text })
    setTimeout(() => setMessage(null), 6000)
  }

  // Validar = venta de mostrador a $0 con la línea «CANJE» y el código
  // escaneado. El servidor verifica el QR dinámico y entrega atómicamente.
  async function validate(request: ClubRequest, code: string) {
    if (!request.line) return flash("error", "El premio de este canje ya no existe")
    if (!request.available) return flash("error", "El producto de este premio no está disponible hoy")
    setBusyId(request.id)
    try {
      const orderId = crypto.randomUUID()
      await createOrder(tenantId, `mostrador-${Date.now()}`, [{
        productId: request.line.productId,
        name: request.line.name,
        quantity: request.line.quantity,
        unitPrice: 0,
        total: 0,
        itemType: "reward",
        reward: { redemptionId: request.id, code },
      }], `Canje del Club · ${request.memberName}`, undefined, { id: orderId, status: "confirmed" })
      flash("ok", `Canje validado: ${request.item} para ${request.memberName}. ${request.line.productId ? "La comanda salió a cocina." : ""}`)
      setScan("")
      await load()
    } catch (err) {
      flash("error", errorText(err, "No se pudo validar el canje"))
    } finally {
      setBusyId(null)
      scanRef.current?.focus()
    }
  }

  async function onScan() {
    const code = scan.trim()
    if (!code) return
    try {
      const { id } = await resolveClubCode(tenantId, code)
      const find = (box: ClubRequestsInbox | null | undefined) =>
        box?.arrived.find((r) => r.id === id) ?? box?.saved.find((r) => r.id === id)
      // El cliente pudo llegar después del último refresco: se busca otra vez
      // en la bandeja recién pedida antes de dar error.
      const request = find(inbox) ?? find(await load())
      if (!request) return flash("error", "Ese canje no está en la bandeja de esta sede")
      await validate(request, code)
    } catch (err) {
      flash("error", errorText(err, "No se pudo leer el código"))
      setScan("")
    }
  }

  async function deliver(request: ClubRequest) {
    if (!request.order) return
    setBusyId(request.id)
    try {
      const posId = request.order.posId
      if (!(await db.orders.get(posId))) await syncOrders(tenantId)
      const current = await db.orders.get(posId)
      if (!current) throw new Error("La venta del canje todavía no llegó al equipo: probá en unos segundos")
      if (!current.payments?.length) {
        await recordPayments(tenantId, posId, [{ id: `zero:${posId}`, method: "cash", amount: 0 }], `Canje ${request.item}`)
      }
      await settleToDelivered(tenantId, posId, jwt)
      flash("ok", `Entregado: ${request.item} a ${request.memberName}`)
      await load()
    } catch (err) {
      flash("error", err instanceof Error && !(err instanceof PosApiError) ? err.message : errorText(err, "No se pudo entregar"))
    } finally {
      setBusyId(null)
    }
  }

  const card = "rounded-xl border border-slate-200 bg-white p-3"

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/40" role="dialog" aria-modal="true" aria-label="Canjes del Club">
      <div className="flex h-full w-full max-w-xl flex-col bg-slate-50 text-slate-900 shadow-xl">
        <div className="flex items-center gap-2 border-b border-slate-200 bg-white p-4">
          <Gift size={22} className="text-orange-600" />
          <div className="flex-1">
            <h2 className="text-lg font-bold leading-tight">Canjes del Club</h2>
            <p className="text-xs text-slate-500">
              {inbox?.kitchenMode === "on_arrival" ? "La comanda sale sola cuando el cliente llega." : "La comanda sale cuando validás el QR."} Solo se entrega lo que aparece acá.
            </p>
          </div>
          <button type="button" onClick={() => void load()} className="min-h-11 rounded-lg border border-slate-300 px-3" aria-label="Actualizar">
            {loading ? <Loader2 size={18} className="animate-spin" /> : <RefreshCw size={18} />}
          </button>
          <button type="button" onClick={onClose} className="min-h-11 rounded-lg border border-slate-300 px-3" aria-label="Cerrar">
            <X size={18} />
          </button>
        </div>

        {!online ? (
          <p className="m-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Los canjes se validan con internet. Esperá a que vuelva la conexión.</p>
        ) : (
          <form className="flex gap-2 border-b border-slate-200 bg-white p-4" onSubmit={(e) => { e.preventDefault(); void onScan() }}>
            <label className="flex flex-1 items-center gap-2 rounded-lg border border-slate-300 px-3 focus-within:border-orange-500">
              <ScanLine size={18} className="text-slate-400" />
              <input
                ref={scanRef}
                className="min-h-12 flex-1 font-mono uppercase tracking-wider outline-none"
                value={scan}
                onChange={(e) => setScan(e.target.value)}
                placeholder="Escaneá el QR del cliente o tipeá el código"
                autoComplete="off"
                autoCapitalize="characters"
                aria-label="Código del canje"
              />
            </label>
            <button type="submit" disabled={!scan.trim() || Boolean(busyId)} className="min-h-12 rounded-lg bg-orange-600 px-4 text-sm font-bold text-white disabled:opacity-50">
              Validar
            </button>
          </form>
        )}

        {message && (
          <p className={`mx-4 mt-3 rounded-lg p-3 text-sm ${message.kind === "ok" ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"}`} role="status">
            {message.text}
          </p>
        )}

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
          <section>
            <h3 className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-500"><Store size={14} /> En el local ({inbox?.arrived.length ?? 0})</h3>
            {(inbox?.arrived.length ?? 0) === 0 ? (
              <p className="text-sm text-slate-500">Nadie esperando un canje.</p>
            ) : (
              <ul className="space-y-2">
                {inbox!.arrived.map((r) => (
                  <li key={r.id} className={card}>
                    <div className="flex items-start gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="text-base font-bold">{r.memberName}</p>
                        <p className="text-xs text-slate-500">{r.phoneLast4 ? `Celular termina en ${r.phoneLast4} · ` : ""}llegó {hhmm(r.arrivedAt)} · código …{r.codeHint}</p>
                        <p className="mt-1 text-sm"><b>{r.item}</b>{r.line?.productId ? ` · ${r.line.quantity} × ${r.line.name}` : ""}</p>
                        {!r.available && <p className="mt-1 text-xs text-amber-700">El producto no está disponible hoy: no se puede entregar.</p>}
                      </div>
                      {busyId === r.id && <Loader2 size={18} className="animate-spin text-slate-400" />}
                    </div>
                    <p className="mt-2 text-xs text-slate-500">Pedile al cliente que muestre el QR y escanealo arriba.</p>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section>
            <h3 className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-500"><ChefHat size={14} /> Preparando ({inbox?.preparing.length ?? 0})</h3>
            {(inbox?.preparing.length ?? 0) === 0 ? (
              <p className="text-sm text-slate-500">Sin canjes en preparación.</p>
            ) : (
              <ul className="space-y-2">
                {inbox!.preparing.map((r) => (
                  <li key={r.id} className={`${card} flex items-center gap-3`}>
                    <div className="min-w-0 flex-1">
                      <p className="font-bold">{r.memberName} <span className="text-xs font-normal text-slate-500">#{r.order?.orderNumber}</span></p>
                      <p className="text-sm">{r.item}{r.acceptedVia === "auto" ? " · comanda automática" : ""}</p>
                    </div>
                    <button
                      type="button"
                      disabled={busyId === r.id}
                      onClick={() => void deliver(r)}
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-sm font-bold text-white disabled:opacity-50"
                    >
                      {busyId === r.id ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />} Entregar
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section>
            <button type="button" onClick={() => setShowSaved((v) => !v)} className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">
              {showSaved ? "▾" : "▸"} Guardados, todavía no llegaron ({inbox?.saved.length ?? 0})
            </button>
            {showSaved && (
              <ul className="space-y-2">
                {(inbox?.saved ?? []).map((r) => (
                  <li key={r.id} className={card}>
                    <p className="font-semibold">{r.memberName} · {r.item}</p>
                    <p className="text-xs text-slate-500">Canjeado {hhmm(r.createdAt)}{r.expiresAt ? ` · vence ${new Date(r.expiresAt).toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short" })}` : ""}</p>
                    <p className="mt-1 text-xs text-slate-500">Si está en la caja: que toque «Ya estoy en el local» en la app y muestre el QR.</p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}
