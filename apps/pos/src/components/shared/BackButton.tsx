import { ArrowLeft } from "lucide-react"

// ============================================================================
// Botón «Volver» único del POS (29/11/2026)
// ============================================================================
// Pedido del dueño: los «← Volver», «← Salón», «Volver al resumen» eran
// botones blancos o texto gris, cada uno distinto. En pleno servicio el cajero
// tenía que buscarlos. Ahora todos son el MISMO botón: oscuro (Trust de la
// paleta TGO), flecha a la izquierda, área táctil grande. Se reconoce de un
// vistazo y siempre está a la izquierda de la acción principal.
// ============================================================================

interface BackButtonProps {
  /** Adónde vuelve: «Volver», «Salón», «Mesa 4», «Resumen»… */
  label?: string
  onClick: () => void
  disabled?: boolean
  className?: string
}

export function BackButton({ label = "Volver", onClick, disabled, className }: BackButtonProps) {
  return (
    <button type="button" className={`btn btn-back${className ? ` ${className}` : ""}`} onClick={onClick} disabled={disabled}>
      <ArrowLeft size={20} strokeWidth={2.5} aria-hidden />
      <span>{label}</span>
    </button>
  )
}
