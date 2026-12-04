import { NextRequest, NextResponse } from 'next/server'
import crypto from 'crypto'
import { connectDB } from '@/lib/mongoose'
import { rateLimit } from '@/lib/rateLimit'
import Influencer from '@/models/Influencer'
import { recordClick } from '@/lib/influencers/service'
import { decodeRefCookie, encodeRefCookie, REF_COOKIE, REF_COOKIE_MAX_AGE, VISITOR_COOKIE, withinWindow } from '@/lib/influencers/cookie'

// ============================================================================
// GET /r/<código> — link de un influencer (04/12/2026)
// ============================================================================
// Registra el clic (anónimo), guarda el link en el navegador (cookie firmada,
// 90 días; la ventana real 7/15/30 se evalúa al registrarse) y lleva a la
// página de TakeasyGO. Gana el PRIMER link: si el navegador ya tiene uno
// vigente de otro influencer, no se pisa. Un código inexistente o pausado
// lleva igual a la página, sin guardar nada.
// ============================================================================

export async function GET(request: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code: raw } = await params
  const code = String(raw || '').toLowerCase()
  const target = new URL('/', request.url)
  const res = NextResponse.redirect(target, 302)
  if (!/^[a-z0-9-]{3,40}$/.test(code)) return res

  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
  const limit = await rateLimit(`influencer-click:${ip}`, 60, 60_000)
  if (!limit.success) return res

  try {
    await connectDB()
    let visitorId = request.cookies.get(VISITOR_COOKIE)?.value ?? ''
    if (!/^[a-zA-Z0-9_-]{16,64}$/.test(visitorId)) visitorId = crypto.randomBytes(16).toString('base64url')

    // Primer link vigente: se respeta.
    const existing = decodeRefCookie(request.cookies.get(REF_COOKIE)?.value)
    let keepExisting = false
    if (existing && existing.code !== code) {
      const prev = await Influencer.findOne({ code: existing.code, status: 'active' }).select('windowDays').lean<{ windowDays: number }>()
      keepExisting = Boolean(prev && withinWindow(existing.clickedAt, prev.windowDays))
    } else if (existing && existing.code === code) {
      keepExisting = true // mismo link: se conserva la fecha del primer clic
    }

    const inf = await recordClick(code, visitorId, keepExisting && existing?.code !== code)
    const secure = request.nextUrl.protocol === 'https:'
    res.cookies.set(VISITOR_COOKIE, visitorId, { httpOnly: true, sameSite: 'lax', secure, maxAge: 400 * 86_400, path: '/' })
    if (inf && !keepExisting) {
      res.cookies.set(REF_COOKIE, encodeRefCookie(inf.code, new Date()), { httpOnly: true, sameSite: 'lax', secure, maxAge: REF_COOKIE_MAX_AGE, path: '/' })
    }
  } catch (err) {
    console.warn('[influencers] clic no registrado:', err instanceof Error ? err.message : err)
  }
  return res
}
