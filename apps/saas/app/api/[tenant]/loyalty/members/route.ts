import { mongoSearchFilter } from '@/lib/search/server'
import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/mongoose'
import Tenant from '@/models/Tenant'
import LoyaltyMember from '@/models/LoyaltyMember'
import { requireAuth, requireTenantRole, FLOOR_ROLES } from '@/lib/apiAuth'
import { loyaltyListFilter } from '@/lib/loyalty-scope'
import { guardRequestLocation } from '@/lib/location-scope'
import { canAccess } from '@/lib/plans'
import type { Plan } from '@/lib/plans'
import { hashPhone } from '@/lib/crypto'
import { escapeRegex } from '@takeasygo/business'
import mongoose from 'mongoose'

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ tenant: string }> }
) {
  try {
    const { tenant: tenantSlug } = await params
    const { searchParams } = request.nextUrl

    const page       = Math.max(1, parseInt(searchParams.get('page')  ?? '1',  10))
    const limit      = Math.min(100, Math.max(1, parseInt(searchParams.get('limit') ?? '20', 10)))
    const search     = searchParams.get('search')   ?? ''
    const status     = searchParams.get('status')    ?? ''
    const source     = searchParams.get('source')    ?? ''
    const sortBy     = searchParams.get('sortBy')    ?? 'joinedAt'
    const sortOrder  = searchParams.get('sortOrder') ?? 'desc'
    const minOrders  = parseInt(searchParams.get('minOrders') ?? '', 10)
    const maxOrders  = parseInt(searchParams.get('maxOrders') ?? '', 10)
    const avgTicketMin = parseFloat(searchParams.get('avgTicketMin') ?? '')
    const avgTicketMax = parseFloat(searchParams.get('avgTicketMax') ?? '')

    await connectDB()

    const locationId = searchParams.get('locationId')

    const tenant = await Tenant.findOne({ slug: tenantSlug, isActive: true })
      .select('_id plan loyalty')
      .lean<{ _id: mongoose.Types.ObjectId; plan: Plan; loyalty?: { perLocation?: boolean } }>()

    if (!tenant) {
      return NextResponse.json({ error: 'Tenant no encontrado' }, { status: 404 })
    }

    const authError = await requireAuth(request, tenant._id.toString())
    if (authError) return authError

    if (!canAccess(tenant.plan, 'loyaltyClub')) {
      return NextResponse.json({ error: 'Tu plan no incluye el Club de Fidelización' }, { status: 403 })
    }

    const filter: Record<string, any> = { tenantId: tenant._id }

    // Club por sede: selector validado o sedes del usuario (nunca todas
    // las sedes para un usuario de sede).
    const scope = await loyaltyListFilter(request, tenant, locationId)
    if ('error' in scope) return scope.error
    Object.assign(filter, scope.filter)

    if (status && ['active', 'inactive', 'blocked'].includes(status)) {
      filter.status = status
    }
    if (source && ['checkout', 'qr_scan', 'admin', 'manual_import'].includes(source)) {
      filter.source = source
    }
    // 06/12/2026: todas las palabras, sin tildes (lib/search/server). El filtro
    // por comercio ya está en `filter`.
    const textFilter = mongoSearchFilter(search, ['name', 'phone', 'email'])
    if (textFilter) Object.assign(filter, textFilter)

    const sortDir = sortOrder === 'asc' ? 1 : -1
    const sort: Record<string, 1 | -1> = { [sortBy]: sortDir }

    const skip = (page - 1) * limit

    const hasAvgFilter = !isNaN(avgTicketMin) || !isNaN(avgTicketMax)
    const hasOrderFilter = !isNaN(minOrders) || !isNaN(maxOrders)
    const needsAggregation = hasAvgFilter || hasOrderFilter

    let members: any[]
    let total: number
    const totalActive = await LoyaltyMember.countDocuments({ tenantId: tenant._id, status: 'active' })

    if (needsAggregation) {
      const pipeline: any[] = [{ $match: filter }]

      if (hasAvgFilter) {
        pipeline.push({
          $addFields: {
            avgTicket: {
              $cond: [
                { $gt: ['$cache.totalOrders', 0] },
                { $divide: ['$cache.totalSpent', '$cache.totalOrders'] },
                0,
              ],
            },
          },
        })

        const avgMatch: Record<string, any> = {}
        if (!isNaN(avgTicketMin)) avgMatch.avgTicket = { ...avgMatch.avgTicket, $gte: avgTicketMin }
        if (!isNaN(avgTicketMax)) avgMatch.avgTicket = { ...avgMatch.avgTicket, $lte: avgTicketMax }
        pipeline.push({ $match: avgMatch })
      }

      if (!isNaN(minOrders)) {
        pipeline.push({ $match: { 'cache.totalOrders': { $gte: minOrders } } })
      }
      if (!isNaN(maxOrders)) {
        pipeline.push({ $match: { 'cache.totalOrders': { $lte: maxOrders } } })
      }

      const countPipeline = [...pipeline, { $count: 'total' }]
      const countResult = await LoyaltyMember.aggregate(countPipeline)
      total = countResult[0]?.total ?? 0

      pipeline.push({ $sort: sort })
      pipeline.push({ $skip: skip })
      pipeline.push({ $limit: limit })

      members = await LoyaltyMember.aggregate(pipeline)
    } else {
      ;[members, total] = await Promise.all([
        LoyaltyMember.find(filter)
          .sort(sort)
          .skip(skip)
          .limit(limit)
          .lean<any[]>(),
        LoyaltyMember.countDocuments(filter),
      ])
    }

    const membersWithMaskedPhone = members.map(m => ({
      ...m,
      phone: m.phone ? maskPhone(m.phone) : '',
    }))

    return NextResponse.json({
      members: membersWithMaskedPhone,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
      },
      summary: {
        total,
        active: totalActive,
        inactive: total - totalActive,
      },
    })
  } catch (error) {
    console.error('[loyalty/members GET]', error)
    return NextResponse.json({ error: 'Error interno del servidor' }, { status: 500 })
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ tenant: string }> }
) {
  try {
    const { tenant: tenantSlug } = await params

    await connectDB()

    const tenant = await Tenant.findOne({ slug: tenantSlug, isActive: true })
      .select('_id plan loyalty')
      .lean<{ _id: mongoose.Types.ObjectId; plan: Plan; loyalty?: { perLocation?: boolean } }>()

    if (!tenant) {
      return NextResponse.json({ error: 'Tenant no encontrado' }, { status: 404 })
    }

    const authError = await requireTenantRole(request, tenant._id.toString(), FLOOR_ROLES)
    if (authError) return authError

    if (!canAccess(tenant.plan, 'loyaltyClub')) {
      return NextResponse.json({ error: 'Tu plan no incluye el Club de Fidelización' }, { status: 403 })
    }

    const body = await request.json()
    const { name, phone, email, birthDate, notes, locationId } = body

    const perLocation = tenant.loyalty?.perLocation === true

    if (perLocation && !locationId) {
      return NextResponse.json({ error: 'El locationId es requerido cuando la fidelización es por ubicación' }, { status: 400 })
    }
    if (perLocation) {
      const sedeError = await guardRequestLocation(request, locationId, 'Sede no encontrada')
      if (sedeError) return sedeError
    }

    if (!name?.trim()) {
      return NextResponse.json({ error: 'El nombre es requerido' }, { status: 400 })
    }

    // Validar birthDate si se proporciona
    let parsedBirthDate: Date | null = null
    if (birthDate) {
      const date = new Date(birthDate)
      if (isNaN(date.getTime())) {
        return NextResponse.json({ error: 'Fecha de nacimiento inválida' }, { status: 400 })
      }

      // Verificar que no sea una fecha futura y que tenga sentido (mayor de 13 años, menor de 120)
      const now = new Date()
      const minDate = new Date(now.getFullYear() - 120, now.getMonth(), now.getDate())
      const maxDate = new Date(now.getFullYear() - 13, now.getMonth(), now.getDate())

      if (date < minDate || date > maxDate) {
        return NextResponse.json({ error: 'Fecha de nacimiento fuera del rango válido' }, { status: 400 })
      }

      parsedBirthDate = date
    }

    const cleanName   = String(name).trim().slice(0, 100)
    const cleanPhone  = phone ? String(phone).trim().slice(0, 30) : ''
    const cleanEmail  = email ? String(email).trim().toLowerCase().slice(0, 200) : ''
    const phoneHash   = cleanPhone ? hashPhone(cleanPhone) : null

    if (cleanPhone) {
      const existing = await LoyaltyMember.findOne({
        tenantId:  tenant._id,
        phoneHash,
        ...(perLocation && locationId ? { locationId } : {}),
      }).lean()

      if (existing) {
        return NextResponse.json(
          { error: 'Ya existe un miembro con este teléfono' },
          { status: 409 }
        )
      }
    }

    const member = await LoyaltyMember.create({
      tenantId:  tenant._id,
      ...(perLocation && locationId ? { locationId } : {}),
      name:      cleanName,
      phone:     cleanPhone,
      email:     cleanEmail,
      birthDate: parsedBirthDate,
      phoneHash,
      status:    'active',
      source:    'admin',
      notes:     notes?.trim().slice(0, 500) ?? '',
    })

    return NextResponse.json({ member }, { status: 201 })
  } catch (error: any) {
    if (error?.code === 11000) {
      return NextResponse.json({ error: 'Ya existe un miembro con este teléfono' }, { status: 409 })
    }
    console.error('[loyalty/members POST]', error)
    return NextResponse.json({ error: 'Error interno del servidor' }, { status: 500 })
  }
}

function maskPhone(phone: string): string {
  if (phone.length <= 4) return '****'
  const visible = phone.slice(-4)
  return `****${visible}`
}
