// ============================================================================
// Carga de una sección del admin (29/11/2026)
// ============================================================================
// Sin este archivo, al tocar un link del sidebar la pantalla quedaba congelada
// en la sección anterior hasta que el servidor terminaba de armar la nueva
// entera: parecía que el panel no respondía. Next lo muestra AL INSTANTE
// mientras llega la página (el sidebar y la barra superior quedan quietos).
// ============================================================================

export default function AdminSectionLoading() {
  return (
    <div className="flex-1 min-h-0 flex flex-col gap-6" role="status" aria-live="polite" aria-label="Cargando la sección">
      <span className="sr-only">Cargando…</span>
      <div className="flex items-center justify-between gap-3">
        <div className="h-8 w-48 rounded-xl bg-muted animate-pulse" />
        <div className="flex gap-2">
          <div className="h-10 w-28 rounded-xl bg-muted animate-pulse" />
          <div className="h-10 w-28 rounded-xl bg-muted animate-pulse" />
        </div>
      </div>
      <div className="flex gap-2">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-9 w-36 rounded-lg bg-muted/70 animate-pulse" />
        ))}
      </div>
      <div className="flex flex-col gap-3">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="h-16 rounded-2xl bg-muted/60 animate-pulse" />
        ))}
      </div>
    </div>
  )
}
