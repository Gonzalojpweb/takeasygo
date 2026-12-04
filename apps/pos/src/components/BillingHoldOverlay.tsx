// ============================================================================
// Bloqueo del POS por falta de pago (cobro automático, etapa 3)
// ============================================================================
// El server responde 423 «billing_hold» recién después del cierre de caja,
// cuando no quedan cajas ni mesas abiertas (nunca corta un servicio). La
// pantalla explica qué pasó y qué hacer; «Reintentar» recarga por si ya se pagó.
// ============================================================================

export const BILLING_HOLD_EVENT = "pos:billing-hold"

export function BillingHoldOverlay({ message }: { message: string }) {
  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="billing-hold-title"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 10000,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
        background: "rgba(13, 11, 10, 0.92)",
      }}
    >
      <div style={{ maxWidth: 440, width: "100%", background: "#fff", color: "#0d0b0a", borderRadius: 20, padding: 28, textAlign: "center" }}>
        <div style={{ fontSize: 44, marginBottom: 12 }} aria-hidden>⏸️</div>
        <h1 id="billing-hold-title" style={{ fontSize: 22, fontWeight: 800, margin: "0 0 12px" }}>POS pausado</h1>
        <p style={{ fontSize: 15, lineHeight: 1.6, margin: "0 0 20px", color: "#3c3a38" }}>{message}</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          style={{ minHeight: 48, width: "100%", border: 0, borderRadius: 14, background: "#0d0b0a", color: "#fff", fontSize: 15, fontWeight: 700, cursor: "pointer" }}
        >
          Ya se pagó · Reintentar
        </button>
      </div>
    </div>
  )
}
