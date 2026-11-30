import type { ComponentType } from "react"

interface ViewDefinition {
  id: string
  label: string
  icon: ComponentType<{ size?: number; className?: string }> | string
  /** Trabajo pendiente en la vista (p. ej. reservas nuevas). 0/ausente = sin badge. */
  badge?: number
  /** Algo urgente en la vista (pedido de la App sin aceptar): la pestaña parpadea. */
  alert?: boolean
}

interface WorkspaceViewBarProps {
  views: ViewDefinition[]
  activeView: string
  onChange: (viewId: string) => void
}

// 14/11: íconos grandes pegados al sidebar. 29/11/2026: con su NOMBRE
// visible debajo (pedido del dueño: en una tablet no hay «pasar el mouse» y un
// cajero apurado no tiene que adivinar qué es cada ícono). En un celular muy
// angosto el nombre se oculta por CSS y queda la etiqueta para teclado.
export function WorkspaceViewBar({ views, activeView, onChange }: WorkspaceViewBarProps) {
  return (
    <nav className="workspace-views workspace-views--icons" aria-label="Vistas">
      {views.map((view) => {
        const Icon = view.icon
        const isComponent = typeof Icon !== "string"
        return (
          <button
            key={view.id}
            type="button"
            className={`view-tab${activeView === view.id ? " active" : ""}${view.alert ? " is-alert" : ""}`}
            aria-current={activeView === view.id ? "page" : undefined}
            aria-label={view.badge ? `${view.label}, ${view.badge} nuevas` : view.label}
            onClick={() => onChange(view.id)}
          >
            {isComponent ? <Icon size={24} className="nav-item-svg" aria-hidden /> : Icon}
            <span className="view-tab-name" aria-hidden>{view.label}</span>
            <span className="view-tab-tip" aria-hidden>{view.label}</span>
            {view.badge ? <span className="view-tab-badge" aria-hidden>{view.badge}</span> : null}
          </button>
        )
      })}
    </nav>
  )
}
