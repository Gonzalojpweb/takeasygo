import { NextRequest, NextResponse } from 'next/server'
import type { Types } from 'mongoose'
import { connectDB } from '@/lib/mongoose'
import Tenant from '@/models/Tenant'
import { requireAdminRole } from '@/lib/apiAuth'
import { createManualPaymentLink } from '@/lib/billing/manual-payment'

// ============================================================================
// POST /api/[tenant]/billing/pay — «Pagar ahora» (cobro automático, etapa 3)
// ============================================================================
// Link de Mercado Pago (cuenta de TakeasyGO) por el cobro del plan impago. Lo
// usa el admin cuando la tienda está pausada por falta de pago (o antes).
// El monto sale del cobro guardado: el admin no lo puede mandar.
// ============================================================================

type Params = { params: Promise<{ tenant: string }> }

export async function POST(request: NextRequest, { params }: Params) {
  const { tenant: slug } = await params
  await connectDB()
  const tenant = await Tenant.findOne({ slug, status: { $in: ['active', 'paused'] } }).select('_id').lean<{ _id: Types.ObjectId }>()
  if (!tenant) return NextResponse.json({ error: 'Comercio no encontrado' }, { status: 404 })
  const authError = await requireAdminRole(request, String(tenant._id))
  if (authError) return authError
  try {
    const appUrl = process.env.NEXTAUTH_URL ?? 'https://takeasygo.com'
    const link = await createManualPaymentLink(tenant._id, appUrl)
    return NextResponse.json(link)
  } catch (e) {
    const msg = (e as Error)?.message ?? 'No se pudo crear el link de pago'
    console.error(`[billing/pay] ${slug}:`, msg)
    return NextResponse.json({ error: msg }, { status: 400 })
  }
}
