// Carga del tablero de pedidos (29/11/2026): columnas vacías al instante,
// con la misma forma que el tablero, mientras llegan los pedidos.
const COLUMNS = ['Pendientes', 'Confirmados', 'Preparando', 'Listos', 'Entregados']

export default function OrdersLoading() {
  return (
    <div className="flex-1 min-h-0 flex flex-col gap-4" role="status" aria-live="polite" aria-label="Cargando pedidos">
      <span className="sr-only">Cargando pedidos…</span>
      <div className="h-14 rounded-2xl bg-muted/60 animate-pulse" />
      <div className="flex-1 min-h-0 grid gap-3 overflow-hidden" style={{ gridTemplateColumns: `repeat(${COLUMNS.length}, minmax(220px, 1fr))` }}>
        {COLUMNS.map((title) => (
          <div key={title} className="flex flex-col gap-3 rounded-2xl border border-border/40 bg-muted/20 p-3">
            <div className="text-xs font-bold uppercase tracking-wide text-muted-foreground">{title}</div>
            <div className="h-24 rounded-xl bg-muted/70 animate-pulse" />
            <div className="h-24 rounded-xl bg-muted/50 animate-pulse" />
          </div>
        ))}
      </div>
    </div>
  )
}
