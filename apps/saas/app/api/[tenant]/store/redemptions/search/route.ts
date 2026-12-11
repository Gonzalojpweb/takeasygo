/**
 * API Endpoint: Search Store Redemption by Code (Admin/Staff)
 * 
 * GET /api/{tenant}/store/redemptions/search?code=TGO-XXXX-XXXX
 */

import { connectDB } from '@/lib/mongoose'
import { NextRequest, NextResponse } from 'next/server'
import StoreRedemption from '@/models/StoreRedemption'
import Tenant from '@/models/Tenant'
import { requireAuth } from '@/lib/apiAuth'
import { guardRequestLocation, scopedLocationIds } from '@/lib/location-scope'
import { parseRedemptionCredential } from '@/lib/club/redemption-code'
import mongoose from 'mongoose'

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ tenant: string }> }
) {
  try {
    const { tenant: tenantSlug } = await params
    await connectDB()

    const tenant = await Tenant.findOne({ slug: tenantSlug, isActive: true })
    if (!tenant) {
      return NextResponse.json({ error: 'Tenant no encontrado' }, { status: 404 })
    }

    // Requiere autenticación de staff/admin
    const authError = await requireAuth(request, tenant._id.toString())
    if (authError) return authError

    const { searchParams } = new URL(request.url)
    const code = searchParams.get('code')
    const locationId = searchParams.get('locationId')

    if (!code) {
      return NextResponse.json({ error: 'Se requiere el código' }, { status: 400 })
    }

    // 10/12/2026: QR dinámico (TGOC:<id>:…), código manual (REF-123456) o
    // código fijo TGO-XXXX-XXXX. Buscar no entrega: el claim verifica el código.
    const cred = parseRedemptionCredential(code)
    const query: any = { tenantId: tenant._id }
    if (cred?.kind === 'qr') query._id = new mongoose.Types.ObjectId(cred.redemptionId)
    else if (cred?.kind === 'manual') query.redemptionCode = `TGO-${cred.ref.slice(0, 4)}-${cred.ref.slice(4)}`
    else query.redemptionCode = code.toUpperCase().trim()
    if (locationId) {
      const sedeError = await guardRequestLocation(request, locationId, 'Sede no encontrada')
      if (sedeError) return sedeError
      query.locationId = locationId
    } else {
      // Usuario de sede: canjes de sus sedes o todavía sin sede (pendientes).
      const scoped = await scopedLocationIds(request)
      if (scoped) query.locationId = { $in: [...scoped, null] }
    }

    const redemption = await StoreRedemption.findOne(query)
    .populate('memberId', 'name email loyalty')
    .populate('storeItemId', 'name imageUrl pointsCost cashValue')
    .lean()

    if (!redemption) {
      return NextResponse.json({ error: 'Canje no encontrado' }, { status: 404 })
    }

    return NextResponse.json({ redemption })

  } catch (error) {
    console.error('[Store Redemption Search GET] Error:', error)
    return NextResponse.json({ error: 'Error al buscar el canje' }, { status: 500 })
  }
}
