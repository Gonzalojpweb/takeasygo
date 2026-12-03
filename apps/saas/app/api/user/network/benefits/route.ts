import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/mongoose'
import Tenant from '@/models/Tenant'
import { listConsumerBenefits, onlineBenefitsForCheckout } from '@/lib/network/engine'
import { benefitErrorResponse, consumerUserId } from '@/lib/network/consumer-http'

// GET — beneficios de la red en la cuenta del consumidor (cuenta con email verificado).
// ?tenant=<slug> (03/12/2026): solo los que se pueden usar en ese comercio,
// para el checkout de su tienda online.
export async function GET(request: NextRequest) {
  try {
    await connectDB()
    const userId = (await consumerUserId()) ?? ''
    const slug = request.nextUrl.searchParams.get('tenant')
    if (slug) {
      const tenant = await Tenant.findOne({ slug: slug.slice(0, 80), isActive: true }).select('_id').lean<{ _id: unknown }>()
      if (!tenant) return NextResponse.json({ benefits: [] })
      return NextResponse.json({ benefits: await onlineBenefitsForCheckout(userId, String(tenant._id)) })
    }
    return NextResponse.json({ benefits: await listConsumerBenefits(userId) })
  } catch (err) {
    return benefitErrorResponse(err, 'list')
  }
}
