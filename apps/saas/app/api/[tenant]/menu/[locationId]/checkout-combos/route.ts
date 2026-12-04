import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { connectDB } from '@/lib/mongoose'
import Tenant from '@/models/Tenant'
import Location from '@/models/Location'
import { getMenuInsightsPairs } from '@/lib/menu-insights'
import { getBestSellers } from '@/lib/tia/bestSellers'
import { rankCheckoutCombos, CHECKOUT_COMBOS_CANDIDATES } from '@/lib/menu/checkout-combos'

// ============================================================================
// GET /api/[tenant]/menu/[locationId]/checkout-combos?mode=takeaway&items=a,b
// «Lo que otros combinaron con tu pedido» (03/12/2026)
// ============================================================================
// Pública (como la carta y sus promos): devuelve qué platos sugerir en el
// checkout según lo que OTROS CLIENTES combinaron con el carrito (pares de
// 90 días, caché 24 h) mezclado con los más vendidos que se combinan entre sí
// (30 días). Solo ids y el motivo: el checkout ya tiene la carta para armar
// las tarjetas y filtra disponibilidad con la misma regla de la carta. Nunca
// expone pedidos ni clientes, solo ids de platos de la carta pública.
// También devuelve los colores de la marca para que la sección y los puntos
// tengan la misma identidad que la carta.
// ============================================================================

const ID_RE = /^[a-f0-9]{24}$/i
const MAX_CART_IDS = 50
const MODES = new Set(['takeaway', 'dine-in', 'business'])

/** Más vendidos por sede y modo: cambian despacio; se recalculan cada 10 min por instancia. */
const BEST_SELLERS_TTL_MS = 10 * 60 * 1000
const bestSellersCache = new Map<string, { at: number; ids: string[] }>()

async function bestSellerIds(tenantId: mongoose.Types.ObjectId, locationId: string, mode: 'takeaway' | 'dine-in' | 'business'): Promise<string[]> {
  const key = `${tenantId}:${locationId}:${mode}`
  const hit = bestSellersCache.get(key)
  if (hit && Date.now() - hit.at < BEST_SELLERS_TTL_MS) return hit.ids
  const items = await getBestSellers(tenantId, locationId, mode)
  const ids = items.map((i) => i._id)
  bestSellersCache.set(key, { at: Date.now(), ids })
  return ids
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ tenant: string; locationId: string }> }) {
  const empty = { suggestions: [], branding: null }
  try {
    const { tenant: tenantSlug, locationId } = await params
    if (!ID_RE.test(locationId)) return NextResponse.json(empty)
    const sp = request.nextUrl.searchParams
    const rawMode = sp.get('mode') ?? 'takeaway'
    const mode = (MODES.has(rawMode) ? rawMode : 'takeaway') as 'takeaway' | 'dine-in' | 'business'
    const cartIds = (sp.get('items') ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => ID_RE.test(s))
      .slice(0, MAX_CART_IDS)

    await connectDB()
    const tenant = await Tenant.findOne({ slug: tenantSlug, isActive: true })
      .select('_id branding.primaryColor branding.backgroundColor branding.textColor')
      .lean<{ _id: mongoose.Types.ObjectId; branding?: { primaryColor?: string; backgroundColor?: string; textColor?: string } }>()
    if (!tenant) return NextResponse.json(empty)
    const locationObjId = new mongoose.Types.ObjectId(locationId)
    const location = await Location.exists({ _id: locationObjId, tenantId: tenant._id, isActive: true })
    if (!location) return NextResponse.json(empty)

    const [{ pairs }, bestSellers] = await Promise.all([
      getMenuInsightsPairs(tenant._id, locationObjId),
      bestSellerIds(tenant._id, locationId, mode),
    ])
    const suggestions = rankCheckoutCombos({ cartIds, pairs, bestSellerIds: bestSellers, limit: CHECKOUT_COMBOS_CANDIDATES })

    return NextResponse.json(
      {
        suggestions,
        branding: {
          primary: tenant.branding?.primaryColor || '#f74211',
          bg: tenant.branding?.backgroundColor || '#ffffff',
          text: tenant.branding?.textColor || '#1a1a1a',
        },
      },
      // Depende del carrito: no se cachea en el CDN.
      { headers: { 'Cache-Control': 'no-store' } }
    )
  } catch (error) {
    console.error('[checkout-combos]', error)
    // Falla en silencio: el checkout sigue sin la sección.
    return NextResponse.json(empty)
  }
}
