import { connectDB } from '@/lib/mongoose'
import Tenant from '@/models/Tenant'
import Location from '@/models/Location'
import { NextRequest, NextResponse } from 'next/server'
import { deliveryQuoteSchema } from '@/lib/schemas'
import { rateLimit } from '@/lib/rateLimit'
import { calculateDeliveryCost } from '@/lib/geocode'
import { canAccess } from '@/lib/plans'
import type { Plan } from '@/lib/plans'
import { addressFingerprint, rapiboyTransferBuffer, signDeliveryQuote } from '@/lib/delivery/quote-token'

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ tenant: string }> },
) {
  try {
    // ── Rate limiting (protege Nominatim de abuso) ─────────────────────────
    const ip = request.headers.get('x-forwarded-for') || 'unknown'
    const { success } = await rateLimit(`delivery-quote:${ip}`, 10, 60_000)
    if (!success) {
      return NextResponse.json({ error: 'Demasiadas solicitudes. Esperá un momento.' }, { status: 429 })
    }

    const { tenant: tenantSlug } = await params
    await connectDB()

    // ── Validar tenant ─────────────────────────────────────────────────────
    const tenant = await Tenant.findOne({ slug: tenantSlug, status: { $in: ['active', 'paused'] } })
    if (!tenant) {
      return NextResponse.json({ error: 'Tenant no encontrado' }, { status: 404 })
    }

    // ── Validar que el plan incluye delivery ───────────────────────────────
    if (!canAccess(tenant.plan as Plan, 'delivery')) {
      return NextResponse.json({ error: 'Delivery no disponible en tu plan actual.' }, { status: 403 })
    }

    // ── Validar body ───────────────────────────────────────────────────────
    const parsed = deliveryQuoteSchema.safeParse(await request.json())
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Dirección inválida', details: parsed.error.flatten().fieldErrors },
        { status: 400 },
      )
    }

    const { locationId, address } = parsed.data

    // ── Validar que la sede existe y tiene delivery habilitado ─────────────
    const location = await Location.findOne({ _id: locationId, tenantId: tenant._id, isActive: true }).lean() as any
    if (!location) {
      return NextResponse.json({ error: 'Sede no encontrada' }, { status: 404 })
    }

    const deliveryConfig = location.deliveryConfig || { enabled: false, ranges: [], maxRangeKm: 0 }
    if (!deliveryConfig.enabled) {
      return NextResponse.json({ error: 'El delivery no está habilitado para esta sede.' }, { status: 400 })
    }

    // ── Calcular costo de delivery ─────────────────────────────────────────
    const result = await calculateDeliveryCost(
      tenant._id.toString(),
      locationId,
      address,
    )

    if (result.error && !result.withinRange) {
      return NextResponse.json({
        withinRange: false,
        distance: result.distance,
        cost: 0,
        maxRangeKm: result.maxRangeKm,
        error: result.error,
      })
    }

    // Rapiboy sin repartidores — devolver errorCode para UI amigable
    if (result.errorCode) {
      return NextResponse.json({
        withinRange: true,
        distance: result.distance,
        cost: 0,
        maxRangeKm: result.maxRangeKm,
        provider: result.provider,
        errorCode: result.errorCode,
        error: result.error,
      })
    }

    // Rapiboy: el cliente ve UN solo «Envío». Con transferencia se suma el
    // colchón (igual que al crear el pedido) y la cotización viaja firmada
    // para que el pedido cobre exactamente lo que se mostró. Al cliente no se
    // le informa el precio de Rapiboy ni la composición del envío.
    if (result.provider === 'rapiboy' && result.rapiboyCost && result.coordinates) {
      const costTransfer = result.cost + rapiboyTransferBuffer(result.rapiboyCost, location.rapiboyConfig?.transferBufferPercentage)
      const quoteToken = signDeliveryQuote({
        tenantId: tenant._id.toString(),
        locationId: String(locationId),
        addr: addressFingerprint(address),
        lat: result.coordinates.lat,
        lng: result.coordinates.lng,
        distance: result.distance,
        cost: result.cost,
        rapiboyCost: result.rapiboyCost,
      })
      return NextResponse.json({
        withinRange: true,
        distance: result.distance,
        cost: result.cost,
        costTransfer,
        maxRangeKm: result.maxRangeKm,
        quoteToken,
      })
    }

    return NextResponse.json({
      withinRange: true,
      distance: result.distance,
      cost: result.cost,
      costTransfer: result.cost,
      maxRangeKm: result.maxRangeKm,
    })
  } catch (error: any) {
    console.error('[delivery/quote] error:', error)
    return NextResponse.json({
      error: 'Error al calcular el costo de envío.',
      details: error.message || String(error),
    }, { status: 500 })
  }
}
