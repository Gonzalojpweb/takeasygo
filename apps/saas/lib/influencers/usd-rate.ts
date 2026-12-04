// ============================================================================
// Dólar oficial (Banco Nación, venta) para fijar la comisión del influencer
// ============================================================================
// Servicio público y gratuito, sin clave (dolarapi.com). Si no responde a
// tiempo o devuelve algo raro, se usa la cotización de respaldo que carga el
// superadmin (PlatformConfig.influencers.fallbackUsdRate). Cada comisión
// guarda la cotización y su fuente: nunca cambia después.
// ============================================================================

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>

const OFICIAL_URL = 'https://dolarapi.com/v1/dolares/oficial'

export async function officialUsdRate(fallback: number, fetchImpl: FetchLike = fetch): Promise<{ rate: number; source: 'bna_oficial' | 'respaldo' }> {
  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 5000)
    const res = await fetchImpl(OFICIAL_URL, { signal: controller.signal, headers: { Accept: 'application/json' } })
    clearTimeout(timer)
    if (res.ok) {
      const body = await res.json() as { venta?: unknown }
      const venta = Number(body.venta)
      // Cordura: un valor fuera de rango no se usa (mejor el respaldo que un error).
      if (Number.isFinite(venta) && venta >= 100 && venta <= 100_000) return { rate: venta, source: 'bna_oficial' }
    }
  } catch { /* se usa el respaldo */ }
  return { rate: fallback, source: 'respaldo' }
}
