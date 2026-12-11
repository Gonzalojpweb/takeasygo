import { useEffect, useRef, useState } from "react"
import { Gift, Loader2, Search, Ticket } from "lucide-react"
import { lookupClubMember, type ClubLookup, type ClubRewardLine } from "../../services/club"
import { PosApiError } from "../../services/pos-api"
import type { OrderItemReward } from "@takeasygo/types"

// ============================================================================
// Canje del Club en el POS (10/12/2026)
// ============================================================================
// 1) Celular del socio → puntos, premios que puede canjear hoy en la sede y
//    canjes que ya hizo en la app (con código).
// 2) Elegir → entra al carrito una línea «CANJE» a $0. Los puntos se descuentan
//    recién al enviar la ronda o cobrar (el server valida todo de nuevo y, si
//    el operador es cajero, pide el PIN del encargado).
// Solo con internet: el saldo de puntos se valida en línea.
// ============================================================================

export interface ClubRewardPick {
  line: ClubRewardLine
  reward: OrderItemReward
  /** Puntos que descuenta (0 = canje con código, ya pagado en la app). */
  points: number
  /** Nombre del premio (para el aviso al cajero). */
  label: string
  phone: string
}

interface Props {
  tenantId: string
  initialPhone: string
  /** Canjes con puntos que ya están en el carrito (para el tope y el saldo). */
  inCart: { count: number; points: number; redemptionIds: string[] }
  onPick: (pick: ClubRewardPick) => void
  onClose: () => void
}

function errorText(err: unknown, fallback: string): string {
  return err instanceof PosApiError && err.status >= 400 && err.status < 500 && err.status !== 401 ? err.message || fallback : fallback
}

export function ClubRewardDialog({ tenantId, initialPhone, inCart, onPick, onClose }: Props) {
  const [phone, setPhone] = useState(initialPhone)
  const [club, setClub] = useState<ClubLookup | null>(null)
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [codes, setCodes] = useState<Record<string, string>>({})
  const inputRef = useRef<HTMLInputElement>(null)
  const online = typeof navigator === "undefined" ? true : navigator.onLine

  async function search(value = phone) {
    const digits = value.replace(/\D/g, "")
    if (digits.length < 8) { setError("Ingresá el celular completo del socio (con característica)"); return }
    setSearching(true)
    setError(null)
    try {
      const res = await lookupClubMember(tenantId, digits)
      setClub(res)
      if (!res.member) setError("No hay un socio del Club con ese celular")
    } catch (err) {
      setClub(null)
      setError(errorText(err, "No se pudo buscar al socio"))
    } finally {
      setSearching(false)
    }
  }

  useEffect(() => {
    if (initialPhone.replace(/\D/g, "").length >= 8) void search(initialPhone)
    else inputRef.current?.focus()
    // Solo al abrir.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const member = club?.member ?? null
  const available = member ? member.points - inCart.points : 0
  const max = club?.maxRewardsPerOrder ?? 0
  const limitReached = max > 0 && inCart.count >= max
  const pending = (club?.redemptions ?? []).filter((r) => !inCart.redemptionIds.includes(r.id))

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label="Canje del Club">
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col rounded-2xl bg-white p-5 text-slate-900 shadow-xl">
        <div className="mb-3 flex items-center gap-2">
          <Gift size={20} className="text-orange-600" />
          <div>
            <h2 className="text-lg font-bold leading-tight">Canje del Club</h2>
            <p className="text-xs text-slate-500">Entra a la venta a $0 y descuenta los puntos del socio</p>
          </div>
        </div>

        {!online ? (
          <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">El canje se valida en línea. Esperá a tener internet.</p>
        ) : (
          <>
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void search() }}>
              <input
                ref={inputRef}
                className="min-h-12 flex-1 rounded-lg border border-slate-300 px-3 text-base outline-none focus:border-orange-500"
                value={phone}
                onChange={(e) => { setPhone(e.target.value); setError(null) }}
                placeholder="Celular del socio"
                inputMode="tel"
                autoComplete="off"
              />
              <button type="submit" disabled={searching} className="inline-flex min-h-12 items-center gap-1.5 rounded-lg bg-slate-900 px-4 text-sm font-bold text-white disabled:opacity-50">
                {searching ? <Loader2 size={16} className="animate-spin" /> : <Search size={16} />} Buscar
              </button>
            </form>
            {error && <p className="mt-2 text-sm text-red-600">{error}</p>}

            {member && (
              <div className="mt-3 min-h-0 flex-1 overflow-y-auto">
                <div className="rounded-xl bg-orange-50 p-3 text-sm">
                  <p className="font-bold">{member.name}</p>
                  <p>
                    Puntos: <b>{member.points}</b>
                    {inCart.points > 0 && <> · en esta venta −{inCart.points} · quedan <b>{available}</b></>}
                  </p>
                </div>

                {pending.length > 0 && (
                  <section className="mt-3">
                    <h3 className="mb-1 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500"><Ticket size={14} /> Canjes hechos en la app (con código)</h3>
                    <p className="mb-2 text-[11px] text-slate-500">El código del QR cambia cada 30 s: cargalo justo antes de cobrar, o validalo desde «🎁 Canjes».</p>
                    <ul className="space-y-2">
                      {pending.map((r) => (
                        <li key={r.id} className="rounded-lg border border-slate-200 p-2">
                          <p className="text-sm font-semibold">{r.item}</p>
                          {r.available === false || !r.line ? (
                            <p className="text-xs text-amber-700">El producto no está disponible hoy: el canje queda guardado para otro día.</p>
                          ) : (
                            <div className="mt-1 flex gap-2">
                              <input
                                className="min-h-11 flex-1 rounded-lg border border-slate-300 px-3 font-mono uppercase tracking-wider outline-none focus:border-orange-500"
                                value={codes[r.id] ?? ""}
                                onChange={(e) => setCodes((c) => ({ ...c, [r.id]: e.target.value }))}
                                placeholder="Código que muestra el cliente"
                                autoComplete="off"
                                autoCapitalize="characters"
                              />
                              <button
                                type="button"
                                disabled={!(codes[r.id] ?? "").trim()}
                                onClick={() => onPick({ line: r.line!, reward: { redemptionId: r.id, code: (codes[r.id] ?? "").trim() }, points: 0, label: r.item, phone })}
                                className="min-h-11 rounded-lg bg-orange-600 px-3 text-sm font-bold text-white disabled:opacity-50"
                              >
                                Entregar
                              </button>
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                <section className="mt-3">
                  <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Canjear con puntos</h3>
                  {!club?.canRedeem ? (
                    <p className="text-sm text-slate-500">El Club de este comercio no tiene canjes habilitados.</p>
                  ) : (club.rewards ?? []).length === 0 ? (
                    <p className="text-sm text-slate-500">No hay premios disponibles hoy en esta sede.</p>
                  ) : (
                    <>
                      {limitReached && <p className="mb-2 text-xs text-amber-700">Llegaste al máximo de {max} {max === 1 ? "canje" : "canjes"} por venta.</p>}
                      <ul className="space-y-2">
                        {(club.rewards ?? []).map((r) => {
                          const enough = available >= r.pointsCost
                          const disabled = limitReached || !enough || !r.tierOk
                          return (
                            <li key={r.storeItemId}>
                              <button
                                type="button"
                                disabled={disabled}
                                onClick={() => onPick({ line: r.line, reward: { storeItemId: r.storeItemId }, points: r.pointsCost, label: r.name, phone })}
                                className="flex w-full items-center gap-3 rounded-lg border border-slate-200 p-2 text-left hover:border-orange-400 disabled:opacity-50"
                              >
                                {r.imageUrl ? <img src={r.imageUrl} alt="" className="h-11 w-11 shrink-0 rounded-md object-cover" /> : <Gift size={22} className="shrink-0 text-orange-500" />}
                                <span className="min-w-0 flex-1">
                                  <span className="block text-sm font-semibold">{r.name}</span>
                                  <span className="block text-xs text-slate-500">
                                    {r.line.quantity > 1 ? `${r.line.quantity} × ` : ""}{r.line.name}
                                    {!r.tierOk ? " · pide un nivel más alto" : !enough ? ` · le faltan ${r.pointsCost - available} puntos` : ""}
                                  </span>
                                </span>
                                <span className="shrink-0 text-sm font-bold text-orange-600">{r.pointsCost} pts</span>
                              </button>
                            </li>
                          )
                        })}
                      </ul>
                    </>
                  )}
                </section>
              </div>
            )}
          </>
        )}

        <div className="mt-4 flex justify-end">
          <button type="button" onClick={onClose} className="min-h-11 rounded-lg border border-slate-300 px-4 text-sm font-semibold">Cerrar</button>
        </div>
      </div>
    </div>
  )
}
