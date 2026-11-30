'use client'

import { Check } from 'lucide-react'
import { cloudinaryUrl } from '@/lib/utils'
import { toPesos } from '@takeasygo/business/browser'

// ============================================================================
// Opción en grilla compacta (29/11/2026)
// ============================================================================
// El formato correcto para mostrar extras y personalizaciones, según el dueño:
// el de Marino Pizzas. Grilla de 2 columnas (3 en pantallas más anchas) que
// baja hacia abajo; cada opción con su círculo de selección, foto chica si la
// tiene, nombre y precio. Antes un grupo de extras con fotos y más de 6
// opciones (Keke & Larry) salía en un carrusel HORIZONTAL: había que deslizar
// para ver qué había y se perdían opciones. Lo usan LargeOptionPicker (grupos
// grandes, con buscador) y CustomizationGroupSection (grupos medianos).
// ============================================================================

export interface GridOption {
  _id?: string
  name: string
  extraPrice: number
  soldOut?: boolean
}

interface OptionGridButtonProps {
  option: GridOption
  selected: boolean
  /** Se llegó al máximo del grupo: las no elegidas quedan apagadas. */
  full?: boolean
  /** El grupo tiene fotos: todas las opciones reservan su lugar de foto (alineadas). */
  withPhotos: boolean
  photo?: string
  primaryColor: string
  textColor: string
  onToggle: (name: string) => void
}

export function OptionGridButton({ option: o, selected: on, full = false, withPhotos, photo, primaryColor, textColor, onToggle }: OptionGridButtonProps) {
  const disabled = !!o.soldOut || (full && !on)
  return (
    <button
      type="button"
      disabled={disabled}
      aria-pressed={on}
      onClick={() => onToggle(o.name)}
      className={`flex ${withPhotos ? 'min-h-[60px]' : 'min-h-[48px]'} items-center gap-2 rounded-xl border px-2.5 py-2 text-left transition-transform active:scale-[0.97] disabled:cursor-not-allowed disabled:active:scale-100`}
      style={{
        borderColor: on ? primaryColor : '#e4e4e7',
        backgroundColor: on ? `${primaryColor}12` : o.soldOut ? '#f4f4f5' : '#fff',
        opacity: o.soldOut ? 0.6 : full && !on ? 0.45 : 1,
      }}
    >
      {withPhotos ? (
        <span className="relative h-11 w-11 shrink-0">
          {photo ? (
            <img src={cloudinaryUrl(photo, { w: 120 })} alt="" loading="lazy"
              className="h-full w-full rounded-lg object-cover" style={o.soldOut ? { filter: 'grayscale(1)' } : undefined} />
          ) : (
            <span className="grid h-full w-full place-items-center rounded-lg text-sm font-bold"
              style={{ backgroundColor: `${primaryColor}12`, color: primaryColor }} aria-hidden>
              {o.name.charAt(0).toUpperCase()}
            </span>
          )}
          <span className="absolute -right-1 -top-1 grid h-5 w-5 place-items-center rounded-full border-2 bg-white"
            style={on ? { backgroundColor: primaryColor, borderColor: '#fff' } : { borderColor: '#d4d4d8' }}>
            {on && <Check size={11} strokeWidth={3.5} className="text-white" aria-hidden />}
          </span>
        </span>
      ) : (
        <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full border-2"
          style={on ? { backgroundColor: primaryColor, borderColor: primaryColor } : { borderColor: '#d4d4d8' }}>
          {on && <Check size={12} strokeWidth={3.5} className="text-white" aria-hidden />}
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className={`line-clamp-2 text-[13px] font-medium leading-tight ${o.soldOut ? 'line-through' : ''}`}
          style={{ color: on ? primaryColor : o.soldOut ? '#a1a1aa' : textColor }}>
          {o.name}
        </span>
        {o.soldOut ? (
          <span className="block text-[10px] font-bold uppercase tracking-wide text-zinc-500">Agotado</span>
        ) : o.extraPrice > 0 ? (
          <span className="block text-[11px] text-zinc-500">+${toPesos(o.extraPrice).toLocaleString('es-AR')}</span>
        ) : null}
      </span>
    </button>
  )
}
