import { NextRequest, NextResponse } from 'next/server'
import bcrypt from 'bcryptjs'
import Influencer from '@/models/Influencer'
import User from '@/models/User'
import { logAudit } from '@/lib/audit'
import { InfluencerError, sanitizeInfluencerInput, statsFor } from '@/lib/influencers/service'
import { influencerErrorResponse, superadminActor } from '@/lib/influencers/http'

// GET  — influencers con sus números (ranking por instalados).
// POST — alta de influencer + su usuario para el panel (contraseña que define el superadmin).
export async function GET() {
  const ctx = await superadminActor()
  if (!ctx.ok) return ctx.response
  try {
    const list = await Influencer.find({}).sort({ createdAt: -1 }).lean<any[]>()
    const stats = await statsFor(list.map(i => i._id))
    const influencers = list.map(i => ({
      id: String(i._id), name: i.name, email: i.email, phone: i.phone, code: i.code, status: i.status,
      windowDays: i.windowDays, commissionPercent: i.commissionPercent, freeMonths: i.freeMonths, welcomeMessage: i.welcomeMessage,
      notes: i.notes, hasLogin: Boolean(i.userId), createdAt: i.createdAt, stats: stats.get(String(i._id)),
    })).sort((a, b) => (b.stats?.installed ?? 0) - (a.stats?.installed ?? 0))
    return NextResponse.json({ influencers })
  } catch (err) {
    return influencerErrorResponse(err, 'list')
  }
}

export async function POST(request: NextRequest) {
  const ctx = await superadminActor()
  if (!ctx.ok) return ctx.response
  try {
    const body = await request.json().catch(() => ({})) as Record<string, unknown>
    const data = sanitizeInfluencerInput(body, false)
    const password = typeof body.password === 'string' ? body.password : ''
    if (password.length < 8) throw new InfluencerError(400, 'La contraseña del panel necesita al menos 8 caracteres')
    if (await User.exists({ email: data.email })) throw new InfluencerError(409, 'Ese email ya tiene una cuenta en TakeasyGO: usá otro para el influencer')
    if (await Influencer.exists({ code: data.code })) throw new InfluencerError(409, 'Ese código de link ya está en uso')
    const user = await User.create({ name: data.name, email: data.email, password: await bcrypt.hash(password, 12), role: 'influencer', tenantId: null, emailVerified: new Date() })
    let influencer
    try {
      influencer = await Influencer.create({ ...data, userId: user._id, createdBy: ctx.name })
    } catch (err) {
      await User.deleteOne({ _id: user._id }) // sin influencer no queda un usuario suelto
      throw err
    }
    await logAudit({ tenantId: null, userName: ctx.name, userRole: 'superadmin', action: 'influencer.created', entity: 'influencer', entityId: String(influencer._id), details: { code: influencer.code } })
    return NextResponse.json({ id: String(influencer._id), code: influencer.code }, { status: 201 })
  } catch (err) {
    return influencerErrorResponse(err, 'create')
  }
}
