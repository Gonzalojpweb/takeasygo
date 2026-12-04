import { NextRequest, NextResponse } from 'next/server'
import PlatformConfig from '@/models/PlatformConfig'
import { logAudit } from '@/lib/audit'
import { InfluencerError } from '@/lib/influencers/service'
import { influencerErrorResponse, superadminActor } from '@/lib/influencers/http'
import { officialUsdRate } from '@/lib/influencers/usd-rate'

const PLANS = ['trial', 'anfitrion', 'try', 'buy', 'full', 'high']

// GET — dólar de respaldo, planes que generan comisión y el dólar oficial de hoy.
// PUT { fallbackUsdRate, eligiblePlans } — vacío = todos los planes.
export async function GET() {
  const ctx = await superadminActor()
  if (!ctx.ok) return ctx.response
  try {
    const cfg = await PlatformConfig.findById('platform').select('influencers').lean<{ influencers?: { fallbackUsdRate?: number; eligiblePlans?: string[] } }>()
    const fallback = cfg?.influencers?.fallbackUsdRate ?? 1600
    return NextResponse.json({ fallbackUsdRate: fallback, eligiblePlans: cfg?.influencers?.eligiblePlans ?? [], plans: PLANS, today: await officialUsdRate(fallback) })
  } catch (err) {
    return influencerErrorResponse(err, 'settings')
  }
}

export async function PUT(request: NextRequest) {
  const ctx = await superadminActor()
  if (!ctx.ok) return ctx.response
  try {
    const body = await request.json().catch(() => ({})) as { fallbackUsdRate?: unknown; eligiblePlans?: unknown }
    const rate = Number(body.fallbackUsdRate)
    if (!Number.isFinite(rate) || rate < 1 || rate > 100_000) throw new InfluencerError(400, 'Cotización de respaldo inválida')
    const plans = Array.isArray(body.eligiblePlans) ? body.eligiblePlans.filter((p): p is string => typeof p === 'string' && PLANS.includes(p)) : []
    await PlatformConfig.updateOne({ _id: 'platform' }, { $set: { 'influencers.fallbackUsdRate': rate, 'influencers.eligiblePlans': [...new Set(plans)] } }, { upsert: true })
    await logAudit({ tenantId: null, userName: ctx.name, userRole: 'superadmin', action: 'influencer.settings', entity: 'platform', details: { rate, plans } })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return influencerErrorResponse(err, 'settings_put')
  }
}
