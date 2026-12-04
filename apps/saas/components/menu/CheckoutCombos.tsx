'use client'
/* eslint-disable @typescript-eslint/no-explicit-any -- el plato llega crudo de la carta pública (igual que en MenuPublicView y CheckoutForm) */

import { useEffect, useMemo, useRef, useState } from 'react'
import { Plus, SlidersHorizontal, Users } from 'lucide-react'
import { channelPrice, toPesos } from '@takeasygo/business/browser'
import { isAvailableNow } from '@/lib/availability'
import { menuCardTheme } from '@/lib/menu-theme'
import { itemPoints, type PointsConfigLike } from '@/lib/loyalty-points'
import { CHECKOUT_COMBOS_MAX, type CheckoutComboSuggestion } from '@/lib/menu/checkout-combos'
import { captureUpsellImpression } from '@/lib/events'
import { EarnPoints } from '@/components/menu/club/EarnPoints'

// ============================================================================
// «Lo que otros combinaron con tu pedido» — carrusel del checkout (03/12/2026)
// ============================================================================
// Último empujón al ticket: hasta 6 platos que OTROS CLIENTES pidieron junto
// con lo que este cliente está comprando (pares del carrito + más vendidos que
// se combinan entre sí; sin likes). Tarjetas compactas: acompañan al resumen,
// no le roban protagonismo. Un plato con tamaños u opciones abre la
// personalización (lo obligatorio se completa antes de agregarlo); uno simple
// se agrega directo. Con menos de 3 sugerencias disponibles no se muestra.
// ============================================================================

const MIN_TO_SHOW = 3

export interface ComboMenuEntry {
  item: any
  categoryId?: string
  subcategoryId?: string
  /** Categoría visible ahora (activa y en horario). */
  categoryVisible: boolean
}

interface Props {
  tenantSlug: string
  locationId: string
  menuMode: 'takeaway' | 'dine-in' | 'business'
  /** Platos de la carta por id (los arma el checkout con la carta pública). */
  menuItems: Record<string, ComboMenuEntry>
  cartItemIds: string[]
  pointsConfig: PointsConfigLike | null
  /** Precio que vería el cliente en la carta (con el descuento % si aplica). */
  priceOf: (item: any) => number
  onAdd: (item: any) => void
  onCustomize: (item: any) => void
  /** Colores de la marca (los usa el checkout para los puntos y la personalización). */
  onBranding?: (colors: { primary: string; bg: string; text: string }) => void
}

export function needsCustomization(item: any): boolean {
  return (item?.variants ?? []).length > 0 || (item?.customizationGroups ?? []).length > 0
}

function isOrderable(entry: ComboMenuEntry | undefined, menuMode: Props['menuMode']): boolean {
  if (!entry?.categoryVisible) return false
  const it = entry.item
  if (!it?.isAvailable) return false
  if (menuMode === 'business' && !it.isBusinessAvailable) return false
  if (menuMode === 'takeaway' && it.isTakeawayAvailable === false) return false
  return isAvailableNow(it.availabilityMode, it.availabilitySchedule)
}

export default function CheckoutCombos({ tenantSlug, locationId, menuMode, menuItems, cartItemIds, pointsConfig, priceOf, onAdd, onCustomize, onBranding }: Props) {
  const [suggestions, setSuggestions] = useState<CheckoutComboSuggestion[]>([])
  const [branding, setBranding] = useState<{ primary: string; bg: string; text: string } | null>(null)
  const cartKey = useMemo(() => [...new Set(cartItemIds)].sort().join(','), [cartItemIds])

  // Se recalcula cuando cambia QUÉ platos hay en el carrito (no la cantidad).
  useEffect(() => {
    const ctrl = new AbortController()
    const t = setTimeout(() => {
      fetch(`/api/${tenantSlug}/menu/${locationId}/checkout-combos?mode=${menuMode}&items=${cartKey}`, { signal: ctrl.signal })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (!data) return
          setSuggestions(Array.isArray(data.suggestions) ? data.suggestions : [])
          if (data.branding) { setBranding(data.branding); onBranding?.(data.branding) }
        })
        .catch(() => {})
    }, 250)
    return () => { clearTimeout(t); ctrl.abort() }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- onBranding es un setState estable
  }, [tenantSlug, locationId, menuMode, cartKey])

  const visible = useMemo(() => {
    const inCart = new Set(cartItemIds)
    const out = suggestions
      .filter((s) => !inCart.has(s.itemId) && isOrderable(menuItems[s.itemId], menuMode))
      .slice(0, CHECKOUT_COMBOS_MAX)
    // Respaldo (comercio nuevo, sin historial): completa con los destacados de la carta.
    if (out.length < CHECKOUT_COMBOS_MAX) {
      const seen = new Set(out.map((s) => s.itemId))
      for (const [id, entry] of Object.entries(menuItems)) {
        if (out.length >= CHECKOUT_COMBOS_MAX) break
        if (!entry.item?.isFeatured || seen.has(id) || inCart.has(id) || !isOrderable(entry, menuMode)) continue
        out.push({ itemId: id, anchorId: null, reason: 'featured' })
      }
    }
    return out
  }, [suggestions, menuItems, menuMode, cartItemIds])

  const anchorName = useMemo(() => {
    const anchorId = visible.find((s) => s.anchorId)?.anchorId
    return anchorId ? (menuItems[anchorId]?.item?.name as string | undefined) ?? null : null
  }, [visible, menuItems])

  // Impresión: una vez por combinación de sugerencias mostrada.
  const shownKey = useRef('')
  useEffect(() => {
    if (visible.length < MIN_TO_SHOW) return
    const key = visible.map((s) => s.itemId).join(',')
    if (shownKey.current === key) return
    shownKey.current = key
    captureUpsellImpression({ suggestions: visible.map((s) => String(menuItems[s.itemId]?.item?.name ?? s.itemId)), source: 'checkout_combos' })
  }, [visible, menuItems])

  const primary = branding?.primary ?? '#f74211'
  const bg = branding?.bg ?? '#ffffff'
  const text = branding?.text ?? '#1a1a1a'
  const theme = useMemo(() => menuCardTheme(primary, bg, text), [primary, bg, text])

  if (visible.length < MIN_TO_SHOW) return null
  // Solo se dice «otros lo combinaron» si al menos una sugerencia sale de pedidos reales.
  const fromOthers = visible.some((s) => s.reason !== 'featured')
  const title = fromOthers ? 'Lo que otros combinaron con tu pedido' : 'Para sumar a tu pedido'

  return (
    <section className="mb-6" style={theme} aria-label={title}>
      <div className="mb-2.5 flex items-start gap-2 px-0.5">
        <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full" style={{ backgroundColor: 'var(--club-soft)', color: 'var(--club-brand)' }}>
          <Users size={13} strokeWidth={2.5} aria-hidden />
        </span>
        <div className="min-w-0">
          <h2 className="text-[15px] font-extrabold leading-tight tracking-tight text-zinc-900">{title}</h2>
          <p className="mt-0.5 truncate text-xs text-zinc-500">
            {anchorName
              ? <>Quienes pidieron <b className="font-semibold text-zinc-700">{anchorName}</b> también sumaron</>
              : fromOthers ? 'Lo que más se pide junto en este local' : 'Los recomendados de la casa'}
          </p>
        </div>
      </div>

      <div
        className="-mx-4 flex snap-x snap-mandatory gap-2.5 overflow-x-auto px-4 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        role="list"
      >
        {visible.map((s) => {
          const item = menuItems[s.itemId].item
          const custom = needsCustomization(item)
          const price = priceOf(item)
          const fromPrice = (item.variants ?? []).length > 1
          const listPrice = channelPrice(item, menuMode)
          const discounted = !fromPrice && item.originalPrice != null && listPrice < item.originalPrice
          const pts = itemPoints(price, pointsConfig)
          return (
            <button
              key={s.itemId}
              type="button"
              role="listitem"
              onClick={() => (custom ? onCustomize(item) : onAdd(item))}
              className="group relative flex w-[132px] shrink-0 snap-start flex-col overflow-hidden rounded-2xl border border-zinc-100 bg-white text-left shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-transform active:scale-[0.97]"
              aria-label={`${custom ? 'Elegir opciones de' : 'Agregar'} ${item.name}, $${toPesos(price).toLocaleString('es-AR')}`}
            >
              <div className="relative aspect-[4/3] w-full overflow-hidden bg-zinc-100">
                {item.imageUrl ? (
                  <img src={item.imageUrl} alt="" loading="lazy" className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105" />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-2xl font-black" style={{ backgroundColor: 'var(--club-soft)', color: 'var(--club-brand)' }}>
                    {String(item.name ?? '?').charAt(0)}
                  </div>
                )}
                <span
                  className="absolute bottom-1.5 right-1.5 flex h-7 w-7 items-center justify-center rounded-full shadow-md"
                  style={{ backgroundColor: 'var(--club-brand)', color: 'var(--club-on-brand)' }}
                  aria-hidden
                >
                  {custom ? <SlidersHorizontal size={13} strokeWidth={2.5} /> : <Plus size={15} strokeWidth={3} />}
                </span>
              </div>
              <div className="flex flex-1 flex-col gap-1 p-2">
                <p className="line-clamp-2 text-[12.5px] font-semibold leading-tight text-zinc-800">{item.name}</p>
                <div className="mt-auto flex items-baseline gap-1">
                  {fromPrice && <span className="text-[10px] text-zinc-400">desde</span>}
                  <span className="text-[13px] font-extrabold tabular-nums text-zinc-900">${toPesos(price).toLocaleString('es-AR')}</span>
                  {discounted && (
                    <span className="text-[10px] tabular-nums text-zinc-400 line-through">${toPesos(item.originalPrice).toLocaleString('es-AR')}</span>
                  )}
                </div>
                {pts != null && <EarnPoints points={pts} primary={primary} bg={bg} text={text} prefix="+" size="xs" className="self-start" />}
              </div>
            </button>
          )
        })}
      </div>
    </section>
  )
}
