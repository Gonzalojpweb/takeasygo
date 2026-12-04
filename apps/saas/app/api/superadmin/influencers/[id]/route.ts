import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import bcrypt from 'bcryptjs'
import Influencer from '@/models/Influencer'
import User from '@/models/User'
import { logAudit } from '@/lib/audit'
import { InfluencerError, influencerRows, sanitizeInfluencerInput, statsFor } from '@/lib/influencers/service'
import { influencerErrorResponse, superadminActor } from '@/lib/influencers/http'

// GET   — detalle: datos, números y comercios (con lo que solo ve el superadmin).
// PATCH — editar condiciones, pausar/activar o cambiar la contraseña del panel.
type Params = { params: Promise<{ id: string }> }

async function load(id: string) {
  if (!mongoose.isValidObjectId(id)) throw new InfluencerError(400, 'Influencer inválido')
  const inf = await Influencer.findById(id)
  if (!inf) throw new InfluencerError(404, 'Influencer no encontrado')
  return inf
}

export async function GET(_request: NextRequest, { params }: Params) {
  const ctx = await superadminActor()
  if (!ctx.ok) return ctx.response
  try {
    const inf = await load((await params).id)
    const [stats, rows] = await Promise.all([statsFor([inf._id as mongoose.Types.ObjectId]), influencerRows(inf._id as mongoose.Types.ObjectId, { forSuperadmin: true })])
    return NextResponse.json({
      influencer: { id: String(inf._id), name: inf.name, email: inf.email, phone: inf.phone, code: inf.code, status: inf.status, windowDays: inf.windowDays, commissionPercent: inf.commissionPercent, freeMonths: inf.freeMonths, welcomeMessage: inf.welcomeMessage, notes: inf.notes, hasLogin: Boolean(inf.userId) },
      stats: stats.get(String(inf._id)),
      rows,
    })
  } catch (err) {
    return influencerErrorResponse(err, 'detail')
  }
}

export async function PATCH(request: NextRequest, { params }: Params) {
  const ctx = await superadminActor()
  if (!ctx.ok) return ctx.response
  try {
    const inf = await load((await params).id)
    const body = await request.json().catch(() => ({})) as Record<string, unknown>
    // El email y el código identifican al influencer y sus links: no se cambian acá.
    const { email: _e, code: _c, ...rest } = body
    const data = sanitizeInfluencerInput(rest, true)
    Object.assign(inf, data)
    await inf.save()
    if (typeof body.password === 'string' && body.password) {
      if (body.password.length < 8) throw new InfluencerError(400, 'La contraseña necesita al menos 8 caracteres')
      if (inf.userId) await User.updateOne({ _id: inf.userId, role: 'influencer' }, { $set: { password: await bcrypt.hash(body.password, 12) } })
    }
    if (data.status && inf.userId) await User.updateOne({ _id: inf.userId, role: 'influencer' }, { $set: { isActive: data.status === 'active' } })
    await logAudit({ tenantId: null, userName: ctx.name, userRole: 'superadmin', action: 'influencer.updated', entity: 'influencer', entityId: String(inf._id), details: { fields: Object.keys(data), password: Boolean(body.password) } })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return influencerErrorResponse(err, 'update')
  }
}
